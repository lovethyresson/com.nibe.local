import {averageSensors, cleanIndoorConfig, IndoorConfig, SensorReading} from './indoor-sensors';
import {Selection} from './registers';
import type {PumpClock} from './pump-runtime';

interface FeedHost {
    address(): string;
    otherFeed(): boolean;
    config(): IndoorConfig | undefined;
    save(config: IndoorConfig | null): Promise<void>;
    native(): number | undefined;
    saveNative(address: number): Promise<void>;
    selection(): Selection | null;
    apply(selection: Selection): Promise<void>;
    ensureTemperature(): Promise<void>;
    sensors(config: IndoorConfig): Promise<SensorReading[]>;
    enabled(): Promise<number | null>;
    deliver(value: number, valid: () => boolean): Promise<number>;
    warning(message: string | null): Promise<void>;
    failed(message: string): void;
    alert(message: string): Promise<void>;
}

const RETRY_MS = 30_000;
const ALERT_AFTER_MS = 5 * 60_000;
const PAUSED = 'Indoor feed paused. Verify your sensor setup in Heating → Repair.';
const DUPLICATE = 'Another Heating device already supplies this pump.';

type FeedStatus = {state: 'idle' | 'pending'} | {state: 'error'; message: string}
    | {state: 'active'; sent: number; measured: number; deliveredAt: number};

// The feed retains ownership during effective-input verification and between
// refreshes. The command queue itself is needed only for the mailbox write.
export class IndoorFeed {
    private static owners = new Map<string, IndoorFeed>();
    private ownedAddress?: string;
    private cancel?: () => void;
    private work?: Promise<unknown>;
    private stopped = false;
    private failingSince?: number;
    private alerted = false;
    private revision = 0;
    private current: FeedStatus = {state: 'idle'};

    constructor(private host: FeedHost, private clock: PumpClock) {}

    get status() { return this.current; }
    get busy() { return !!this.work; }
    get version() { return this.revision; }

    manualAllowed(version: number) {
        return !this.stopped && !this.busy && this.revision === version
            && this.host.config()?.state !== 'active' && !IndoorFeed.owners.has(this.host.address());
    }

    private claim(address: string) {
        const owner = IndoorFeed.owners.get(address);
        if (owner && owner !== this) throw new Error(DUPLICATE);
        this.release();
        this.ownedAddress = address;
        IndoorFeed.owners.set(address, this);
    }

    private release() {
        const address = this.ownedAddress;
        if (address !== undefined && IndoorFeed.owners.get(address) === this)
            IndoorFeed.owners.delete(address);
        this.ownedAddress = undefined;
    }

    moved(from: string, to: string) {
        if (this.ownedAddress === from) this.claim(to);
        this.revision++;
    }

    async start() {
        this.stopped = false;
        const state = this.host.config()?.state;
        if (state === 'active') {
            try { this.claim(this.host.address()); }
            catch {
                // A duplicate may still be paused or removed in Repair. It
                // cannot schedule work or release the active device's claim.
                await this.host.warning(DUPLICATE);
                return;
            }
            this.schedule();
        } else if (state === 'pending') {
            this.current = {state: 'pending'};
            await this.host.warning('Finish your Homey sensor setup in Heating → Repair.');
        }
    }

    // Only one lifecycle change or periodic delivery may run at a time.
    // Even a complete takeover and handback invalidates a queued manual send.
    private async change<T>(run: () => Promise<T>) {
        if (this.work) throw new Error('A temperature update is in progress. Please try again.');
        if (this.stopped) throw new Error('Heating feed is unavailable.');
        this.revision++;
        const job = run();
        this.work = job;
        try { return await job; }
        finally {
            this.work = undefined;
            if (this.host.config()?.state !== 'active') this.release();
            this.schedule();
        }
    }

