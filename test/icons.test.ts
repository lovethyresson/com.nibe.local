import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const app = JSON.parse(readFileSync('app.json', 'utf8'));
const svg = (file: string) => readFileSync(file, 'utf8');

test('custom capability artwork resolves in the manifest and matches the Compose source', () => {
    for (const [family, spec] of Object.entries(app.capabilities) as [string, any][]) {
        const compose = JSON.parse(readFileSync('.homeycompose/capabilities/' + family + '.json', 'utf8'));
        assert.equal(spec.icon, compose.icon, family);
        assert.match(spec.icon, /^\/assets\/images\/[\w-]+\.svg$/);
        const artwork = svg('.' + spec.icon);
        assert.match(artwork, /<svg\b[^>]*viewBox="0 0 24 24"/, family);
        assert.doesNotMatch(artwork, /<(?:text|image|script)\b/, family);
    }
    const symbols = (families: string[]) => new Set(families.map(name => app.capabilities[name].icon));
    assert.equal(symbols(['boolean_NIBE', 'status_NIBE', 'alarm_text_NIBE']).size, 3);
    assert.equal(symbols(['fuse_NIBE', 'measure_watt_NIBE', 'measure_percentage_NIBE']).size, 3);
});

test('the Hot water boost toggle keeps the existing Flow, translations and default power action', () => {
    const key = 'boolean_NIBE.h697_more_hotwater';
    const driver = app.drivers.find((d: any) => d.id === 'nibe_s');
    const toggle = driver.capabilitiesOptions[key];
    const action = app.flow.actions.find((card: any) => card.id === key + '.onoff');
    assert.equal(toggle.title.en, 'Hot water boost');
    assert.equal(toggle.uiQuickAction, false);
    assert.equal(driver.capabilitiesOptions['onoff.h195_enable_hotwater'].title.en, 'Allow hot water');
    assert.equal(action.args[0].filter, 'driver_id=nibe_s&capabilities=' + key);
    assert.deepEqual(action.title, toggle.title);
    for (const lang of ['en', 'sv', 'de', 'nl', 'no', 'da']) {
        assert.ok(toggle.title[lang]);
        assert.equal(action.titleFormatted[lang], toggle.title[lang] + ' – [[state]]');
    }
    assert.equal(app.capabilities.boolean_NIBE.icon, '/assets/images/controls.svg');
    assert.equal(app.capabilities.f_hotwater_boost.icon, '/assets/images/boost.svg');
    assert.equal(app.capabilities.hotwater_increase_NIBE.icon, app.capabilities.f_hotwater_boost.icon);
});

test('both series use the same device silhouettes and distinct role artwork', () => {
    const roles = ['main', 'heating', 'cooling', 'hotwater', 'pool', 'solar'];
    const art = new Set<string>();
    const inline = JSON.parse(svg('assets/pair/setup.js').match(/var artwork = (\{[^;]+\});/)![1]);
    for (const name of roles) {
        const image = svg('drivers/nibe_s/assets/' + name + '.svg');
        assert.equal(svg('drivers/nibe_f/assets/' + name + '.svg'), image);
        assert.equal(inline[name], image.trim().replace(/>\s+</g, '><').replace(/#111111|#111|#000000|#000/g, 'currentColor'));
        art.add(image);
    }
    assert.equal(art.size, roles.length);
    for (const series of ['nibe_s', 'nibe_f']) {
        assert.equal(svg('drivers/' + series + '/assets/icon.svg'), svg('drivers/' + series + '/assets/main.svg'));
    }
});

test('Room sensor pairing uses the packaged device artwork', () => {
    const inline = svg('assets/pair/sensors.js').match(/var ICON = '([^']+)';/)![1];
    const packaged = svg('drivers/nibe_s_sensor/assets/icon.svg').trim().replace(/>\s+</g, '><').replace(/#111/g, 'currentColor');
    assert.equal(inline.replace(' aria-hidden="true"', ''), packaged);
});
