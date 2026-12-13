import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import Module from 'node:module';
import {sProfile} from '../drivers/nibe_s/profile';
import {capabilitySyncPlan} from '../lib/roles';
const {JSDOM} = require('jsdom');
// The real driver, with only the Homey runtime boundary replaced, so a test can hand the view
// what pairing actually sends it.
const loader = Module as any;
const originalLoad = loader._load;
let DriverClass: any;
try {
    loader._load = function (id: string, ...args: any[]) {
        return id === 'homey' ? {Device: class {}, Driver: class {}} : originalLoad.call(this, id, ...args);
    };
    DriverClass = require('../lib/driver').NibePumpDriver;
} finally {
    loader._load = originalLoad;
}
const english = JSON.parse(readFileSync('locales/en.json', 'utf8'));
function fixture(mode = 'pair', role = 'hotwater', zoneCount = 0, storedZone?: number, extra: {context?: any; results?: any; pairing?: any[]; answers?: Record<string, any>} = {}) {
    const dom = new JSDOM(readFileSync(mode === 'pair' ? 'drivers/nibe_s/pair/devices.html' : 'drivers/nibe_s/repair/features.html', 'utf8'), {runScripts: 'outside-only'});
    const win = dom.window;
    const created: any[] = []; const emitted: any[] = [];
    const sources = [{address: 116, label: 'Climate system 1', value: 22}, {address: 26, label: 'BT50', value: 21}];
    const tanks = {minLitres: 20, maxLitres: 1000, tanks: [{id: 'vpb', litres: 180, name: 'VPB 200'}]};
    const zones = Array.from({length: zoneCount}, (_, i) => ({address: 2505 + 2 * i, label: 'Zone ' + (i + 1), value: 20 + i}));
    const group = {id: 'heating', name: 'Heating', selected: true,
        caps: [{name: 'measure_temperature', title: 'Indoor temperature', detected: true},
            {name: 'target_temperature', title: 'Target temperature', detected: true}],
        registers: [{name: 'measure_temperature', title: 'Indoor temperature'}, {name: 'target_temperature', title: 'Target temperature'}]};
    const heatingChoices = zoneCount ? {measure_temperature: sources, target_temperature: zones} : {measure_temperature: sources};
    const candidates = ['heating', 'hotwater'].map((role, i) => ({role, name: role, description: role + ' description', detected: true,
        device: {name: role, data: {id: role}, store: {selection: {addresses: {measure_temperature: 116}}}},
        groups: [group], choices: i ? {} : heatingChoices, tanks: i ? tanks : null, smart: i ? extra.context?.pairSmart : extra.context?.heatingSmart}));
    win.Homey = {__: (key: string) => key.split('.').reduce((o: any, k: string) => o?.[k], english) ?? key,
        setTitle() {}, showLoadingOverlay() {}, hideLoadingOverlay() {}, done() {}, alert(message: string) { throw new Error(message); },
        createDevice: async (d: any) => { created.push(d); },
        emit(name: string, data: any, callback: any) {
            emitted.push({name, data});
            const results: any = {...extra.results, get_context: {mode, role, groups: [group], tanks,
                selection: {groups: {heating: true}, hotwater: {tankId: 'custom', litres: 275, inletC: 9},
                    addresses: storedZone ? {target_temperature: storedZone} : {}}, ...extra.context},
                get_indoor_sensors: Array.from({length: 30}, (_, i) => ({deviceId: 'sensor' + i, capabilityId: 'measure_temperature', name: 'Sensor ' + i, room: i < 15 ? 'Home / Ground floor' : 'Home / Upstairs', type: 'sensor', app: 'test', value: 20 + i / 10, available: true, updatedAt: Date.now()})),
                activate_indoor: {measured: 21},
                validate_indoor_sensors: {config: {...data, state: 'pending'}, value: 21},
                get_pairing_devices: extra.pairing ?? candidates, get_detection: {choices: heatingChoices}};
            callback(null, extra.answers?.[name] ?? results[name]);
        }};
    win.document.querySelectorAll('[data-i18n]').forEach((n: any) => { n.textContent = win.Homey.__(n.dataset.i18n); });
    const previousView = win.document.createElement('div'); previousView.hidden = true;
    previousView.innerHTML = '<div class="pair-hero"><div class="pair-hero-title">Previous view</div><p class="pair-hero-sub">Previous intro</p></div><form></form>';
    win.document.body.prepend(previousView);
    for (const file of ['setup', 'tank', mode === 'pair' ? 'devices' : 'features'])
        win.eval(readFileSync('assets/pair/' + file + '.js', 'utf8'));
    const click = (text: string) => {
        const b = [...win.document.querySelectorAll('button')].find((n: any) => (n.textContent || n.getAttribute('aria-label')) === text && !n.closest('[hidden]') && n.style.display !== 'none') as any;
        assert.ok(b, 'Visible button: ' + text); assert.equal(b.disabled, false, text + ' should be enabled'); b.click();
    };
    const menu = (text: string) => {
        const b = [...win.document.querySelectorAll('.setup-menu')].find((n: any) => n.textContent.includes(text)) as any;
        assert.ok(b); b.click();
    };
    return {win, dom, click, menu, created, emitted};
}
test('pairing preserves native source and custom tank through overview and Back, commits only at final review', async () => {
    const f = fixture(); const {win, click, menu} = f;
    click('Continue'); menu('Heating setup');
    const source = win.document.querySelector('input[data-source][value="26"]'); source.checked = true;
    click('Save setup'); menu('Hot water setup');
    const tank = win.document.querySelector('#pair1-tank');
    assert.ok([...tank.options].some((o: any) => o.textContent.includes('VPB 200')));
    tank.value = 'custom'; tank.dispatchEvent(new win.Event('change'));
    win.document.querySelector('#pair1-litres').value = '275';
    click('Save setup'); click('Back');
    assert.equal(f.created.length, 0);
    click('Continue'); menu('Hot water setup');
    assert.equal(win.document.querySelector('#pair1-litres').value, '275');
    click('Save setup'); click('Review setup');
    assert.equal(win.document.querySelectorAll('#analytics-consent').length, 1);
    await tick(); click('Add selected devices'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.created.length, 2);
    assert.equal(f.created[0].store.selection.addresses.measure_temperature, 26);
    assert.equal(f.created[1].store.selection.hotwater.litres, 275);
    assert.equal(f.emitted.some(e => e.name === 'activate_indoor'), false);
    f.dom.window.close();
});
test('Repair: the setup list says Review changes, and only What changes says Save changes', () => {
    // Heating (Smart mode on, so already set up) and hot water share the one setup list.
    const f = fixture('repair', 'heating', 0, undefined, {context: {smart: true}});
    f.click('Continue'); f.menu('Hot water setup'); f.click('Save setup');
    const visible = (text: string) => [...f.win.document.querySelectorAll('button')]
        .filter((b: any) => (b.textContent || b.getAttribute('aria-label')) === text && !b.closest('[hidden]')).length;
    assert.ok(f.win.document.body.textContent.includes('Heating setup'));
    assert.equal(visible('Save changes'), 0, 'the setup list only leads on');
    f.click('Review changes');
    assert.equal(visible('Save changes'), 1, 'What changes saves');
    f.dom.window.close();
});
test('hot water Repair retains catalogue and custom tank without saving when navigating', async () => {
    const f = fixture('repair'); f.click('Continue'); f.menu('Hot water setup');
    assert.equal(f.win.document.querySelector('#repair-tank').value, 'custom');
    assert.equal(f.win.document.querySelector('#repair-litres').value, '275');
    f.click('Back'); assert.equal(f.emitted.some(e => e.name === 'selection_done'), false);
    f.menu('Hot water setup'); f.click('Save setup'); f.click('Review changes');
    // Review changes opens What changes, which asks the driver for the preview; saving is the next click.
    assert.ok(f.emitted.some(e => e.name === 'preview_changes')); assert.equal(f.emitted.some(e => e.name === 'selection_done'), false);
    await tick(); f.click('Save changes');
    const saved = f.emitted.find(e => e.name === 'selection_done');
    assert.ok(saved); assert.equal(saved.data.hotwater.litres, 275);
    f.dom.window.close();
});

