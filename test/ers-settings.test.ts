import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {sProfile} from '../drivers/nibe_s/profile';
import {roleRegisters} from '../lib/roles';
import {Dir, Selection, encodeRegisterValue, isAdjustable, isRegisterEnabled} from '../lib/registers';
import {buildDetectionResult} from '../lib/detection';

const START = 'target_temperature.h228_night_cooling_start';
const CUTOUT = 'target_temperature.h4085_bypass_cutout';
const DURING = 'boolean_NIBE.h4089_bypass_during_heating';
const HUMIDITY = 'target_percentage_NIBE.h997_humidity_setpoint';
const LANGUAGES = ['en', 'sv', 'de', 'nl', 'no', 'da'];
const compose = sProfile.compose as any;

const probes = (name: string, probe: {reads: number; moved: boolean; last?: number}) => ({
    ...Object.fromEntries(sProfile.registers.map((r) => [r.name, {reads: 0, moved: false}])),
    [name]: probe
});
const sampled = (name: string, last: number) => buildDetectionResult(sProfile,
    probes(name, {reads: 5, moved: false, last})).samples[name].read;

test('the ERS settings are writable, opt-in and on Main', () => {
    const carried = new Set(roleRegisters(sProfile, 'main').map((r) => r.name));
    const groups = {ventilation: true} as Selection['groups'];
    const expected: [string, number, number?, number?][] = [
        [START, 228, 20, 30], [CUTOUT, 4085, 5, 30], [DURING, 4089], [HUMIDITY, 997, 30, 90]];
    for (const [name, address, min, max] of expected) {
        const register = sProfile.registerByName[name];
        assert.equal(register.address, address);
        assert.equal(register.direction, Dir.Out);
        assert.equal(register.group, 'ventilation');
        assert.ok(isAdjustable(register), `${name} can be written`);
        assert.ok(register.optIn && carried.has(name));
        assert.equal(register.min, min);
        assert.equal(register.max, max);
        // An updated device gets none of them until its owner runs Repair.
        assert.equal(isRegisterEnabled(register, null, sProfile.pickerPrimary), false);
        assert.equal(isRegisterEnabled(register, {groups, overrides: {}}, sProfile.pickerPrimary), false);
        assert.equal(isRegisterEnabled(register, {groups, overrides: {[name]: true}}, sProfile.pickerPrimary), true);
        assert.ok(compose.capabilities.includes(name));
        const title = compose.capabilitiesOptions[name].title;
        for (const language of LANGUAGES)
            assert.ok(title[language], `${name} has a ${language} title`);
    }
});

test('detection finds the ERS settings by their range, and never vouches for the humidity set point', () => {
    assert.equal(sampled(START, 25), true);
    assert.equal(sampled(START, 0), false, 'a register that means something else here');
    assert.equal(sampled(CUTOUT, 25), true);
    assert.equal(sampled(CUTOUT, 31), false);
    assert.equal(sampled(DURING, 0), true, 'off is a real answer');
    assert.equal(sampled(DURING, 1), true);
    assert.equal(sampled(DURING, 7), false);
    // 997 answers its default 60 on a pump with no humidity sensor, so a read proves nothing.
    assert.equal(sProfile.registerByName[HUMIDITY].manualOnly, true);
    assert.equal(sampled(HUMIDITY, 60), false);
    assert.equal(buildDetectionResult(sProfile, probes(START, {reads: 0, moved: false})).samples[START].read, false);
});

test('a write outside the range NIBE documents is refused before it reaches the pump', () => {
    const reg = (name: string) => sProfile.registerByName[name];
    assert.equal(encodeRegisterValue(reg(START), 22), 22);
    assert.throws(() => encodeRegisterValue(reg(START), 19));
    assert.throws(() => encodeRegisterValue(reg(START), 31));
    assert.equal(encodeRegisterValue(reg(CUTOUT), 5), 5);
    assert.throws(() => encodeRegisterValue(reg(CUTOUT), 4));
    assert.equal(encodeRegisterValue(reg(HUMIDITY), 55), 55, 'whole percent on the wire, not a fraction');
    assert.throws(() => encodeRegisterValue(reg(HUMIDITY), 29));
    assert.throws(() => encodeRegisterValue(reg(HUMIDITY), 91));
    assert.equal(encodeRegisterValue(reg(DURING), true), 1);
    assert.equal(encodeRegisterValue(reg(DURING), false), 0);
});

test('each ERS setting has its Flow card, and heat recovery its condition, in six languages', () => {
    const card = (list: any[], id: string) => {
        const found = list.find((c) => c.id === id);
        assert.ok(found, `${id} exists`);
        for (const field of ['title', 'titleFormatted', 'hint'])
            for (const language of LANGUAGES)
                assert.ok(found[field]?.[language], `${id} has a ${language} ${field}`);
        return found;
    };
    for (const name of [START, CUTOUT, HUMIDITY]) {
        const set = card(compose.actions, `${name}.set`);
        assert.equal(set.$filter, `capabilities=${name}`);
        assert.equal(set.args[0].name, 'value');
        const register = sProfile.registerByName[name];
        assert.ok(set.hint.en.includes(`${register.min} to ${register.max}`), `${name} states its range`);
    }
    const onoff = card(compose.actions, `${DURING}.onoff`);
    assert.equal(onoff.$filter, `capabilities=${DURING}`);
    assert.deepEqual(onoff.args[0].values.map((v: any) => v.id), ['on', 'off']);
    const below = card(compose.conditions, 'heat_recovery_below');
    assert.equal(below.$filter, 'capabilities=measure_percentage_NIBE.heat_recovery');
    assert.equal(below.args[0].name, 'percent');
    assert.ok(below.titleFormatted.en.includes('[[percent]]'));
});

test('the percentage slider type declares units, and the set point narrows it to 30-90', () => {
    const type = JSON.parse(readFileSync(
        join(__dirname, '..', '.homeycompose', 'capabilities', 'target_percentage_NIBE.json'), 'utf8'));
    // A custom number capability without units fails to register at install.
    for (const language of LANGUAGES)
        assert.equal(type.units[language], '%');
    assert.equal(type.setable, true);
    assert.equal(type.uiComponent, 'slider');
    const options = compose.capabilitiesOptions[HUMIDITY];
    assert.deepEqual([options.min, options.max, options.step], [30, 90, 1]);
});

// A control on the device is for what an owner changes ad hoc. These are set once or by season,
// so they are off the device, which is only safe while each can still be set from a Flow.
test('the ERS settings have no control on the device, and each has a write card', () => {
    for (const name of [START, CUTOUT, DURING, HUMIDITY]) {
        assert.equal(compose.capabilitiesOptions[name].uiComponent, null, `${name} shows a control`);
        const suffix = name === DURING ? 'onoff' : 'set';
        const action = compose.actions.find((a: any) => a.id === `${name}.${suffix}`);
        assert.ok(action && !action.deprecated, `${name} has no ${suffix} card`);
    }
});
