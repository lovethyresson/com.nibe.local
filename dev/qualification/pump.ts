import assert from 'node:assert/strict';
import net from 'node:net';

// A closed loop. Neither the fixture nor the client accepts an address from the user.
// Record the actual FC, address and value of every write, including automatic ones.
export const LOOPBACK = '127.0.0.1';
export async function simulator(series: 's' | 'f') {
    const s = series === 's';
    const offset = s ? 0 : 40001;
    const peers = new Set<net.Socket>();
    const writes: number[][] = [];
    let connections = 0, requests = 0, delay = 0, phase = 0, choice = 0, boost = 0;
    function value(address: number) {
        const charging = phase >= 2 && phase <= 4;
        const idle = phase === 5;
        switch (address) {
            case 1028: return charging || idle ? 10 : 30;
            case 43086: return charging ? 20 : idle ? 10 : 30;
            case 3804: return phase === 3 ? 0x8000 : charging ? 20 : idle ? 10 : 30;
            case 697: return boost;
            case 56: case 47041: return choice;
            case 1975: case 45001: return phase === 3 ? 0x8000 : phase === 2 || phase === 4 ? 438 : 0;
            case 2305: case 43375: case 43141: return idle ? 3 : charging ? 180 : 120;
            case 2166: return idle ? 30 : charging ? 1800 : 1200;
            case 5: case 40008: return 340;
            case 8: case 40013: return 490;
            case 9: case 40014: return 460;
            default: return 0;
        }
    }
    function answer(frame: Buffer) {
        requests++;
        const fc = frame[7], address = frame.readUInt16BE(8) + offset;
        const count = frame.readUInt16BE(10);
        if (fc === 3 || fc === 4) {
            assert.ok(count === 1 || count === 2);
            const reply = Buffer.alloc(9 + 2 * count);
            frame.copy(reply, 0, 0, 8);
            reply.writeUInt16BE(reply.length - 6, 4);
            reply[8] = count * 2;
            if (phase === 10) reply.fill(255, 9);
            else if (phase === 6 && [2305, 2166, 43375, 43141, 43084].includes(address))
                reply.writeUInt16BE(0x8000, reply.length - 2);
            else reply.writeUInt16BE(value(address), 9);
            return reply;
        }
        assert.equal(fc, s ? 6 : 16);
        if (fc === 16) assert.equal(count, 1);
        const word = fc === 6 ? count : frame.readUInt16BE(13);
        writes.push([fc, address, word]);
        if (address === 697) boost = word;
        else if (address === (s ? 56 : 47041)) choice = word;
        else throw new Error('Unexpected write address ' + address);
        const ack = Buffer.from(frame.subarray(0, 12));
        ack.writeUInt16BE(6, 4);
        return ack;
    }
    const server = net.createServer(peer => {
        peers.add(peer);
        connections++;
        assert.equal(peers.size, 1, 'overlapping sockets');
        peer.on('close', () => peers.delete(peer));
        let pending = Buffer.alloc(0);
        peer.on('data', chunk => {
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= 6) {
                const end = 6 + pending.readUInt16BE(4);
                if (pending.length < end) break;
                const reply = answer(pending.subarray(0, end));
                pending = pending.subarray(end);
                if (delay) setTimeout(() => peer.write(reply), delay);
                else peer.write(reply);
                delay = 0;
            }
        });
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, LOOPBACK, resolve);
    });
    return {
        transport: {port: (server.address() as net.AddressInfo).port, unitId: 1, addressBase: offset},
        begin(step: number, latency: number) {
            phase = step;
            if (phase === 2 && s) boost = 2;
            delay = latency;
            writes.length = 0;
        },
        writes,
        stats: () => ({connections, requests, sockets: peers.size}),
        drop: () => peers.forEach(peer => peer.destroy()),
        close: () => new Promise<void>(resolve => {
            peers.forEach(peer => peer.destroy());
            server.close(() => resolve());
        })
    };
}