    activate(raw: unknown) {
        return this.change(async () => {
            this.claim(this.host.address());
            if (this.host.otherFeed()) throw new Error(DUPLICATE);
            const config = cleanIndoorConfig(raw);
            averageSensors(config, await this.host.sensors(config));
            if (await this.host.enabled() !== 1)
                throw new Error('Enable external BT50 on the heat pump before verifying.');
            if (this.stopped) throw new Error('Heating feed is unavailable.');
            const previous = this.host.config();
            config.state = 'active';
            // First activation needs a durable retry owner before any write.
            // A replacement keeps the old feed until verification succeeds.
            if (previous?.state !== 'active') {
                if (previous?.state !== 'pending' || this.host.native() == null)
                    await this.host.saveNative(this.host.selection()?.addresses?.measure_temperature ?? 116);
                await this.host.save(config);
            }
            const status = await this.send(config);
            if (previous?.state === 'active') await this.host.save(config);
            return status;
        });
    }

    discardPending() {
        return this.change(async () => {
            if (this.host.config()?.state !== 'pending') throw new Error('No pending sensor setup');
            await this.host.save(null);
            this.current = {state: 'idle'};
            await this.host.warning(null);
        });
    }

    pause() {
        return this.change(async () => {
            const config = this.host.config();
            if (config?.state !== 'active') throw new Error('No active feed');
            await this.host.save({...config, state: 'pending'});
            this.current = {state: 'pending'};
            this.recovered();
            await this.host.warning(PAUSED);
        });
    }

    deactivate() {
        return this.change(async () => {
            if (await this.host.enabled() !== 0)
                throw new Error('First select your NIBE sensor for the zone and disable external BT50 on the heat pump.');
            const selection = this.host.selection();
            if (selection) await this.host.apply({...selection, addresses: {...selection.addresses,
                measure_temperature: this.host.native() ?? 116}});
            await this.host.save(null);
            this.current = {state: 'idle'};
            this.recovered();
            await this.host.warning(null);
        });
    }

    private recovered() {
        this.failingSince = undefined;
        this.alerted = false;
    }

    private async send(raw: IndoorConfig) {
        const revision = this.revision;
        const valid = () => !this.stopped && revision === this.revision
            && this.ownedAddress === this.host.address() && this.host.config()?.state === 'active';
        const config = cleanIndoorConfig(raw);
        const value = averageSensors(config, await this.host.sensors(config));
        if (!valid()) throw new Error('Heating feed is unavailable.');
        const measured = await this.host.deliver(value, valid);
        if (!valid()) throw new Error('Heating feed changed during confirmation.');
        const selection = this.host.selection() ?? {groups: {}, overrides: {}};
        if (selection.addresses?.measure_temperature !== 26 || selection.overrides.measure_temperature !== true)
            await this.host.apply({...selection, addresses: {...selection.addresses, measure_temperature: 26},
                overrides: {...selection.overrides, measure_temperature: true}});
        else await this.host.ensureTemperature();
        if (!valid()) throw new Error('Heating feed changed during setup.');
        this.current = {state: 'active', sent: value, measured, deliveredAt: this.clock.now()};
        this.recovered();
        await this.host.warning(null);
        return this.current;
    }

    private schedule() {
        this.cancel?.();
        this.cancel = undefined;
        if (this.stopped || this.ownedAddress === undefined || this.host.config()?.state !== 'active') return;
        this.cancel = this.clock.after(RETRY_MS, () => {
            this.cancel = undefined;
            const config = this.host.config();
            if (this.stopped || config?.state !== 'active' || this.work) return;
            this.work = this.refresh(config).finally(() => {
                this.work = undefined;
                this.schedule();
            });
        });
    }

    private async refresh(config: IndoorConfig) {
        try {
            await this.send(config);
            this.recovered();
        } catch (error) {
            if (this.stopped) return;
            const message = error instanceof Error ? error.message : String(error);
            this.current = {state: 'error', message};
            if (this.failingSince === undefined) {
                this.failingSince = this.clock.elapsed();
                this.host.failed(message);
            }
            if (this.alerted || this.clock.elapsed() - this.failingSince < ALERT_AFTER_MS) return;
            this.alerted = true;
            await this.host.alert(message);
        }
    }

    async stop() {
        this.stopped = true;
        this.revision++;
        this.cancel?.();
        this.cancel = undefined;
        await this.work?.catch(() => {});
        this.release();
    }
}
