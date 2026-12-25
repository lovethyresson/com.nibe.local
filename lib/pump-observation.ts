import type {Dir, Register} from './registers';

interface PollStamp {
    // Older pairings may not have a durable ID yet. Never substitute an IP.
    readonly pumpId?: string;
    readonly generation: number;
    readonly configuration: number;
    readonly sequence: number;
    readonly completedAt: number;
    readonly priority?: number;
}

export interface RegisterSample {
    readonly address: number;
    readonly direction: Dir;
    readonly receivedAt: number;
    readonly raw: number;
}

// The accepted frequent reads for this poll only. A missing value stays
// missing even if a background read or later poll refreshes the cache.
export interface PumpObservation extends PollStamp {
    has(name: string): boolean;
    raw(name: string): number | undefined;
    sample(name: string): RegisterSample | undefined;
}

export function observePoll(stamp: PollStamp, registers: readonly Register[],
                            values: ReadonlyMap<string, number>, receivedAt: readonly number[]): PumpObservation {
    const samples = new Map<string, RegisterSample>();
    registers.forEach(({name, address, direction}, i) => {
        const raw = values.get(name);
        if (raw !== undefined)
            samples.set(name, Object.freeze({address, direction, receivedAt: receivedAt[i], raw}));
    });
    // Freezing a Map would still let callers mutate it with set() or delete().
    return Object.freeze({...stamp,
        has: (name: string) => samples.has(name),
        raw: (name: string) => samples.get(name)?.raw,
        sample: (name: string) => samples.get(name)
    });
}

// A subscriber can still be using an older zone selection. Hide a same-name
// sample from another address without hiding shared inputs such as priority.
export function forSelection(poll: PumpObservation, wanted: readonly Register[]): PumpObservation {
    const hidden = new Set<string>();
    for (const register of wanted) {
        const sample = poll.sample(register.name);
        if (sample && (register.address !== sample.address || register.direction !== sample.direction))
            hidden.add(register.name);
    }
    if (!hidden.size) return poll;
    return Object.freeze({...poll,
        has: (name: string) => !hidden.has(name) && poll.has(name),
        raw: (name: string) => hidden.has(name) ? undefined : poll.raw(name),
        sample: (name: string) => hidden.has(name) ? undefined : poll.sample(name)
    });
}
