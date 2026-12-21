import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import Module from 'node:module';
import {Http} from '@amplitude/analytics-node/lib/cjs/transports/http';
const {JSDOM} = require('jsdom');

test('an F-only installation can change consent in app settings, including a rejected save', () => {
    const dom = new JSDOM(readFileSync('settings/index.html', 'utf8'), {runScripts: 'outside-only'});
    const win = dom.window;
    win.eval(win.document.querySelector('script:not([src])').textContent);
    let value = true, fail = false, alerted = false;
    let changed!: (name: string) => void;
    win.onHomeyReady({getLanguage: () => 'sv', ready() {}, alert() { alerted = true; },
        on(_event: string, fn: any) { changed = fn; },
        get(key: string, cb: any) { cb(null, key === 'analytics_consent' ? value : []); },
        set(key: string, next: boolean, cb: any) {
            assert.equal(key, 'analytics_consent');
            if (!fail) value = next;
            cb(fail ? 'save failed' : null);
        }});
    const toggle = win.document.getElementById('consent');
    assert.equal(toggle.checked, true);
    toggle.click();
    assert.equal(value, false);
    fail = true;
    toggle.click();
    assert.equal(alerted, true);
    assert.equal(toggle.checked, false);
    value = true;
    changed('analytics_consent');
    assert.equal(toggle.checked, true);
    dom.window.close();
});

test('a revoked analytics client cannot upload even after a later grant', async t => {
    const grants: any[] = [];
    const sends = t.mock.method(Http.prototype, 'send', async () => null);
    const loader = Module as any;
    const original = loader._load;
    let analytics: typeof import('../lib/analytics');
    try {
        loader._load = function (id: string, ...args: any[]) {
            if (id !== '@amplitude/analytics-node') return original.call(this, id, ...args);
            return {createInstance: () => ({
                init(_key: string, options: any) { grants.push(options.transportProvider); return {promise: Promise.resolve()}; },
                setOptOut() {}
            })};
        };
        analytics = require('../lib/analytics');
    } finally { loader._load = original; }
    const settings = new Map<string, any>();
    const homey = {settings};
    analytics.initAnalytics(homey, () => {}, assert.fail);
    assert.equal(grants.length, 0);
    analytics.setAnalyticsConsent(homey, true);
    await grants[0].send('mock', {});
    analytics.reportInstallProfile({} as any);
    analytics.setAnalyticsConsent(homey, false);
    await grants[0].send('mock', {});
    assert.equal(sends.mock.callCount(), 1);
    analytics.setAnalyticsConsent(homey, true);
    await grants[0].send('mock', {});
    await grants[1].send('mock', {});
    assert.equal(sends.mock.callCount(), 2);
    analytics.setAnalyticsConsent(homey, false);
});
