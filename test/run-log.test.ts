import test from 'node:test';
import assert from 'node:assert';
import {MAX_LINE, RUN_LOG_ROTATE_BYTES, runLine, runLogName, shouldRotate} from '../lib/run-log';

test('run log: a line carries the time, level and formatted message, and a long one is cut', () => {
    assert.deepStrictEqual(runLine(Date.UTC(2026, 11, 10, 9), 'log', ['[%s] hour', 'heating', {b: 2.2}]),
        {t: '2026-12-10T09:00:00.000Z', l: 'log', m: '[heating] hour { b: 2.2 }'});
    assert.strictEqual(runLine(0, 'err', ['x'.repeat(MAX_LINE + 10)]).m.length, MAX_LINE + 1);
});

test('run log: the file is moved aside only past its limit', () => {
    assert.strictEqual(shouldRotate(RUN_LOG_ROTATE_BYTES), false);
    assert.strictEqual(shouldRotate(RUN_LOG_ROTATE_BYTES + 1), true);
    assert.strictEqual(shouldRotate(0), false);
});

test('run log: the file sits beside the history file, and only a plain name is taken', () => {
    assert.strictEqual(runLogName('smart-484fe62fa64818af06e56689.bin'), 'smart-484fe62fa64818af06e56689.run.jsonl');
    assert.strictEqual(runLogName('../etc/passwd.bin'), undefined);
    assert.strictEqual(runLogName('smart-abc.json'), undefined);
});
