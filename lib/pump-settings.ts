import {randomUUID} from 'node:crypto';
import type {Device} from 'homey';

type Settings = Record<string, any>;
type Member = Device & {reconnectTo(host: string, from: string, settings?: Settings): void};
type Pending = {owner: string; ownerDriver?: string; expected: Settings; previous: Settings};
const PENDING = 'pendingPumpEdit';
const editing = new Set<string>();

export function editingPump(address: string) {
    return editing.has(address);
}

// An address can still be in use when only room sensors remain. Legacy
// devices without an ID inherit the one durable identity in the group.
export function sharedPumpId(devices: Device[]): string | undefined {
    const ids = new Set(devices.map(d => d.getStoreValue('pumpId')).filter(Boolean));
    if (ids.size > 1) throw new Error('Devices at this address belong to different pumps.');
    return [...ids][0];
}

function editOwner(devices: Device[], member: Device, pending: Pending) {
    const pumpId = member.getStoreValue('pumpId');
    if (!pumpId) return;
    // IDs are unique within a driver. Older pending records lack the driver.
    const matches = devices.filter(d => d.getData().id === pending.owner
        && d.getStoreValue('pumpId') === pumpId
        && (!pending.ownerDriver || d.driver.id === pending.ownerDriver));
    return matches.length === 1 ? matches[0] : undefined;
}

function committed(owner: Device, pending: Pending) {
    const settings = owner.getSettings();
    return Object.entries(pending.expected).every(([key, value]) => settings[key] === value);
}

// Retire the last edit before another role becomes the owner, or the owner goes
// away. Otherwise comparing against a later edit could roll back a successful one.
export async function finishPumpEdits(devices: Device[]) {
    for (const device of devices) {
        const pending = device.getStoreValue(PENDING) as Pending | undefined;
        if (!pending) continue;
        const owner = editOwner(devices, device, pending);
        if (!owner || !committed(owner, pending))
            throw new Error('Pending pump configuration. Restart the app before editing again.');
        await device.unsetStoreValue(PENDING);
    }
}

// Homey commits the edited device after onSettings returns. Its durable settings
// tell each sibling whether a restart interrupted the edit before that commit.
export async function recoverPumpEdit(device: Device) {
    const pending = device.getStoreValue(PENDING) as Pending | undefined;
    if (!pending) return;
    const devices = Object.values(device.homey.drivers.getDrivers()).flatMap(driver => driver.getDevices());
    const owner = editOwner(devices, device, pending);
    if (!owner) throw new Error('Cannot verify an interrupted pump edit. Check the original device before reconnecting.');
    if (!committed(owner, pending)) await device.setSettings(pending.previous);
    await device.unsetStoreValue(PENDING);
}

// An endpoint is mutable. Keep a shared identity on devices across moves, without
// touching Homey's immutable IDs, Insights or installed Flow arguments.
export async function applyPumpEdit(devices: Member[], owner: Member, from: string, settings: Settings, patch: Settings) {
    const to = settings.address ?? from;
    if (editing.has(from) || editing.has(to)) throw new Error('A pump configuration change is already in progress.');
    editing.add(from);
    editing.add(to);
    const staged: {device: Member; previous: Settings}[] = [];
    const moved: Member[] = [];
    try {
        await finishPumpEdits(devices);
        const id = sharedPumpId(devices) ?? randomUUID();
        for (const device of devices) {
            if (!device.getStoreValue('pumpId')) await device.setStoreValue('pumpId', id);
            if (device === owner) continue;
            const old = device.getSettings();
            const updates = Object.entries(patch).filter(([key, value]) =>
                (key === 'address' || device.getData().slot === undefined) && old[key] !== value);
            if (!updates.length) continue;
            const previous = Object.fromEntries(updates.map(([key]) => [key, old[key]]));
            const pending: Pending = {owner: owner.getData().id, ownerDriver: owner.driver.id, expected: patch, previous};
            await device.setStoreValue(PENDING, pending);
            staged.push({device, previous});
            await device.setSettings(Object.fromEntries(updates));
        }
        // No socket changes until all sibling saves have succeeded.
        if (from !== to) for (const device of devices) {
            moved.push(device);
            device.reconnectTo(to, from, device === owner ? settings : undefined);
        }
    } catch (error) {
        for (const {device, previous} of staged.reverse()) {
            try {
                await device.setSettings(previous);
                await device.unsetStoreValue(PENDING);
            } catch (rollback) {
                device.error('Pump settings rollback pending until restart', rollback);
            }
        }
        for (const device of moved.reverse()) {
            try { device.reconnectTo(from, to); }
            catch (rollback) { device.error('Pump reconnect failed during rollback', rollback); }
        }
        throw error;
    } finally {
        editing.delete(from);
        editing.delete(to);
    }
}
