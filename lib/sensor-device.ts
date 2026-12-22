import type {PumpObservation} from './pump-observation';
// A NIBE room unit as its own Homey device: temperature and humidity from one slot of the pump's
// slot table, read over the pump's shared connection. Model-agnostic, like device.ts; a model's
// sensor driver supplies its profile. See docs/room-sensor-devices-plan.md.
import Homey from 'homey';
import {recoverPumpEdit} from './pump-settings';
import {ConnectionProblem, POLL_SECONDS_DEFAULT, PumpConnection, PumpSubscriber, Transport} from './connection';
import {ModelProfile} from './profile';
import {Register} from './registers';
import {SENSOR_CAPABILITIES, SENSOR_CAPABILITY_OPTIONS, SlotRegisters, slotRegisters, slotValue, validSlot} from './room-sensors';

// A unit whose temperature has not answered for this long is shown unavailable. The pump keeps
// answering for a unit that stopped reporting, as far as measured, so this only catches a slot
// that has gone empty (the unit was removed or re-paired into another slot).
export const SENSOR_STALE_MS = 30 * 60_000;

export abstract class NibeSensorDevice extends Homey.Device implements PumpSubscriber {
    abstract profile: ModelProfile;
    readonly role = null;
    private connection?: PumpConnection;
    private slot?: SlotRegisters;
    private lastSeen = Date.now();
    private stale = false;
    private humiditySeen = Date.now();

    private host(): string {
        return String(this.getSettings().address);
    }

    private transport(): Transport {
        const stored = this.getStoreValue('transport') ?? {};
        return {
            port: stored.port || this.profile.transport.port,
            unitId: stored.unitId || this.profile.transport.unitId,
            addressBase: this.profile.addressModes?.[stored.addressMode]?.addressBase ?? this.profile.addressBase
        };
    }

    async onInit() {
        await recoverPumpEdit(this);
        const config = this.profile.roomSensors;
        const slot = this.getData().slot;
        if (!config || !validSlot(config, slot)) {
            this.error(`Room sensor without a valid slot (${slot}); nothing to read`);
            await this.setUnavailable(this.homey.__('sensor.invalid')).catch(this.error);
            return;
        }
        this.slot = slotRegisters(config, slot);
        for (const name of SENSOR_CAPABILITIES) {
            if (!this.hasCapability(name))
                await this.addCapability(name).catch(this.error);
            await this.ensureOptions(name);
        }
        this.log(`Room sensor: slot ${slot + 1} (registers ${this.slot.temperature.address}/`
            + `${this.slot.humidity.address}) on ${this.host()}`);
        this.connection = PumpConnection.get(this.host(), this.profile, this.transport());
        this.connection.attach(this);
        // Heating drops this slot's old capability at start, not the moment the sensor is added,
        // so the first init (straight after pairing) skips it. On later starts Heating may have
        // initialised first and missed this device; then this end completes it.
        if (this.getStoreValue('started')) {
            for (const heating of this.heatingDevices())
                await heating.dropMovedRoomSensors?.(true).catch(this.error);
        } else {
            await this.setStoreValue('started', true).catch(this.error);
        }
    }

    // Devices paired on 1.5.7 have no options stored; set them once. getCapabilityOptions()
    // throws for an instance without options, which also means "set them".
    private async ensureOptions(name: string) {
        const wanted = SENSOR_CAPABILITY_OPTIONS[name];
        if (!wanted || !this.hasCapability(name))
            return;
        let current: Record<string, unknown> | null = null;
        try {
            current = this.getCapabilityOptions(name) ?? {};
        } catch {
            current = null;
        }
        if (current && current.decimals === wanted.decimals)
            return;
        await this.setCapabilityOptions(name, wanted).catch(this.error);
    }

    private heatingDevices(): any[] {
        const drivers = Object.values(this.homey.drivers.getDrivers()) as any[];
        return drivers.flatMap((driver) => driver.getDevices() as any[])
            .filter((device) => device !== this && device.getSettings?.().address === this.host()
                && device.getData?.().role === 'heating');
    }

    wantedRegisters(): Register[] {
        return this.slot ? [this.slot.temperature, this.slot.humidity] : [];
    }

    onRegisterRaw(register: Register, raw: number) {
        if (!this.slot)
            return;
        const value = slotValue(register, raw);
        if (value === undefined)
            return;
        const capability = register.name === this.slot.temperature.name ? 'measure_temperature'
            : register.name === this.slot.humidity.name ? 'measure_humidity' : undefined;
        if (capability && this.getCapabilityValue(capability) !== value)
            this.setCapabilityValue(capability, value).catch(this.error);
    }

    pumpIdentity(): string | undefined {
        return this.getStoreValue('pumpId') || undefined;
    }

    onPollComplete(poll: PumpObservation) {
        if (!this.slot)
            return;
        if (poll.has(this.slot.humidity.name)) this.humiditySeen = poll.completedAt;
        else if (poll.completedAt - this.humiditySeen > SENSOR_STALE_MS && this.getCapabilityValue('measure_humidity') != null)
            this.setCapabilityValue('measure_humidity', null).catch(this.error);
        if (poll.has(this.slot.temperature.name)) {
            this.lastSeen = poll.completedAt;
            if (this.stale) {
                this.stale = false;
                this.log('Room sensor answers again');
                this.setAvailable().catch(this.error);
            }
        } else if (!this.stale && poll.completedAt - this.lastSeen > SENSOR_STALE_MS) {
            this.stale = true;
            this.log(`Room sensor slot has not answered for ${Math.round(SENSOR_STALE_MS / 60_000)} min`);
            this.setUnavailable(this.homey.__('sensor.stale')).catch(this.error);
        }
    }

    onConnectionUp() {
        // Reconnecting is evidence of contact with the pump, not with the room unit.
        this.stale = Date.now() - this.lastSeen > SENSOR_STALE_MS;
        if (this.stale) this.setUnavailable(this.homey.__('sensor.stale')).catch(this.error);
        else this.setAvailable().catch(this.error);
    }

    onConnectionDown(problem: ConnectionProblem) {
        this.setUnavailable(this.homey.__(`connection.${problem}`, {host: this.host()})).catch(this.error);
    }

    // The pump owns the interval; a sensor never sets it (desiredPollSeconds skips role null).
    pollSeconds(): number {
        return POLL_SECONDS_DEFAULT;
    }

    // Called by applyPumpEdit() after this device's `address` setting is written.
    reconnectTo(host: string) {
        this.connection?.detach(this);
        this.connection = PumpConnection.get(host, this.profile, this.transport());
        this.connection.attach(this);
    }

    async onUninit() {
        this.connection?.detach(this);
        this.connection = undefined;
    }

    async onDeleted() {
        this.connection?.detach(this);
        this.connection = undefined;
    }
}
