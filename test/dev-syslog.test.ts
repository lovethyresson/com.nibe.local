import test from 'node:test';
import assert from 'node:assert';
import {MAX_LINE, isDevBuild, isOldRunLog, logLine, syslogMessage, syslogTarget} from '../lib/dev-syslog';

test('dev logging: a line carries the time, level and formatted message, and a long one is cut', () => {
    assert.deepStrictEqual(logLine(Date.UTC(2026, 11, 10, 9), 'log', ['[%s] hour', 'heating', {b: 2.2}]),
        {t: '2026-12-10T09:00:00.000Z', l: 'log', m: '[heating] hour { b: 2.2 }'});
    assert.strictEqual(logLine(0, 'err', ['x'.repeat(MAX_LINE + 10)]).m.length, MAX_LINE + 1);
});

test('dev logging: a syslog target is host:port, and anything else turns it off', () => {
    assert.deepStrictEqual(syslogTarget('10.136.0.3:5514'), {host: '10.136.0.3', port: 5514});
    assert.deepStrictEqual(syslogTarget(' nas.local:514 '), {host: 'nas.local', port: 514});
    for (const bad of [undefined, '', '10.136.0.3', '10.136.0.3:0', '10.136.0.3:70000', 'a b:514', 5514])
        assert.strictEqual(syslogTarget(bad), undefined, String(bad));
});

test('dev logging: a syslog message carries the time, the app name and the JSON line', () => {
    const line = logLine(Date.UTC(2026, 11, 12, 21), 'err', ['boom']);
    const json = JSON.stringify(line);
    assert.strictEqual(syslogMessage(line, json), `<11>1 2026-12-12T21:00:00.000Z homey com.nibe.local - - - ${json}`);
    assert.ok(syslogMessage({...line, l: 'log'}, json).startsWith('<14>1 '));
});

test('dev logging: only a build installed or run with the Homey CLI sends', () => {
    assert.strictEqual(isDevBuild('devkit_install'), true);
    assert.strictEqual(isDevBuild('devkit_run'), true);
    for (const store of ['appstore', 'appstore_test', '', undefined, null, 1]) assert.strictEqual(isDevBuild(store), false, String(store));
});

test('dev logging: the old run log files are removed, nothing else', () => {
    for (const old of ['smart-484fe62fa64818af06e56689.run.jsonl', 'smart-484fe62fa64818af06e56689.run.jsonl.1', 'smart-abc.run.jsonl.tmp'])
        assert.strictEqual(isOldRunLog(old), true, old);
    for (const keep of ['smart-484fe62fa64818af06e56689.bin', 'tank-trace-10.136.1.93.jsonl', 'autopilot-ad9d.shadow.jsonl', 'x.run.jsonl.2'])
        assert.strictEqual(isOldRunLog(keep), false, keep);
});
