import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sProfile} from '../drivers/nibe_s/profile';
import {fProfile} from '../drivers/nibe_f/profile';
import {registers} from '../drivers/nibe_s/registers';
import {heatRecoveryEfficiency, MIN_SPREAD_C} from '../lib/heat-recovery';
import {
    HEAT_RECOVERY_CAPABILITY, allRoles, capabilitySyncPlan, extraCapabilities, extraCapabilityOptions,
    extraCapabilitySupport, heatRecoverySources, possibleExtraCapabilities, roleRegisters
} from '../lib/roles';
import {Dir, Selection, isRegisterEnabled} from '../lib/registers';
import {buildDetectionResult} from '../lib/detection';

const EXTRACT = 'measure_temperature.i19_return_air';
const SUPPLY = 'measure_temperature.i42_ers_supply_air';
const OUTDOOR = 'measure_temperature.i107_ers_outdoor_air';
const FANS = ['measure_percentage_NIBE.i2251_ers_extract_fan', 'measure_percentage_NIBE.i2252_ers_supply_fan'];

test('heat recovery efficiency: share of the extract-to-outdoor gap the supply air closed', () => {
    // The S1155 + ERS S10 reading from the 1.5.4 capture, with a 22 °C house.
    assert.equal(heatRecoveryEfficiency(22, 20.8, 8.8), 91);
    assert.equal(heatRecoveryEfficiency(22, 12, 2), 50);
    // Summer: warm outdoor air kept out. Both differences are negative and the ratio still holds.
    assert.equal(heatRecoveryEfficiency(24, 25, 30), 83);
    // Bypass open: supply air is outdoor air.
    assert.equal(heatRecoveryEfficiency(22, 8.8, 8.8), 0);
    assert.equal(heatRecoveryEfficiency(22, 8.5, 8.8), 0, 'never below 0');
    // Fan heat or an air heater after the exchanger pushes the raw ratio past 1.
    assert.equal(heatRecoveryEfficiency(22, 23, 8.8), 100, 'never above 100');
});

test('heat recovery efficiency: no figure while the spread is too small or a reading is missing', () => {
    assert.equal(heatRecoveryEfficiency(22, 21, 22 - MIN_SPREAD_C + 0.1), null);
    assert.equal(heatRecoveryEfficiency(22, 21, 22 + MIN_SPREAD_C - 0.1), null);
    assert.equal(heatRecoveryEfficiency(22, 20, 22 - MIN_SPREAD_C), 60);
    assert.equal(heatRecoveryEfficiency(22, 22, 22), null, 'no division by zero');
    assert.equal(heatRecoveryEfficiency(null, 20, 5), null);
    assert.equal(heatRecoveryEfficiency(22, undefined, 5), null);
    assert.equal(heatRecoveryEfficiency(22, 20, Number.NaN), null);
});

test('the heat recovery figure rides its three sources on Main and has no switch of its own', () => {
    assert.deepEqual(heatRecoverySources(sProfile), [EXTRACT, SUPPLY, OUTDOOR]);
    for (const name of heatRecoverySources(sProfile))
        assert.ok(sProfile.registerByName[name], `${name} is in the table`);
    const groups = {ventilation: true} as Selection['groups'];
    const has = (selection: Selection | null) =>
        extraCapabilities(sProfile, 'main', selection).includes(HEAT_RECOVERY_CAPABILITY);
    assert.equal(has(null), false, 'a device that never ran detection does not sprout it');
    assert.equal(has({groups, overrides: {}}), false);
    assert.equal(has({groups, overrides: {[SUPPLY]: true}}), false, 'BT23 missing');
    assert.equal(has({groups, overrides: {[SUPPLY]: true, [OUTDOOR]: true}}), true);
    assert.equal(has({groups, overrides: {[SUPPLY]: true, [OUTDOOR]: true, [EXTRACT]: false}}), false, 'BT20 off');
    assert.equal(has({groups: {ventilation: false} as Selection['groups'],
        overrides: {[SUPPLY]: true, [OUTDOOR]: true}}), false, 'ventilation off');
    // A stale "off" from an earlier detection cannot hide it once the sensors are on.
    assert.equal(has({groups, overrides: {[SUPPLY]: true, [OUTDOOR]: true, [HEAT_RECOVERY_CAPABILITY]: false}}), true);
    for (const role of allRoles) {
        assert.equal(possibleExtraCapabilities(sProfile, role).includes(HEAT_RECOVERY_CAPABILITY), role === 'main');
        assert.equal(possibleExtraCapabilities(fProfile, role).includes(HEAT_RECOVERY_CAPABILITY), false);
    }
    assert.ok(!sProfile.registerByName[HEAT_RECOVERY_CAPABILITY], 'derived, so it must not also be a register name');
    assert.ok((sProfile.compose.capabilities as string[]).includes(HEAT_RECOVERY_CAPABILITY));
    const options = extraCapabilityOptions('main', HEAT_RECOVERY_CAPABILITY, sProfile);
    assert.deepEqual(Object.keys(options.title).sort(), ['da', 'de', 'en', 'nl', 'no', 'sv']);
    assert.equal(options.decimals, 0);
});