test('Homey picker is search-first, preserves selections across searches, and pairs a pending feed without writes', async () => {
    const f = fixture(); const {win, click, menu} = f;
    click('Continue'); menu('Heating setup');
    const homey = win.document.querySelectorAll('input[name="temperature-mode"]')[1]; homey.click();
    click('Choose sensors'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(win.document.querySelectorAll('.setup-sensor').length, 0);
    click('Show all sensors');
    assert.equal(win.document.querySelectorAll('.setup-sensor').length, 8);
    win.document.querySelector('.setup-sensor input').click();
    const search = win.document.querySelector('input[type=search]');
    search.value = 'Sensor 29'; search.dispatchEvent(new win.Event('input'));
    assert.equal(win.document.querySelectorAll('.setup-sensor').length, 1);
    win.document.querySelector('.setup-sensor input').click();
    click('Review sensors'); await new Promise(resolve => setImmediate(resolve));
    click('Save setup'); menu('Hot water setup'); click('Save setup'); click('Review setup');
    await tick(); click('Add selected devices'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.created[0].store.indoorSensors.state, 'pending');
    assert.deepEqual(Array.from(f.created[0].store.indoorSensors.sensors, (s: any) => s.deviceId), ['sensor0', 'sensor29']);
    assert.equal(f.emitted.some(e => e.name === 'activate_indoor'), false);
    f.dom.window.close();
});

test('temperature source choices explain which sensors supply the reading', () => {
    const f = fixture(); f.click('Continue'); f.menu('Heating setup');
    const doc = f.win.document.getElementById('nibe-pair-setup');
    const cards = doc.querySelectorAll('.setup-source-card');
    assert.equal(cards.length, 2);
    assert.match(cards[0].textContent, /your heat pump’s own temperature sensor/);
    assert.match(cards[1].textContent, /own Homey temperature sensors/);
    assert.ok(cards[1].contains(doc.querySelector('.setup-source-description')));
    assert.equal(doc.querySelector('.pair-hero-title').textContent, 'Choose your temperature source');
    f.dom.window.close();
});

test('review failures appear beside the action and leave a working retry button', async () => {
    const f = fixture(); f.click('Continue'); f.menu('Heating setup');
    f.win.document.querySelectorAll('input[name="temperature-mode"]')[1].click();
    f.click('Choose sensors'); await new Promise(resolve => setImmediate(resolve));
    f.click('Show all sensors'); f.win.document.querySelector('.setup-sensor input').click();
    assert.ok(f.win.document.querySelector('.setup-chip'));
    const originalEmit = f.win.Homey.emit;
    f.win.Homey.emit = (name: string, data: any, callback: any) => {
        if (name === 'validate_indoor_sensors') callback({message: 'A selected sensor is unavailable.'});
        else originalEmit(name, data, callback);
    };
    f.click('Review sensors'); await new Promise(resolve => setImmediate(resolve));
    const error = f.win.document.querySelector('.setup-error');
    assert.match(error.textContent, /unavailable/);
    assert.equal(error.nextElementSibling.textContent, 'Review sensors');
    assert.equal(error.nextElementSibling.disabled, false);
    f.win.Homey.emit = originalEmit;
    f.click('Review sensors'); await new Promise(resolve => setImmediate(resolve));
    assert.match(f.win.document.querySelector('.setup-shell').textContent, /Average|Temperature to send/);
    f.dom.window.close();
});

test('pump instructions are grouped and successful verification celebrates confirmed receipt', async () => {
    const f = fixture('repair', 'heating'); f.click('Continue'); f.menu('Heating setup');
    f.win.document.querySelectorAll('input[name="temperature-mode"]')[1].click();
    f.click('Choose sensors'); await new Promise(resolve => setImmediate(resolve));
    f.click('Show all sensors'); f.win.document.querySelector('.setup-sensor input').click();
    f.click('Review sensors'); await new Promise(resolve => setImmediate(resolve));
    f.click('Set up your heat pump');
    const groups = f.win.document.querySelectorAll('.setup-task-group');
    assert.equal(groups.length, 2);
    assert.equal(groups[0].querySelectorAll('li strong').length, 3);
    assert.equal(groups[1].querySelector('details').open, false);
    groups[1].querySelector('input').click(); f.click('Verify settings');
    await new Promise(resolve => setImmediate(resolve));
    const success = f.win.document.querySelector('.setup-success');
    assert.ok(success); assert.match(success.textContent, /You’re all set/);
    assert.match(success.textContent, /21 °C/); assert.match(success.textContent, /1 sensor connected/);
    f.click('Continue'); assert.ok(f.win.document.querySelector('.setup-menu'));
    f.dom.window.close();
});

test('pairing asks for the thermostat zone as its own step, with nothing preselected', async () => {
    const f = fixture('pair', 'hotwater', 2); const {win, click, menu} = f;
    click('Continue'); menu('Heating setup');
    const doc = win.document.getElementById('nibe-pair-setup');
    assert.equal(doc.querySelector('.pair-hero-title').textContent, 'Which zone should the thermostat set?');
    const cards = doc.querySelectorAll('.setup-shell .setup-source-card');
    assert.equal(cards.length, 2);
    assert.match(cards[1].textContent, /Zone 2.*Target 21 °C/);
    assert.equal(doc.querySelector('input[data-source="target_temperature"]:checked'), null, 'no silent zone 1 default');
    const next = [...doc.querySelectorAll('.setup-shell button')].find((b: any) => b.textContent === 'Continue') as any;
    assert.equal(next.disabled, true);
    const zone2 = doc.querySelector('input[data-source="target_temperature"][value="2507"]');
    zone2.click();
    assert.equal(next.disabled, false);
    assert.ok(cards[1].classList.contains('is-selected'));
    click('Continue');
    assert.equal(doc.querySelector('.pair-hero-title').textContent, 'Choose your temperature source');
    assert.equal(doc.querySelector('.setup-shell input[data-source="target_temperature"]'), null, 'zone not repeated');
    click('Back');
    assert.equal(doc.querySelector('input[data-source="target_temperature"]:checked').value, '2507', 'Back keeps the pick');
    click('Continue'); click('Save setup'); menu('Hot water setup'); click('Save setup'); click('Review setup');
    assert.match(doc.querySelector('.setup-shell').textContent, /The Heating thermostat sets Zone 2/);
    await tick(); click('Add selected devices'); await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.created[0].store.selection.addresses.target_temperature, 2507);
    f.dom.window.close();
});

