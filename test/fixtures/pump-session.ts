import {setImmediate as tick} from 'node:timers/promises';
import {PumpConnection} from '../../lib/connection';
import {PumpWire} from '../../lib/pump-wire';
import {systemClock, PumpRuntime, PumpLink, PumpClock} from '../../lib/pump-runtime';

// Narrow unit fixtures can override individual operations on the prototype.
// Use PumpConnection.get with an injected link for full lifecycle tests.
export const offlineRuntime: PumpRuntime = {
    clock: systemClock,
    createLink() { throw new Error('Unexpected connection in unit fixture'); }
};

export function partialSession() {
    return Object.assign(Object.create(PumpConnection.prototype), {
        runtime: offlineRuntime, wire: new PumpWire(), sequence: 0, configuration: 0
    });
}

// Exercise the same dispatch checks and priority queue as a live connection.
export function fixtureWire(operations: Partial<PumpLink>) {
    const wire = new PumpWire();
    const unexpected = (): never => { throw new Error('Unexpected wire operation'); };
    wire.open({clock: systemClock, createLink: (_host, _transport, _timeout, listener) => ({
        connect: listener.connected, destroy: listener.closed,
        readInputRegisters: unexpected, readHoldingRegisters: unexpected,
        writeSingleRegister: unexpected, writeMultipleRegisters: unexpected, ...operations
    })}, 'fixture.invalid', {port: 502, unitId: 1}, 1000,
    {connected() {}, closed() {}, error: unexpected});
    return wire;
}

export class ManualClock implements PumpClock {
    time = 0;
    epoch = Date.UTC(2026, 11, 1);
    tasks = new Set<{due: number; repeat: number; task: () => void}>();
    elapsed() { return this.time; }
    now() { return this.epoch + this.time; }
    after(ms: number, task: () => void) { return this.schedule(ms, task, 0); }
    every(ms: number, task: () => void) { return this.schedule(ms, task, ms); }

    private schedule(ms: number, task: () => void, repeat: number) {
        const job = {due: this.time + ms, repeat, task};
        this.tasks.add(job);
        return () => this.tasks.delete(job);
    }

    async step(ms: number) {
        const end = this.time + ms;
        for (;;) {
            const next = [...this.tasks].sort((a, b) => a.due - b.due)[0];
            if (!next || next.due > end) break;
            this.time = next.due;
            if (next.repeat) next.due += next.repeat;
            else this.tasks.delete(next);
            next.task();
            await tick();
        }
        this.time = end;
    }
}
