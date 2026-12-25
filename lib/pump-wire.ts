import type {PumpLink, PumpRuntime, Transport} from './pump-runtime';

export type WireLane = 'read' | 'write';
type Events = Parameters<PumpRuntime['createLink']>[3];
type Request = {
    execute(): Promise<unknown>;
    resolve(value: unknown): void;
    reject(error: unknown): void;
};

// A link has a single active request. A poll can enqueue ~100 reads at once.
// Commands and their readbacks get the next free slot so a slow poll cannot
// hold them behind the entire batch. Each lane preserves submission order.
export class PumpWire {
    private link?: PumpLink;
    private ready = false;
    private active?: Request;
    private reads: Request[] = [];
    private writes: Request[] = [];

    get queued() { return this.reads.length + this.writes.length; }
    get busy() { return !!this.active; }

    open(runtime: PumpRuntime, host: string, transport: Transport, timeoutMs: number, events: Events) {
        this.retire();
        const link = runtime.createLink(host, transport, timeoutMs, {
            connected: () => {
                if (link !== this.link) return;
                this.ready = true;
                events.connected();
            },
            error: reason => {
                if (link !== this.link) return;
                this.ready = false;
                events.error(reason);
            },
            closed: () => {
                if (link !== this.link) return;
                this.link = undefined;
                this.invalidate();
                events.closed();
            }
        });
        this.link = link;
        link.connect();
    }

    // A watchdog close must reach the session's normal reconnect path.
    disconnect() { this.link?.destroy(); }

    // An intentional replacement must ignore even a synchronous close event.
    retire() {
        const previous = this.link;
        this.link = undefined;
        this.invalidate();
        previous?.destroy();
    }

    invalidate() {
        this.ready = false;
        const closed = new Error('Connection closed before request could run');
        for (const job of [...this.writes, ...this.reads]) job.reject(closed);
        this.writes.length = this.reads.length = 0;
        // A dead link might never settle. Its late completion must neither
        // publish a result nor release a slot belonging to a replacement.
        this.active?.reject(new Error('Connection changed during request'));
        this.active = undefined;
    }

    read(input: boolean, address: number, count: number, lane: WireLane, started: () => void) {
        return this.enqueue(lane, link => {
            started();
            return input ? link.readInputRegisters(address, count) : link.readHoldingRegisters(address, count);
        });
    }

    write(address: number, data: number | number[], beforeDispatch: () => void) {
        return this.enqueue('write', link => {
            beforeDispatch();
            return typeof data === 'number' ? link.writeSingleRegister(address, data)
                : link.writeMultipleRegisters(address, data);
        });
    }

    private enqueue<T>(lane: WireLane, execute: (link: PumpLink) => Promise<T>): Promise<T> {
        const link = this.link;
        if (!link || !this.ready) return Promise.reject(new Error('Not connected to the heat pump'));
        return new Promise<T>((resolve, reject) => {
            const queue = lane === 'write' ? this.writes : this.reads;
            queue.push({execute: () => execute(link), resolve: value => resolve(value as T), reject});
            void this.drain();
        });
    }

    private async drain() {
        while (this.ready && !this.active) {
            const job = this.writes.shift() ?? this.reads.shift();
            if (!job) return;
            this.active = job;
            try {
                const result = await job.execute();
                if (this.active === job) job.resolve(result);
            } catch (error) {
                if (this.active === job) job.reject(error);
            }
            if (this.active !== job) return;
            this.active = undefined;
        }
    }
}
