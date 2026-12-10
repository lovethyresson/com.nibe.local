import test from 'node:test';
import assert from 'node:assert';
import {MAX_LINE, keptText, runLine, runLogName} from '../lib/run-log';

test('run log: a line carries the time, level and formatted message, and a long one is cut', () => {
    assert.deepStrictEqual(runLine(Date.UTC(2026, 11, 10, 9), 'log', ['[%s] hour', 'heating', {b: 2.2}]),
        {t: '2026-12-10T09:00:00.000Z', l: 'log', m: '[heating] hour { b: 2.2 }'});
    assert.strictEqual(runLine(0, 'err', ['x'.repeat(MAX_LINE + 10)]).m.length, MAX_LINE + 1);
});

test('run log: the trim keeps the last 14 days within the size cap, and drops lines that do not parse', () => {
    const now = Date.UTC(2026, 11, 10);
    const line = (daysAgo: number) => JSON.stringify({t: new Date(now - daysAgo * 86_400_000).toISOString(), l: 'log', m: String(daysAgo)});
    const text = [line(20), line(15), 'garbage', line(13), line(0), ''].join('\n');
    assert.strictEqual(keptText(text, now), `${line(13)}\n${line(0)}\n`);
    assert.strictEqual(keptText(line(30), now), '');
    // The size cap keeps the newest lines that fit.
    assert.strictEqual(keptText([line(2), line(1), line(0)].join('\n'), now, 14 * 86_400_000, 2 * (line(0).length + 1)),
        `${line(1)}\n${line(0)}\n`);
});

test('run log: the file sits beside the history file, and only a plain name is taken', () => {
    assert.strictEqual(runLogName('smart-484fe62fa64818af06e56689.bin'), 'smart-484fe62fa64818af06e56689.run.jsonl');
    assert.strictEqual(runLogName('../etc/passwd.bin'), undefined);
    assert.strictEqual(runLogName('smart-abc.json'), undefined);
});