test('Repair preselects the stored zone and saves a new pick; a single zone skips the step', async () => {
    const f = fixture('repair', 'heating', 3);
    f.click('Continue'); f.menu('Heating setup');
    const doc = f.win.document.getElementById('nibe-repair-setup');
    assert.equal(doc.querySelector('.pair-hero-title').textContent, 'Which zone should the thermostat set?');
    doc.querySelector('input[data-source="target_temperature"][value="2509"]').click();
    f.click('Continue'); f.click('Save setup'); f.menu('Hot water setup'); f.click('Save setup'); f.click('Review changes'); await tick(); f.click('Save changes');
    const saved = f.emitted.find(e => e.name === 'selection_done');
    assert.equal(saved.data.sources.target_temperature, 2509);
    f.dom.window.close();

    const again = fixture('repair', 'heating', 3, 2507);
    again.click('Continue'); again.menu('Heating setup');
    assert.equal(again.win.document.querySelector('input[data-source="target_temperature"]:checked').value, '2507');
    again.dom.window.close();

    const one = fixture('repair', 'heating', 1); one.click('Continue'); one.menu('Heating setup');
    assert.equal(one.win.document.getElementById('nibe-repair-setup').querySelector('.pair-hero-title').textContent, 'Choose your temperature source');
    assert.equal(one.win.document.querySelector('input[data-source="target_temperature"]'), null);
    one.dom.window.close();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const ticks = async (n = 4) => { for (let k = 0; k < n; k++) await tick(); };
const NO_SOLAR = {meters: [], meter: null, solar: [], followsSun: false, peakKw: null, live: null, forecast: null};
const P1 = {meters: [{id: 'p1', name: 'P1 Meter', w: -1200}], meter: 'p1', solar: [], followsSun: true, peakKw: 2.4, live: null, forecast: null};
const sm = english.pair.setup.smart;
/** Equal as JSON: objects made in the page are another realm's. */
const same = (actual: any, expected: any, message?: string) => assert.equal(JSON.stringify(actual), JSON.stringify(expected), message);
/** Repair → Hot water setup on a hot water device whose Smart mode can be set; opens the section. */
async function hotwater(status: any = {}, results: any = {}, context: any = {}) {
    const f = fixture('repair', 'hotwater', 0, undefined, {context: {smart: true, ...context},
        results: {smart_status: {role: 'hotwater', mode: 'off', spa: true, spaOn: false, autopilot: true, tank: true, household: null,
            comfort: null, legionella: null, legionellaDays: 14, heatingAutopilot: false, ...status},
            hotwater_household: true, hotwater_comfort: true, hotwater_legionella: true, smart_choose: true,
            solar_scan: NO_SOLAR, solar_save: true, hotwater_learned: null, ...results}});
    f.click('Continue'); f.menu('Hot water setup'); await ticks();
    return f;
}
const pickMode = (f: any, value: string) => {
    const radio = f.win.document.querySelector(`input[name="smart-choice"][value="${value}"]`);
    radio.checked = true; radio.dispatchEvent(new f.win.Event('change'));
};
const body = (f: any) => f.win.document.body.textContent as string;
const heading = (f: any) => f.win.document.querySelector('#nibe-repair-setup .pair-hero-title, #nibe-pair-setup .pair-hero-title').textContent;
const steps = (f: any) => { const bar = f.win.document.querySelector('.setup-steps'); return bar.hidden ? null : bar.textContent; };
const sent = (f: any) => f.emitted.filter((e: any) => ['hotwater_household', 'hotwater_comfort', 'hotwater_legionella', 'solar_save', 'smart_choose'].includes(e.name));
const button = (f: any, text: string) => [...f.win.document.querySelectorAll('button')].find((b: any) => (b.textContent || b.getAttribute('aria-label')) === text && !b.closest('[hidden]')) as any;

test('hot water has no Simulated: Autopilot, Smart Price Adaption and Off, and a step indicator only for Autopilot', async () => {
    const f = await hotwater();
    assert.equal(heading(f), sm.row_smart);
    assert.ok(body(f).includes(sm.hw_smart_lead));
    assert.deepEqual([...f.win.document.querySelectorAll('input[name="smart-choice"]')].map((r: any) => r.value), ['autopilot', 'spa', 'off']);
    assert.equal(f.win.document.querySelector('.setup-segment-option'), null, 'no Live / Simulated pills');
    assert.ok(!body(f).includes(sm.mode_simulated));
    assert.equal(steps(f), null, 'Off is picked: no steps');
    assert.ok(button(f, sm.save));
    pickMode(f, 'autopilot');
    assert.equal(steps(f), sm.hw_step.replace('__n__', '1').replace('__total__', '5'));
    assert.ok(button(f, 'Continue'));
    pickMode(f, 'spa');
    assert.equal(steps(f), null);
    f.dom.window.close();
});

test('Autopilot, first time: tank, household, comfort and Review, and Turn on Autopilot saves it all', async () => {
    const f = await hotwater();
    pickMode(f, 'autopilot'); f.click('Continue');
    assert.equal(heading(f), sm.hw_tank_title);
    assert.ok(steps(f)!.includes('2'));
    f.click('Continue');
    assert.equal(heading(f), sm.hw_household);
    assert.ok(body(f).includes(sm.hw_household_learns));
    const people = f.win.document.querySelector(`select[aria-label="${sm.hw_people}"]`);
    people.value = '4'; people.dispatchEvent(new f.win.Event('change'));
    const morning = f.win.document.querySelector(`select[aria-label="${sm.hw_morning}"]`).closest('.hw-question');
    assert.equal(morning.hidden, false, 'Both: the morning shower is asked');
    f.click(sm.hw_work_evening);
    assert.equal(morning.hidden, true, 'Evenings: no morning shower to ask about');
    f.click(sm.hw_busy_day_2); f.click(sm.hw_busy_day_4);
    f.click(sm.hw_free_daytime);
    const chips = [...f.win.document.querySelectorAll('.hwp-chip')] as any[];
    assert.ok(chips.length === 12 && chips.every((c) => c.classList.contains('hy-nostyle')), 'Homey styles every button without it');
    f.click('Continue');
    assert.equal(heading(f), sm.hw_comfort_title);
    f.click(sm.range_comfortable);
    f.click('Continue'); await ticks();
    assert.equal(heading(f), sm.hw_review_title);
    assert.ok(body(f).includes(sm.hw_review_lead));
    assert.equal(steps(f), sm.hw_step.replace('__n__', '5').replace('__total__', '5'));
    const rows = [...f.win.document.querySelectorAll('.hw-row')].map((r: any) => r.firstChild.textContent);
    assert.deepEqual(rows, [sm.hw_row_tank + '275 L', sm.hw_row_comfort + sm.range_comfortable,
        sm.hw_household + sm.hw_row_people.replace('__n__', '4') + ' · ' + sm.hw_work_evening,
        sm.hw_legionella_title + sm.hw_row_legionella.replace('__days__', '14').replace('__c__', '65')], 'no Solar row without a meter');
    assert.equal(f.emitted.some((e: any) => e.name === 'hotwater_household'), false, 'nothing saved before Turn on Autopilot');
    f.click(sm.hw_turn_on); await ticks();
    assert.deepEqual(sent(f).map((e: any) => e.name), ['hotwater_household', 'hotwater_comfort', 'hotwater_legionella', 'smart_choose']);
    assert.equal(JSON.stringify(sent(f)[0].data), JSON.stringify({people: 4, morningHour: 7, freeDay: 'daytime', workShower: 'evening', busyEvenings: [2, 4]}));
    same(sent(f)[1].data, {value: 'comfortable'});
    same(sent(f)[2].data, {choice: 'recommended', c: 65});
    same(sent(f)[3].data, {value: 'autopilot', tank: {tankId: 'custom', litres: 275}}, 'the tank goes with it');
    f.dom.window.close();
});

test('the comfort control switches the line and the example day; a first run starts on Balanced', async () => {
    const f = await hotwater();
    pickMode(f, 'autopilot'); f.click('Continue'); f.click('Continue'); f.click('Continue');
    const on = () => (f.win.document.querySelector('.setup-segment-option.is-on') as any).textContent;
    const line = () => f.win.document.querySelector('.hw-panel-line').textContent;
    assert.equal(on(), sm.range_save_some);
    assert.equal(line(), sm.hw_comfort_line_save_some);
    assert.ok(body(f).includes(sm.hw_comfort_label) && body(f).includes(sm.hw_comfort_example));
    f.click(sm.range_comfortable);
    assert.equal(line(), sm.hw_comfort_line_comfortable);
    assert.equal(f.win.document.querySelectorAll('.hw-chart-band').length, 3, 'an extra evening heating');
    assert.ok(f.win.document.querySelector('.hw-chart-min'), '40 L line');
    f.click(sm.range_save_most);
    assert.equal(line(), sm.hw_comfort_line_save_most);
    assert.equal(f.win.document.querySelector('.hw-chart-min'), null, 'no minimum under Prioritize savings');
    assert.equal(f.win.document.querySelectorAll('.hw-chart').length, 1);
    f.dom.window.close();
});

test('Continue stays off until a tank is picked on the Autopilot path; Off offers "Don\'t estimate"', async () => {
    const f = await hotwater({}, {}, {selection: {groups: {heating: true}}});
    pickMode(f, 'autopilot'); f.click('Continue');
    const select = f.win.document.querySelector('#repair-tank');
    const none = select.querySelector('option[value="none"]');
    assert.equal(select.value, 'none');
    assert.equal(none.textContent, sm.hw_tank_pick); assert.equal(none.disabled, true);
    const go = button(f, sm.hw_tank_missing);
    assert.ok(go && go.disabled, 'disabled, saying why');
    select.value = 'vpb'; select.dispatchEvent(new f.win.Event('change', {bubbles: true}));
    assert.equal(go.textContent, 'Continue'); assert.equal(go.disabled, false);
    // Off: the tank is optional, from the summary's Tank row.
    f.click('Back'); f.click('Back'); await ticks();
    f.menu('Hot water setup'); await ticks();
    pickMode(f, 'off'); f.click(sm.save); await ticks();
    f.win.document.querySelectorAll('.hw-row button')[1].click();
    assert.equal(none.textContent, english.pair.tank.auto); assert.equal(none.disabled, false);
    assert.equal(steps(f), null);
    f.dom.window.close();
});

test('Off and Smart Price Adaption go straight to the summary; the SPA note shows only while heating runs Autopilot', async () => {
    let f = await hotwater({mode: 'spa', heatingAutopilot: true});
    f.click(sm.save); await ticks();
    assert.equal(heading(f), sm.hw_title);
    assert.ok(body(f).includes(sm.hw_summary_spa) && body(f).includes(sm.hw_spa_note));
    assert.deepEqual([...f.win.document.querySelectorAll('.hw-row strong')].map((n: any) => n.textContent), [sm.row_smart, sm.hw_row_tank]);
    assert.equal(sent(f).length, 0, 'unchanged: nothing saved');
    f.dom.window.close();
    f = await hotwater({mode: 'spa', heatingAutopilot: false});
    pickMode(f, 'off'); f.click(sm.save); await ticks();
    assert.deepEqual(sent(f).map((e: any) => [e.name, e.data.value]), [['smart_choose', 'off']]);
    assert.ok(!body(f).includes(sm.hw_spa_note));
    let closed = false;
    f.win.Homey.done = () => { closed = true; };
    f.click(sm.done);
    assert.ok(closed, 'no second save when only the planner changed');
    f.dom.window.close();
});

test('Repair with Autopilot on opens on the summary; a change there saves at once, and Off says what came back', async () => {
    const learned = {work: {days: 18, morningHour: 6, workShower: 'both', morningL: 71, eveningL: 138}};
    const f = await hotwater({mode: 'autopilot', comfort: 'save_most', household: {people: 2, morningHour: 7, freeDay: 'evening'},
        legionella: {choice: 'custom', c: 60}}, {solar_scan: {...P1, live: true, forecast: true}, hotwater_learned: learned});
    await ticks();
    assert.equal(heading(f), sm.hw_title);
    assert.ok(body(f).includes(sm.is_on));
    assert.ok(!body(f).includes(sm.hw_review_lead));
    const rows = () => [...f.win.document.querySelectorAll('.hw-row')].map((r: any) => r.firstChild.textContent);
    assert.deepEqual(rows(), [sm.row_smart + sm.choose_on, sm.hw_row_tank + '275 L', sm.hw_row_comfort + sm.range_save_most,
        sm.hw_household + sm.hw_row_people.replace('__n__', '2') + ' · ' + sm.hw_row_morning.replace('__time__', '07:00') + ' · ' + sm.hw_row_learned.replace('__time__', '06:00'),
        sm.hw_legionella_title + sm.hw_row_legionella_own.replace('__days__', '14').replace('__c__', '60'),
        sm.hw_row_solar + sm.shared + sm.hw_row_solar_on + ' · ' + sm.hw_row_sun_on]);
    // Comfort from its row saves now and returns to the summary.
    (f.win.document.querySelectorAll('.hw-row button')[2] as any).click();
    assert.equal(steps(f), null, 'no steps from a row');
    f.click(sm.range_save_some); f.click(sm.save_now.replace('__name__', sm.hw_row_comfort)); await ticks();
    assert.deepEqual(sent(f).map((e: any) => [e.name, e.data.value]), [['hotwater_comfort', 'save_some']]);
    assert.equal(heading(f), sm.hw_title);
    assert.ok(f.win.document.querySelector('[role=status]').textContent.includes(sm.range_save_some));
    // Smart mode → Off requires a separate confirmation.
    (f.win.document.querySelectorAll('.hw-row button')[0] as any).click();
    pickMode(f, 'off'); f.click(english.pair.setup.review_changes);
    assert.equal(sent(f).length, 1, 'no switch before confirmation');
    f.click(sm.save); await ticks();
    same(sent(f).at(-1).data, {value: 'off'});
    assert.ok(body(f).includes(sm.hw_note_back));
    f.dom.window.close();
});

test('Review: solar where a meter is found, on for solar excess and off for tomorrow\'s sun; Change keeps answers until Turn on', async () => {
    const f = await hotwater({}, {solar_scan: {...P1, meters: [...P1.meters, {id: 'b', name: 'Home', w: 300}]}});
    pickMode(f, 'autopilot'); f.click('Continue'); f.click('Continue'); f.click('Continue'); f.click('Continue'); await ticks();
    const solarRow = sm.hw_row_solar + sm.shared + sm.hw_row_solar_on + ' · ' + sm.hw_row_sun_off;
    assert.ok([...f.win.document.querySelectorAll('.hw-row')].some((r: any) => r.firstChild.textContent === solarRow));
    // Solar is the home's: its own group, marked shared.
    assert.ok([...f.win.document.querySelectorAll('.setup-group-title')].some((h: any) => h.textContent === sm.group_home));
    // Solar: several meters, a pick; Done returns to Review without saving.
    (f.win.document.querySelectorAll('.hw-row button')[4] as any).click();
    const meter = f.win.document.querySelector(`select[aria-label="${sm.solar_meter}"]`);
    meter.value = 'b'; meter.dispatchEvent(new f.win.Event('change'));
    assert.ok(body(f).includes(sm.solar_live) && body(f).includes(sm.solar_live_hint));
    // What is shared, and by which devices: the picture names the one being set up.
    assert.ok(body(f).includes(sm.solar_intro));
    assert.ok(f.win.document.querySelector('.solar-picture')?.textContent.includes(sm.solar_hotwater));
    f.click(sm.done); await ticks();
    // Legionella: their own temperature.
    (f.win.document.querySelectorAll('.hw-row button')[3] as any).click();
    assert.ok(body(f).includes(sm.hw_legionella_intro.replace('__days__', '14')));
    const own = f.win.document.querySelector('input[name="hw-legionella"][value="custom"]');
    own.checked = true; own.dispatchEvent(new f.win.Event('change'));
    const c = f.win.document.querySelector(`select[aria-label="${sm.hw_legionella_custom}"]`);
    c.value = '68'; c.dispatchEvent(new f.win.Event('change'));
    f.click(sm.done); await ticks();
    assert.equal(heading(f), sm.hw_review_title);
    assert.ok(body(f).includes(sm.hw_review_lead));
    assert.equal(sent(f).length, 0, 'nothing saved before Turn on Autopilot');
    f.click(sm.hw_turn_on); await ticks();
    assert.deepEqual(sent(f).map((e: any) => e.name), ['hotwater_household', 'hotwater_comfort', 'hotwater_legionella', 'solar_save', 'smart_choose']);
    same(sent(f)[2].data, {choice: 'custom', c: 68});
    same(sent(f)[3].data, {live: true, forecast: false, meter: 'b'}, 'never answered: the default, saved');
    f.dom.window.close();
});

test('Review: a custom tank size left out of range keeps Turn on Autopilot off', async () => {
    const f = await hotwater();
    pickMode(f, 'autopilot'); f.click('Continue'); f.click('Continue'); f.click('Continue'); f.click('Continue'); await ticks();
    assert.equal(button(f, sm.hw_turn_on).disabled, false);
    (f.win.document.querySelectorAll('.hw-row button')[0] as any).click();
    const litres = f.win.document.querySelector('#repair-litres');
    litres.value = '5'; litres.dispatchEvent(new f.win.Event('input', {bubbles: true}));
    f.click('Back'); await ticks();
    assert.equal(heading(f), sm.hw_review_title);
    assert.ok(body(f).includes(sm.hw_review_lead));
    assert.equal(button(f, sm.hw_turn_on).disabled, true);
    f.dom.window.close();
});

test('a solar answer already given is kept, not saved again', async () => {
    const f = await hotwater({}, {solar_scan: {...P1, live: false, forecast: false}});
    pickMode(f, 'autopilot'); f.click('Continue'); f.click('Continue'); f.click('Continue'); f.click('Continue'); await ticks();
    assert.ok(body(f).includes(sm.hw_row_solar_off + ' · ' + sm.hw_row_sun_off));
    f.click(sm.hw_turn_on); await ticks();
    assert.equal(sent(f).some((e: any) => e.name === 'solar_save'), false);
    f.dom.window.close();
});

test('pairing: hot water on Autopilot is kept for the new device, with its answers', async () => {
    const f = fixture('pair', 'hotwater', 0, undefined, {context: {pairSmart: true},
        results: {smart_status: {role: 'hotwater', mode: 'off', spa: false, spaOn: false, autopilot: true, tank: true, household: null,
            comfort: null, legionella: null, legionellaDays: 14}, solar_scan: P1}});
    f.click('Continue'); f.menu('Hot water setup'); await ticks();
    pickMode(f, 'autopilot'); f.click('Continue');
    const tank = f.win.document.querySelector('#pair1-tank');
    tank.value = 'vpb'; tank.dispatchEvent(new f.win.Event('change', {bubbles: true}));
    f.click('Continue'); f.click('Continue'); f.click('Continue'); await ticks();
    assert.ok(body(f).includes('VPB 200 · 180 L'));
    f.click(sm.when_added); await ticks();
    assert.equal(heading(f), sm.hw_title, 'on to the summary');
    assert.equal(f.emitted.some((e: any) => ['hotwater_household', 'smart_choose', 'hotwater_comfort'].includes(e.name)), false, 'pairing keeps them for the device');
    f.click(sm.done); f.menu('Heating setup'); f.click('Save setup'); f.click('Review setup');
    assert.equal(f.emitted.some(e => e.name === 'solar_save'), false, 'no shared changes before Add');
    await tick(); f.click('Add selected devices'); await ticks();
    assert.equal(f.emitted.filter(e => e.name === 'solar_save').length, 1);
    const device = f.created.find((d: any) => d.data.id === 'hotwater');
    assert.equal(device.store.pairedSmartMode.mode, 'autopilot');
    assert.equal(device.store.autopilotHotwaterComfort, 'save_some');
    same(device.store.autopilotLegionella, {choice: 'recommended', c: 65});
    assert.equal(device.store.autopilotHotwaterHousehold.people, 2);
    assert.equal(device.store.selection.hotwater.tankId, 'vpb');
    assert.equal('autopilotReserve' in device.store, false);
    f.dom.window.close();
});

test('Autopilot with Homey sensors sent as BT50: the same sensors, only read, and no BT50 steps', async () => {
    const s = english.pair.setup;
    const f = fixture('repair', 'heating', 0, undefined, {
        context: {smart: true, indoorSensors: {sensors: [{deviceId: 'sensor1', capabilityId: 'measure_temperature'}], state: 'active'}},
        results: {smart_status: {role: 'heating', mode: 'autopilot', spa: true, spaOn: false, autopilot: true, verified: true, roomControl: 0,
            indoor: 21.3, prices: true, status: null, outdoorSensor: null, outdoorName: null}, read_indoor: {value: 21}}});
    f.click('Continue'); f.menu('Heating setup'); await tick();
    const change = [...f.win.document.querySelectorAll('button')].filter((b: any) => b.textContent === s.smart.change);
    change[1].click(); await tick();
    const text = f.win.document.body.textContent;
    assert.ok(text.includes(s.smart.indoor_bt50_note), 'says the sensors are only read from now on');
    assert.ok(!text.includes(s.return_nibe), 'no "Return to your NIBE sensor" page');
    f.click('Continue'); await tick();
    const pump = f.win.document.body.textContent;
    assert.ok(!pump.includes(s.enable_title) && !pump.includes(s.control_title), 'no BT50 steps on the Autopilot path');
    f.click(s.save_section); await tick(); await tick();
    assert.equal(f.emitted.find((e) => e.name === 'read_indoor')?.data?.sensors?.[0]?.deviceId, 'sensor1');
    assert.equal(f.emitted.some((e) => e.name === 'activate_indoor'), false);
    f.dom.window.close();
});

test('the Heating curve step\'s strings exist in all six languages, with the same keys in each', () => {
    const js = readFileSync('assets/pair/setup.js', 'utf8');
    const step = js.slice(js.indexOf('function curveStep('), js.indexOf('function pumpStep('));
    const used = new Set([...step.matchAll(/'((?:curve|saved_curve|hw_and|decimal)[a-z_]*)'/g)].map((m) => m[1]));
    for (const key of ['curve_checking', 'curve_wait_note', 'curve_fact_step_at', 'curve_aria', 'hw_and']) assert.ok(used.has(key), key);
    const smart = (lang: string) => JSON.parse(readFileSync(`locales/${lang}.json`, 'utf8')).pair.setup.smart;
    const curveKeys = (o: any) => Object.keys(o).filter((k) => k.startsWith('curve_')).sort();
    for (const lang of ['en', 'sv', 'nl', 'de', 'no', 'da']) {
        const strings = smart(lang);
        assert.deepEqual([...used].filter((k) => typeof strings[k] !== 'string' || !strings[k]), [], `${lang} is missing curve step strings`);
        assert.deepEqual(curveKeys(strings), curveKeys(smart('en')), `${lang} curve keys`);
    }
    // Keys the step no longer uses are gone.
    for (const dead of ['curve_fact_now', 'curve_fact_holds']) assert.equal(smart('en')[dead], undefined, dead);
});

test('Heating Repair saves only the range and previews a curve adjustment before applying it', async () => {
    const f = fixture('repair', 'heating', 0, undefined, {
        context: {smart: true},
        results: {smart_status: {role: 'heating', mode: 'autopilot', spa: true, autopilot: true, verified: true, roomControl: 0,
            indoor: 21.3, prices: true, range: 'save_some', target: 21, ranges: {comfortable: {band: 0.5}, save_some: {band: 1.5}}},
        heating_curve_status: {wait: {days: 4, needed: 7}}, heating_curve_preview: {from: 3, to: 7}}});
    f.click('Continue'); await ticks(); f.menu('Heating setup'); await tick();
    const changes = () => [...f.win.document.querySelectorAll('button')].filter((b: any) => b.textContent === sm.change) as any[];
    changes()[2].click();
    f.click(sm.range_comfortable);
    assert.ok(body(f).includes('20.5–21.5 °C'));
    f.click(sm.save_now.replace('__name__', sm.row_range)); await ticks();
    assert.equal(f.emitted.filter(e => e.name === 'heating_range').length, 1);
    assert.ok(f.win.document.querySelector('[role=status]').textContent.includes('20.5–21.5 °C'));
    changes()[3].click(); await ticks();
    const details = f.win.document.querySelector('details.cv-details');
    assert.equal(details.open, false);
    assert.ok(details.textContent.includes(sm.curve_fact_history));
    assert.equal(button(f, sm.save_now.replace('__name__', sm.row_curve)).disabled, false);
    f.win.document.querySelector('input[name=ap-curve][value=auto]').click();
    f.click(sm.save_now.replace('__name__', sm.row_curve)); await ticks();
    assert.ok(body(f).includes(sm.saved_curve.replace('__from__', '+3').replace('__to__', '+7')));
    assert.equal(f.emitted.some(e => e.name === 'heating_curve'), false);
    f.click(sm.save); await ticks();
    assert.equal(f.emitted.filter(e => e.name === 'heating_curve').length, 1);
    assert.equal(f.emitted.some(e => e.name === 'selection_done'), false);
    f.dom.window.close();
});

test('With Autopilot on the summary has two groups: Heating, then Autopilot', async () => {
    const s = english.pair.setup;
    const f = fixture('repair', 'heating', 0, undefined, {
        context: {smart: true},
        results: {smart_status: {role: 'heating', mode: 'autopilot', spa: false, spaOn: false, autopilot: true, verified: true, roomControl: 0,
            indoor: 21.3, prices: true, status: null, outdoorSensor: null, outdoorName: null, range: 'comfortable'},
        heating_curve_status: null}});
    f.click('Continue'); await tick(); await tick(); f.menu('Heating setup'); await tick();
    const titles = [...f.win.document.querySelectorAll('.setup-group-title')].map((n: any) => n.textContent);
    assert.deepEqual(titles, [s.smart.group_heating, s.smart.group_autopilot]);
    const lists = [...f.win.document.querySelectorAll('.setup-shell .setup-checklist')].map((l: any) => [...l.querySelectorAll('strong')].map((n: any) => n.textContent));
    assert.deepEqual(lists, [[s.smart.row_smart, s.smart.row_indoor], [s.smart.row_range, s.smart.row_curve, s.smart.row_outdoor]]);
    for (const lang of ['en', 'sv', 'nl', 'de', 'no', 'da']) {
        const smart = JSON.parse(readFileSync(`locales/${lang}.json`, 'utf8')).pair.setup.smart;
        assert.ok(smart.group_heating && smart.group_autopilot, lang);
    }
    f.dom.window.close();
});

test('Heating setup shares Solar with hot water: a Home settings group, marked shared, saved at once', async () => {
    const s = english.pair.setup;
    const f = fixture('repair', 'heating', 0, undefined, {
        context: {smart: true},
        results: {smart_status: {role: 'heating', mode: 'autopilot', spa: false, spaOn: false, autopilot: true, verified: true, roomControl: 0,
            indoor: 21.3, prices: true, status: null, outdoorSensor: null, outdoorName: null, range: 'comfortable'},
        heating_curve_status: null, solar_scan: {...P1, live: true, forecast: false, functions: ['hotwater', 'heating']}}});
    f.click('Continue'); await tick(); await tick(); f.menu('Heating setup'); await tick(); await tick();
    const titles = [...f.win.document.querySelectorAll('.setup-group-title')].map((n: any) => n.textContent);
    assert.deepEqual(titles, [s.smart.group_heating, s.smart.group_autopilot, s.smart.group_home]);
    const solar = [...f.win.document.querySelectorAll('.setup-check')].find((r: any) => r.querySelector('strong').firstChild.textContent === s.smart.hw_row_solar) as any;
    assert.equal(solar.querySelector('.setup-shared').textContent, s.smart.shared);
    // Its screen: what is shared, and the two devices in the picture.
    solar.querySelector('button').click(); await tick();
    const picture = f.win.document.querySelector('.solar-picture').textContent;
    assert.ok(picture.includes(s.smart.solar_hotwater) && picture.includes(s.smart.group_heating));
    // Solar saves at once.
    f.click(sm.save_now.replace('__name__', sm.hw_row_solar)); await tick(); await tick();
    assert.ok(f.emitted.some((e: any) => e.name === 'solar_save' && e.data.live === true && e.data.forecast === false));
    f.dom.window.close();
});

test('With Autopilot off the summary has only the Heating group', async () => {
    const s = english.pair.setup;
    const f = fixture('repair', 'heating', 0, undefined, {
        // Homey sensors in use, so Repair opens on the summary with Autopilot off.
        context: {smart: true, indoorSensors: {sensors: [{deviceId: 'sensor1', capabilityId: 'measure_temperature'}], state: 'active'}},
        results: {smart_status: {role: 'heating', mode: 'off', spa: false, spaOn: false, autopilot: true, verified: true, roomControl: 0,
            indoor: 21.3, prices: true, status: null, outdoorSensor: null, outdoorName: null, }}});
    f.click('Continue'); await tick(); await tick(); f.menu('Heating setup'); await tick();
    const groups = [...f.win.document.querySelectorAll('.setup-group-title')].map((n: any) => n.textContent);
    assert.deepEqual(groups, [s.smart.group_heating]);
    assert.ok(!f.win.document.querySelector('.setup-shell').textContent.includes(s.smart.row_range), 'no Autopilot rows');
    f.dom.window.close();
});

test('skipping detection pairs each device with everything its role carries', () => {
    const driver = new DriverClass();
    Object.assign(driver, {profile: sProfile, getDevices: () => [], log: () => {}, error: () => {},
        homey: {__: (key: string) => key, i18n: {getLanguage: () => 'en'}}});
    const offered = driver.pairingCandidates('10.0.0.5', null, {});
    assert.equal(offered.length, 6);
    const f = fixture('pair', 'hotwater', 0, undefined, {pairing: offered});
    offered.forEach((candidate: any, index: number) => {
        const box = f.win.document.querySelector(`input[data-index="${index}"]`);
        if (!box.checked) box.click();
        const built = JSON.parse(f.win.eval(`JSON.stringify(buildDevice(candidates[${index}], ${index}))`));
        const selection = built.store.selection;
        // Nothing may be stored as switched off except what is off by default anyway.
        const off = Object.keys(selection.overrides).filter((name) => selection.overrides[name] === false);
        assert.deepEqual(off.filter((name) => !sProfile.registerByName[name]?.optIn), [], candidate.role);
        // The device ends up carrying what a device with no stored selection carries.
        const plan = capabilitySyncPlan(sProfile, candidate.role, selection, built.capabilities);
        const everything = capabilitySyncPlan(sProfile, candidate.role, null, []).wanted;
        assert.deepEqual([...plan.wanted].sort(), [...everything].sort(), candidate.role);
        assert.ok(built.capabilities.length >= plan.registers.length, candidate.role);
    });
    f.dom.window.close();
});

// Detection found an ERS: all four air temperatures and both fans answer. The pairing view rebuilds
// the selection from its checkboxes, and an opt-in register is off without an explicit "on", so the
// rebuilt selection has to carry the ones detection read or the device's first init removes them.
test('pairing keeps the opt-in sensors detection read, and the ERS efficiency rides them', () => {
    const driver = new DriverClass();
    Object.assign(driver, {profile: sProfile, getDevices: () => [], log: () => {}, error: () => {},
        homey: {__: (key: string) => key, i18n: {getLanguage: () => 'en'}}});
    const ers = ['measure_temperature.i42_ers_supply_air', 'measure_temperature.i107_ers_outdoor_air',
        'measure_percentage_NIBE.i2251_ers_extract_fan', 'measure_percentage_NIBE.i2252_ers_supply_fan'];
    const samples: Record<string, any> = {};
    for (const register of sProfile.registers)
        samples[register.name] = {read: !register.optIn || ers.includes(register.name), moved: false, value: 20};
    const recommendations = {ventilation: {recommended: true, evidence: 'plausible'}};
    const offered = driver.pairingCandidates('10.0.0.5', {recommendations, samples, addresses: {}, choices: {}}, {});
    const index = offered.findIndex((candidate: any) => candidate.role === 'main');
    const f = fixture('pair', 'hotwater', 0, undefined, {pairing: offered});
    const box = f.win.document.querySelector(`input[data-index="${index}"]`);
    if (!box.checked) box.click();
    const built = JSON.parse(f.win.eval(`JSON.stringify(buildDevice(candidates[${index}], ${index}))`));
    const plan = capabilitySyncPlan(sProfile, 'main', built.store.selection, built.capabilities);
    for (const name of [...ers, 'measure_percentage_NIBE.heat_recovery']) {
        assert.ok(built.capabilities.includes(name), `${name} is on the created device`);
        assert.ok(plan.wanted.includes(name), `${name} survives the first init`);
    }
    assert.deepEqual(plan.toRemove, []);
    // The efficiency figure sits with the ventilation sensors, not appended after everything else.
    assert.ok(built.capabilities.indexOf('measure_percentage_NIBE.heat_recovery')
        < built.capabilities.length - 1);
    f.dom.window.close();
});

test('Repair ticks an opt-in row detection now reads, whatever "off" pairing stored for it', () => {
    const rows = [{name: 'fan', title: 'Fan', optIn: true}, {name: 'supply', title: 'Supply air', optIn: true},
        {name: 'slot', title: 'Empty slot', optIn: true}, {name: 'plain', title: 'Plain', optIn: false}];
    const f = fixture('repair', 'main', 0, undefined, {answers: {
        get_context: {mode: 'repair', role: 'main', tanks: null,
            groups: [{id: 'ventilation', name: 'Ventilation', registers: rows}],
            // Pairing stored "off" for the fan and the empty slot (neither read then); the owner
            // ticked supply air and unticked the plain register themselves.
            selection: {groups: {ventilation: true}, overrides: {fan: false, supply: true, slot: false, plain: false}}},
        get_detection: {unsupported: [], choices: {},
            samples: {fan: {read: true}, supply: {read: false}, slot: {read: false}, plain: {read: true}}}}});
    const ticked = (name: string) => (f.win.document.querySelector(`input[data-register="${name}"]`) as any).checked;
    assert.equal(ticked('fan'), true, 'read now, so the stale "off" from pairing does not hold it back');
    assert.equal(ticked('supply'), true, 'a stored "on" is kept even when this pass missed it');
    assert.equal(ticked('slot'), false, 'still not read');
    assert.equal(ticked('plain'), false, 'an ordinary register keeps the owner\'s "off"');
    f.dom.window.close();
});

test('pairing stores no "off" for the ERS efficiency figure, which has no switch of its own', () => {
    const driver = new DriverClass();
    Object.assign(driver, {profile: sProfile, getDevices: () => [], log: () => {}, error: () => {},
        homey: {__: (key: string) => key, i18n: {getLanguage: () => 'en'}}});
    const samples: Record<string, any> = {};
    for (const register of sProfile.registers)
        samples[register.name] = {read: !register.optIn, moved: false, value: 20};
    const recommendations = {ventilation: {recommended: true, evidence: 'plausible'}};
    const detection = {recommendations, samples, addresses: {}, choices: {}};
    const main = driver.pairingCandidates('10.0.0.5', detection, {}).find((candidate: any) => candidate.role === 'main');
    assert.ok(!('measure_percentage_NIBE.heat_recovery' in main.device.store.selection.overrides));
    assert.ok(!driver.unsupportedCapabilities('main', detection).includes('measure_percentage_NIBE.heat_recovery'));
});



test('a pending or failed device preview cannot be saved and a fresh retry can', async () => {
    const f = fixture('repair', 'heating', 0, undefined, {context: {smart: true}});
    const original = f.win.Homey.emit;
    let reply: any;
    f.win.Homey.emit = (name: string, data: any, cb: any) => {
        if (name === 'preview_changes') reply = cb;
        else original(name, data, cb);
    };
    f.click('Continue'); f.menu('Hot water setup'); f.click('Save setup'); f.click('Review changes');
    assert.equal(button(f, 'Save changes').disabled, true);
    reply({message: 'Lost connection'}); await tick();
    assert.equal(button(f, 'Save changes').disabled, true);
    assert.ok(body(f).includes('Lost connection'));
    f.click(sm.retry_check); reply(null, []); await tick();
    assert.equal(button(f, 'Save changes').disabled, false);
    assert.equal(f.emitted.some(e => e.name === 'selection_done'), false);
    f.dom.window.close();
});

async function heatingStart(roomControl: number | null) {
    const status = {role: 'heating', mode: 'off', spa: true, spaOn: false, autopilot: true, verified: false, roomControl,
        indoor: 21.3, target: 21, range: 'comfortable', prices: true, ranges: {comfortable: {band: .5}, save_some: {band: 1.5}}};
    const f = fixture('repair', 'heating', 0, undefined, {
        context: {smart: true}, results: {smart_status: status, heating_curve_status: null, solar_scan: NO_SOLAR}});
    f.click('Continue'); f.menu('Heating setup'); await ticks();
    assert.equal(steps(f), 'Step 1 of 4');
    assert.deepEqual([...f.win.document.querySelectorAll('input[name=smart-choice]')].map((r: any) => r.value), ['autopilot', 'spa', 'off']);
    assert.equal(body(f).includes(sm.mode_simulated), false);
    f.click(sm.range_example); f.click(sm.range_save_some);
    assert.equal(f.win.document.querySelector('.ap-range-value').textContent, '19.5–22.5 °C');
    f.click('Back'); await ticks();
    assert.equal(f.win.document.querySelector('[name=smart-choice]:checked').value, 'off');
    pickMode(f, 'autopilot'); f.click(sm.choose_comfort);
    assert.equal(steps(f), 'Step 2 of 4');
    assert.equal(f.win.document.querySelector('[data-range=comfortable]').getAttribute('aria-pressed'), 'true');
    f.click(sm.range_save_some); f.click('Use 19.5–22.5 °C'); await ticks();
    assert.equal(steps(f), 'Step 3 of 4');
    assert.equal(f.win.document.querySelector('input[name=ap-curve]:checked').value, 'self');
    f.click('Continue'); assert.equal(steps(f), 'Step 4 of 4');
    f.click('Back'); await ticks(); assert.equal(steps(f), 'Step 3 of 4');
    f.click('Continue');
    assert.equal(f.emitted.some(e => !['get_context', 'get_detection', 'smart_status', 'heating_curve_status'].includes(e.name)), false);
    return {f, status};
}

test('Heating requires a known room-control result, even after ticking BT1, and checks again before writing', async () => {
    for (const room of [1, null]) {
        const {f, status} = await heatingStart(room);
        const confirm = () => f.win.document.querySelector('.setup-shell input[type=checkbox]').click();
        confirm();
        assert.equal(button(f, sm.start_live).disabled, true);
        status.roomControl = 0;
        f.click(sm.retry_check); await ticks();
        assert.equal(button(f, sm.start_live).disabled, true);
        confirm(); status.roomControl = 1;
        f.click(sm.start_live); await ticks();
        assert.equal(button(f, sm.start_live).disabled, true);
        assert.equal(f.emitted.some(e => ['activate_autopilot','heating_curve','heating_range'].includes(e.name)), false);
        f.dom.window.close();
    }
});

test('Interrupted activation reads back the result before retry and preserves confirmed preferences', async () => {
    const {f, status} = await heatingStart(0);
    const original = f.win.Homey.emit;
    let tries = 0;
    f.win.Homey.emit = (name: string, data: any, cb: any) => {
        if (name === 'heating_range') status.range = data.value;
        if (name === 'heating_curve') Object.assign(status, {curve: {choice: data.value}});
        if (name === 'activate_autopilot') {
            if (++tries === 1) return cb({message: 'Lost connection'});
            status.mode = 'autopilot'; status.verified = true;
            return cb(null, {fed: 3.2});
        }
        original(name, data, cb);
    };
    const activate = async () => {
        f.win.document.querySelector('.setup-shell input[type=checkbox]').click();
        f.click(sm.start_live); await ticks();
    };
    await activate();
    assert.ok(body(f).includes(sm.unknown));
    assert.ok(body(f).includes('Lost connection'));
    f.click(sm.retry_check); await ticks();
    assert.equal(tries, 1);
    assert.ok(body(f).includes('19.5–22.5 °C'));
    f.click(english.pair.setup.setup_pump); await activate();
    assert.equal(tries, 2);
    assert.equal(f.emitted.filter(e => e.name === 'heating_range').length, 1);
    assert.equal(f.emitted.filter(e => e.name === 'heating_curve').length, 1);
    assert.ok(body(f).includes('3.2 °C') && body(f).includes('21.3 °C'));
    f.dom.window.close();
});

test('Returning to Hot water opens the active plan and keeps unrelated feature edits in review', async () => {
    const f = fixture('repair', 'hotwater', 0, undefined, {context: {smart: true},
        results: {smart_status: {role: 'hotwater', mode: 'autopilot', tank: true, comfort: 'save_some'}, solar_scan: NO_SOLAR}});
    f.win.document.querySelector('input[data-group]').click();
    f.click('Continue'); await ticks();
    assert.equal(heading(f), sm.hw_title);
    f.win.document.querySelectorAll('.hw-row button')[2].click();
    f.click(sm.range_comfortable); f.click(sm.save_now.replace('__name__', sm.hw_row_comfort)); await ticks();
    assert.equal(sent(f).length, 1);
    f.click(english.pair.setup.review_changes); await tick();
    assert.ok(f.emitted.some(e => e.name === 'preview_changes'));
    assert.equal(f.emitted.some(e => e.name === 'selection_done'), false);
    f.dom.window.close();
});


test('Heating pairing checks BT1 but waits for Add to store the selected planner, range and curve', async () => {
    const f = fixture('pair', 'heating', 0, undefined, {context: {heatingSmart: true}, results: {
        smart_status: {role: 'heating', mode: 'off', verified: false, roomControl: 0, target: 21, indoor: 21.3,
            ranges: {comfortable: {band: .5}, save_some: {band: 1.5}}},
        activate_autopilot: {fed: 2.4}, solar_scan: NO_SOLAR}});
    f.click('Continue'); f.menu('Heating setup'); await ticks();
    pickMode(f, 'autopilot'); f.click(sm.choose_comfort);
    f.click(sm.range_save_some); f.click('Use 19.5–22.5 °C'); await ticks();
    f.click('Continue');
    assert.ok(body(f).includes(sm.pair_check));
    assert.equal(button(f, sm.check_pump).disabled, true);
    f.win.document.querySelector('.setup-shell input[type=checkbox]').click();
    f.click(sm.check_pump); await ticks();
    assert.ok(body(f).includes(sm.when_added));
    assert.ok(body(f).includes('2.4 °C'));
    assert.equal(f.created.length, 0);
    assert.equal(f.emitted.some(e => ['heating_range', 'heating_curve', 'smart_choose'].includes(e.name)), false);
    f.click('Continue'); f.click('Continue'); f.menu('Hot water setup'); f.click('Save setup');
    f.click('Review setup'); await ticks(); f.click('Add selected devices'); await ticks();
    same(f.created[0].store.pairedSmartMode, {mode: 'autopilot', verified: true, range: 'save_some', curve: 'self'});
    f.dom.window.close();
});

test('Switching back to NIBE requires confirmation and leaves the other planner alone', async () => {
    const status = {role: 'heating', mode: 'autopilot', spa: true, verified: true, roomControl: 0, range: 'comfortable'};
    const f = fixture('repair', 'heating', 0, undefined, {context: {smart: true, tanks: null},
        results: {smart_status: status, solar_scan: NO_SOLAR}});
    f.click('Continue'); await ticks();
    assert.equal(heading(f), sm.is_on);
    f.win.document.querySelector('.ap-settings button').click(); await ticks();
    pickMode(f, 'spa'); f.click('Continue');
    assert.equal(heading(f), sm.hand_back);
    assert.equal(button(f, sm.stop_live).disabled, true);
    assert.equal(sent(f).length, 0);
    const original = f.win.Homey.emit;
    f.win.Homey.emit = (name: string, data: any, cb: any) => {
        if (name === 'smart_choose') { status.mode = data.value; status.verified = false; }
        original(name, data, cb);
    };
    f.win.document.querySelector('.setup-shell input[type=checkbox]').click();
    f.click(sm.stop_live); await ticks();
    assert.deepEqual(sent(f).map((e: any) => [e.name, e.data.value]), [['smart_choose', 'spa']]);
    assert.ok(body(f).includes(sm.badge_spa));
    f.dom.window.close();
});

test('a stored legacy test choice is never silently activated or offered again', async () => {
    const f = fixture('repair', 'heating', 0, undefined, {context: {smart: true},
        results: {smart_status: {role: 'heating', mode: 'test', spa: true, verified: false, roomControl: 0}}});
    f.click('Continue'); f.menu('Heating setup'); await ticks();
    f.win.document.querySelector('.ap-settings button').click(); await ticks();
    assert.equal(f.win.document.querySelector('input[name=smart-choice]:checked'), null);
    assert.equal(f.win.document.querySelector('input[name=smart-choice][value=test]'), null);
    assert.equal(f.win.document.querySelector('[data-planner]').disabled, true);
    pickMode(f, 'autopilot'); f.click(sm.choose_comfort);
    assert.equal(steps(f), 'Step 2 of 4');
    assert.equal(sent(f).length, 0);
    f.dom.window.close();
});
