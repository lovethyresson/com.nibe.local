import test from 'node:test';
import assert from 'node:assert';
import {MAX_LINE, RUN_LOG_ROTATE_BYTES, runLine, runLogName, shouldRotate, syslogMessage, syslogTarget} from '../lib/run-log';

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

test('run log: a syslog target is host:port, and anything else turns it off', () => {
    assert.deepStrictEqual(syslogTarget('10.136.0.3:5514'), {host: '10.136.0.3', port: 5514});
    assert.deepStrictEqual(syslogTarget(' nas.local:514 '), {host: 'nas.local', port: 514});
    for (const bad of [undefined, '', '10.136.0.3', '10.136.0.3:0', '10.136.0.3:70000', 'a b:514', 5514])
        assert.strictEqual(syslogTarget(bad), undefined, String(bad));
});

test('run log: a syslog message carries the time, the app name and the JSON line', () => {
    const line = runLine(Date.UTC(2026, 11, 12, 21), 'err', ['boom']);
    const json = JSON.stringify(line);
    assert.strictEqual(syslogMessage(line, json), `<11>1 2026-12-12T21:00:00.000Z homey com.nibe.local - - - ${json}`);
    assert.ok(syslogMessage({...line, l: 'log'}, json).startsWith('<14>1 '));
});
