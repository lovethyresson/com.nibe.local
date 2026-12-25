// Load the real device methods without an SDK process or a live Homey.
import Module from 'node:module';
import type {ModelProfile} from '../../lib/profile';
import type {PumpConnection} from '../../lib/connection';

export function deviceClass(root: string) {
    const loader = Module as any;
    const load = loader._load;
    try {
        loader._load = function (id: string, ...args: any[]) {
            return id === 'homey' ? {Device: class {}} : load.call(this, id, ...args);
        };
        return require(root + '/lib/device').NibePumpDevice;
    } finally {
        loader._load = load;
    }
}

export function makeDevice(Device: any, profile: ModelProfile, connection: PumpConnection,
                           role: string, onAlarm = () => {}) {
    const values = new Map<string, unknown>();
    return Object.assign(new Device(), {
        profile, connection, role, getSettings: () => ({address: '127.0.0.1'}),
        getStoreValue: () => undefined, log() {}, error(error: unknown) { throw error; },
        hasCapability: () => true, getCapabilityValue: (key: string) => values.get(key),
        setCapabilityValue: async (key: string, value: unknown) => { values.set(key, value); },
        appendAlarmLog: async () => {},
        homey: {__: (key: string) => key, i18n: {getLanguage: () => 'en'}, flow: {
            getDeviceTriggerCard: (id: string) => ({trigger: async () => {
                if (id.endsWith('alarm_occurred')) onAlarm();
            }})
        }}
    });
}