test('heat recovery is supported only where detection read all three temperatures', () => {
    const support = (read: string[]) => extraCapabilitySupport(sProfile, 'main',
        (name) => ({read: read.includes(name), moved: false}))[HEAT_RECOVERY_CAPABILITY];
    assert.equal(support([EXTRACT, SUPPLY, OUTDOOR]), true);
    assert.equal(support([EXTRACT, SUPPLY]), false, 'BT23 is an accessory on some ERS installs');
    assert.equal(support([]), false);
    assert.equal(extraCapabilitySupport(sProfile, 'heating',
        () => ({read: true, moved: false}))[HEAT_RECOVERY_CAPABILITY], false);
});

test('adding the ERS sensors in Repair adds the efficiency figure in the same sync', () => {
    const before: Selection = {groups: {ventilation: true} as Selection['groups'], overrides: {}};
    const current = capabilitySyncPlan(sProfile, 'main', before, []).wanted;
    const after: Selection = {...before, overrides: {[SUPPLY]: true, [OUTDOOR]: true}};
    const plan = capabilitySyncPlan(sProfile, 'main', after, current);
    assert.deepEqual([...plan.toAdd].sort(), [HEAT_RECOVERY_CAPABILITY, OUTDOOR, SUPPLY].sort());
    assert.deepEqual(capabilitySyncPlan(sProfile, 'main', before, plan.wanted).toRemove.sort(),
        [HEAT_RECOVERY_CAPABILITY, OUTDOOR, SUPPLY].sort());
});

test('the ERS fan speeds are opt-in percentages on Main', () => {
    const carried = new Set(roleRegisters(sProfile, 'main').map((r) => r.name));
    const groups = {ventilation: true} as Selection['groups'];
    for (const [i, name] of FANS.entries()) {
        const register = sProfile.registerByName[name];
        assert.equal(register.address, 2251 + i);
        assert.equal(register.direction, Dir.In);
        assert.equal(register.scale, 1, 'a whole percentage, not a fraction');
        assert.ok(register.optIn && carried.has(name));
        assert.equal(isRegisterEnabled(register, null, sProfile.pickerPrimary), false);
        assert.equal(isRegisterEnabled(register, {groups, overrides: {[name]: true}}, sProfile.pickerPrimary), true);
        const sampled = (probe: {last?: number; reads?: number}) => buildDetectionResult(sProfile,
            Object.fromEntries(registers.map((r) => [r.name, r.name === name
                ? {reads: probe.reads ?? 1, moved: false, last: probe.last}
                : {reads: 0, moved: false}]))).samples[name].read;
        assert.equal(sampled({reads: 0}), false, 'no ERS: exception 1');
        assert.equal(sampled({last: 0}), true, 'a speed step set to 0 % is a real reading');
        assert.equal(sampled({last: 100}), true);
        assert.equal(sampled({last: 3276}), false, 'not a percentage');
    }
});
