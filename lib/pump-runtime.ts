import {performance} from 'node:perf_hooks';
import net from 'node:net';
import {ModbusTCPClient} from 'jsmodbus';

export interface Transport {
    addressBase?: number;
    port: number;
    unitId: number;
}

export type Cancel = () => void;

export interface PumpClock {
    // Epoch milliseconds for sample times, monotonic milliseconds for integration.
    now(): number;
    elapsed(): number;
    after(ms: number, task: () => void): Cancel;
    every(ms: number, task: () => void): Cancel;
}

export const systemClock: PumpClock = {
    now: () => Date.now(),
    elapsed: () => performance.now(),
    after(ms, task) {
        const timer = setTimeout(task, ms);
        return () => clearTimeout(timer);
    },
    every(ms, task) {
        const timer = setInterval(task, ms);
        return () => clearInterval(timer);
    }
};

export interface PumpLink {
    connect(): void;
    destroy(): void;
    readInputRegisters(address: number, count: number): Promise<number[]>;
    readHoldingRegisters(address: number, count: number): Promise<number[]>;
    writeSingleRegister(address: number, raw: number): Promise<unknown>;
    writeMultipleRegisters(address: number, words: number[]): Promise<unknown>;
}

interface LinkEvents {
    connected(): void;
    error(reason: Error): void;
    closed(): void;
}

export interface PumpRuntime {
    clock: PumpClock;
    createLink(host: string, transport: Transport, timeoutMs: number, events: LinkEvents): PumpLink;
}

export const tcpRuntime: PumpRuntime = {
    clock: systemClock,
    createLink(host, {port, unitId}, timeoutMs, events) {
        const socket = new net.Socket();
        const client = new ModbusTCPClient(socket, unitId, 5000);
        const timeout = () => socket.destroy(Object.assign(
            new Error(`connect timed out after ${Math.round(timeoutMs / 1000)} s`),
            {code: 'ETIMEDOUT'}));
        socket.once('connect', () => {
            socket.removeListener('timeout', timeout);
            socket.setTimeout(0);
            events.connected();
        });
        socket.on('error', events.error);
        socket.once('close', events.closed);
        return {
            connect() {
                socket.setTimeout(timeoutMs, timeout);
                socket.connect({port, host});
            },
            destroy() { socket.destroy(); },
            async readInputRegisters(address, count) {
                const reply = await client.readInputRegisters(address, count);
                return Array.from(reply.response.body.values);
            },
            async readHoldingRegisters(address, count) {
                const reply = await client.readHoldingRegisters(address, count);
                return Array.from(reply.response.body.values);
            },
            writeSingleRegister: (address, raw) => client.writeSingleRegister(address, raw),
            writeMultipleRegisters: (address, words) => client.writeMultipleRegisters(address, words)
        };
    }
};
