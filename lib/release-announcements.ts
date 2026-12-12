import type Homey from 'homey';
import type {Role} from './roles';
import {withApi} from './indoor-sensors';
import {PRIORITY} from './gateway';

export interface Announcement {
    // Stable across copy edits and patch releases; replace when announcing a new feature release.
    id: string;
    snippets: {
        // Only on a snippet added after its announcement shipped (a patch release). It is handled
        // on its own, so an owner who already got the announcement still gets this snippet, once.
        id?: string;
        driverIds?: string[];
        roles?: Role[];
        text: {en: string; [language: string]: string};
    }[];
}

// Opt in deliberately at release time. Keep only the latest announcement, never a backlog.
export const CURRENT_ANNOUNCEMENT: Announcement | null = {
    "id": "1.6.0-update",
    "snippets": [
        {
            "driverIds": [
                "nibe_s"
            ],
            "roles": [
                "heating"
            ],
            "text": {
                "en": "Your NIBE room units and wireless room sensors can now be their own devices, with temperature and humidity, in the room they are in. Add them under Add device → Nibe Live → Room sensor.",
                "sv": "Nu kan dina NIBE-rumsenheter och trådlösa rumsgivare bli egna enheter, med temperatur och luftfuktighet, i rätt rum. Lägg till dem under Lägg till enhet → Nibe Live → Rumsgivare.",
                "de": "Deine NIBE-Raumeinheiten und Funk-Raumfühler lassen sich jetzt als eigene Geräte anlegen, mit Temperatur und Luftfeuchtigkeit, im passenden Raum. Du findest sie unter Gerät hinzufügen → Nibe Live → Raumfühler.",
                "nl": "Je NIBE-ruimte-units en draadloze ruimtesensoren kun je nu als losse apparaten toevoegen, met temperatuur en luchtvochtigheid, in de ruimte waar ze hangen. Ga naar Apparaat toevoegen → Nibe Live → Ruimtesensor.",
                "no": "Nå kan NIBE-romenhetene og de trådløse romfølerne dine legges til som egne enheter, med temperatur og luftfuktighet, i rommet de står i. Du finner dem under Legg til enhet → Nibe Live → Romføler.",
                "da": "Nu kan dine NIBE-rumenheder og trådløse rumfølere tilføjes som selvstændige enheder, med temperatur og luftfugtighed, i det rum de sidder i. Du finder dem under Tilføj enhed → Nibe Live → Rumføler."
            }
        },
        {
            "id": "1.6.1-ers",
            "driverIds": [
                "nibe_s"
            ],
            "roles": [
                "main"
            ],
            "text": {
                "en": "If you have an ERS, Main can now show the speed of both fans and how much heat it recovers. Run Repair on your Nibe Main device to add them.",
                "sv": "Har du ett ERS-aggregat kan Main nu visa hastigheten på båda fläktarna och hur mycket värme aggregatet tar tillvara. Kör Reparera på din Nibe Main-enhet för att få med dem.",
                "de": "Wenn du eine ERS hast, kann Main jetzt die Drehzahl beider Ventilatoren anzeigen und wie viel Wärme die ERS zurückgewinnt. Führe Reparieren auf deinem Nibe-Main-Gerät aus, um sie zu ergänzen.",
                "nl": "Heb je een ERS, dan kan Main nu de snelheid van beide ventilatoren tonen en hoeveel warmte de ERS terugwint. Voer Repareren uit op je Nibe Main-apparaat om ze toe te voegen.",
                "no": "Har du en ERS, kan Main nå vise hastigheten på begge viftene og hvor mye varme den tar vare på. Kjør Reparer på Nibe Main-enheten din for å få dem med.",
                "da": "Har du en ERS, kan Main nu vise hastigheden på begge ventilatorer og hvor meget varme den genvinder. Kør Reparer på din Nibe Main-enhed for at få dem med."
            }
        }
    ]
};
export const ANNOUNCEMENT_SETTING = 'releaseAnnouncementsHandled';

type Device = {driverId: string; role: string};
type Services = {
    settings: {get(key: string): unknown; set(key: string, value: string[]): void};
    notifications: {createNotification(options: {excerpt: string}): Promise<void>};
};

export async function deliverAnnouncement(
    services: Services, announcement: Announcement | null, devices: Device[], language: string
): Promise<void> {
    if (!announcement) return;
    const stored = services.settings.get(ANNOUNCEMENT_SETTING);
    const handled = Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
    const pending = announcement.snippets.filter(snippet => !handled.includes(snippet.id ?? announcement.id));
    if (!pending.length) return;
    const excerpts = pending.filter(snippet => devices.some(device =>
        (!snippet.driverIds || snippet.driverIds.includes(device.driverId))
        && (!snippet.roles || snippet.roles.includes(device.role as Role))
    )).map(snippet => snippet.text[language] || snippet.text.en);
    if (excerpts.length) {
        // Record only after delivery succeeds, so a failure can retry on the next app start.
        await services.notifications.createNotification({excerpt: excerpts.join('\n\n')});
    }
    // No paired/relevant devices: consume silently, including fresh installs. Pairing later
    // should not turn old release news into a delayed notification.
    const ids = [announcement.id, ...pending.flatMap(snippet => (snippet.id ? [snippet.id] : []))];
    services.settings.set(ANNOUNCEMENT_SETTING, [...new Set([...handled, ...ids])]);
}

export function announcementDevices(devices: Record<string, any>, appId: string): Device[] {
    const owner = `homey:app:${appId}`;
    // driverId is the full `homey:app:<app>:<driver>` on current Homey. Never touch driverUri:
    // homey-api keeps it only as a getter that returns undefined and logs a deprecation warning
    // per call — one per device on the whole Homey, which buried every startup log.
    return Object.values(devices).flatMap(device => {
        const fullId = String(device.driverId ?? '');
        const driverId = fullId.startsWith(`${owner}:`) ? fullId.slice(owner.length + 1) : null;
        return driverId ? [{driverId, role: device.data?.role ?? 'main'}] : [];
    });
}

async function pairedDevices(homey: Homey.App['homey']): Promise<Record<string, any>> {
    // The app's one shared Homey API client, not a new one per call.
    return withApi(homey, (api) => api.devices.getDevices({$cache: false, $timeout: 10000}), PRIORITY.background);
}

export async function announceRelease(
    homey: Homey.App['homey'], announcement: Announcement | null = CURRENT_ANNOUNCEMENT,
    inventory = pairedDevices
): Promise<void> {
    if (!announcement) return;
    // App onInit precedes driver/device creation. Read Homey's persisted inventory instead
    // of the SDK's still-empty in-process driver list. No pump connection is required.
    const devices = announcementDevices(await inventory(homey), homey.manifest.id);
    await deliverAnnouncement(homey, announcement, devices, homey.i18n.getLanguage());
}
