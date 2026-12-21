import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const {JSDOM} = require('jsdom');

const read = (file: string) => readFileSync(file, 'utf8');

for (const driver of ['nibe_s', 'nibe_f']) {
    test(driver + ' pairing waits for consent, ignores a late reply and saves only a changed answer', async t => {
        const dom = new JSDOM(read('drivers/' + driver + '/pair/devices.html'), {runScripts: 'outside-only'});
        t.after(() => dom.window.close());
        const win = dom.window;
        const doc = win.document;
        const locale = JSON.parse(read('locales/sv.json'));
        const pending: Array<(error: string | null, value?: any) => void> = [];
        const writes: boolean[] = [];
        const device = {name: 'Main', data: {id: 'main', role: 'main'}, store: {}};
        let expire!: () => void;
        let created = 0, failOnce = true;
        win.setTimeout = (fn: () => void) => { expire = fn; return 1; };
        win.Homey = {
            __: (key: string) => key.split('.').reduce((value: any, part) => value[part], locale),
            setTitle() {}, showLoadingOverlay() {}, hideLoadingOverlay() {}, done() {},
            async createDevice() {
                if (failOnce) { failOnce = false; throw new Error('Disconnected'); }
                created++;
            },
            emit(event: string, value: any, callback: any) {
                if (event === 'get_context') return pending.push(callback);
                if (event === 'get_pairing_devices') return callback(null, [
                    {role: 'main', name: 'Main', groups: [], detected: true, device}
                ]);
                if (event === 'set_analytics_consent') writes.push(value);
                callback(null, device);
            }
        };
        for (const script of doc.querySelectorAll('script[src]'))
            win.eval(read(script.getAttribute('src').replace('../../../', '')));
        assert.equal(doc.documentElement.lang, 'sv');
        assert.equal(doc.querySelector('#add').style.display, 'none');
        pending[0]('Unavailable');
        const retry = () => doc.querySelector('#devices button').click();
        retry();
        pending[1](null, {});
        retry();
        expire();
        assert.equal(doc.querySelector('#add').style.display, 'none');
        assert.equal(created, 0);
        assert.deepEqual(writes, []);
        retry();
        pending[3](null, {analyticsConsent: true});
        const toggle = doc.querySelector('#analytics-consent');
        assert.equal(toggle.checked, true);
        toggle.click();
        pending[2](null, {analyticsConsent: true});
        assert.equal(toggle.checked, false);
        await assert.rejects(win.commitDevices(() => {}), /Disconnected/);
        await win.commitDevices(() => {});
        assert.deepEqual(writes, [false]);
        assert.equal(created, 1);
    });
}

test('live alarms retain the original disclosure, focus and language across repeat codes', t => {
    const dom = new JSDOM(read('settings/index.html'), {runScripts: 'outside-only'});
    t.after(() => dom.window.close());
    const win = dom.window;
    const doc = win.document;
    win.eval(doc.querySelector('script:not([src])').textContent);
    const reads: Array<(error: null, value: any[]) => void> = [];
    let changed!: (name: string) => void;
    win.onHomeyReady({getLanguage: () => 'nl', ready() {}, on(_: string, cb: any) { changed = cb; },
        get(key: string, cb: any) { if (key === 'alarmHistory') reads.push(cb); else cb(null, false); }});
    const alarm = {code: 52, text: 'Alarm', t: 100, advice: 'Kontrollera givaren'};
    reads[0](null, [alarm]);
    assert.equal(doc.documentElement.lang, 'nl');
    assert.equal(doc.querySelector('.advice').lang, 'sv');
    const head = doc.querySelector('.head');
    head.click();
    const summary = doc.querySelector('.orig summary');
    summary.click();
    summary.focus();
    changed('alarmHistory');
    changed('alarmHistory');
    reads[2](null, [{...alarm, t: 101}, alarm]);
    reads[1](null, [alarm]);
    assert.equal(doc.querySelectorAll('.head').length, 2);
    assert.equal(doc.querySelectorAll('.head')[1], head);
    assert.equal(head.getAttribute('aria-expanded'), 'true');
    assert.equal(summary.parentElement.open, true);
    assert.equal(doc.activeElement, summary);
    changed('alarmHistory');
    reads[3](null, []);
    assert.equal(doc.activeElement.id, 'h-title');
    assert.equal(doc.getElementById('empty').hidden, false);
});
