import Homey from 'homey';
import {announceRelease} from './lib/release-announcements';
import {errorEntry, readJournal, record} from './lib/crash-journal';
import {CONSENT_SETTING, SHOWN_SETTING, analyticsConsent, appVersion, initAnalytics, noteShown, refreshConsent, track} from './lib/analytics';
import {API_VERSIONS, CarnotError, fresh, priceSummary, readAwayRequest, readBoostRequest, readDateQuery, readSettingsPatch} from './lib/carnot';
import {DAY_TYPE_SETTING, awayOn, readDayType} from './lib/autopilot/day-type';
import {AWAY_DEFAULT_C, AWAY_UNTIL_SETTING, readAwayUntil} from './lib/autopilot/away';
import {rangeFacts} from './lib/autopilot/live';
import {readInsightsWindow} from './lib/carnot-insights';
import {startRunLog} from './lib/run-log'; // TEMP(run log)

/** Each range's band (°C each side of the thermostat), from the live limits. */
function rangeBands() {
  const f = rangeFacts();
  return {comfortable: f.comfortable.band, save_some: f.save_some.band, save_most: f.save_most.band};
}

const STARTING_S = 120;

class NibeApp extends Homey.App {

  async onInit() {
    startRunLog(this.homey); // TEMP(run log): first, so every line after it is kept
    // A rejected promise nobody awaited is otherwise invisible here: Homey's app host doesn't
    // print one, so the only symptom is a device that quietly stopped updating. Everything that
    // can reject on a poll now has its own .catch, and this is the net under them — it names the
    // app in the log rather than letting the reason disappear.
    process.on('unhandledRejection', (reason: any) => {
      this.error('Unhandled promise rejection:', reason?.stack ?? reason?.message ?? reason);
      record(errorEntry('rejection', reason));
    });
    // What stops the app: written before the process goes, read back through api.ts `crashes`.
    process.on('uncaughtExceptionMonitor', (error: any) => record(errorEntry('uncaught', error)));
    record({kind: 'start'});

    // The single init for the whole app lifecycle. Without stored consent this touches nothing.
    initAnalytics(this.homey, (...args) => this.log(...args), (...args) => this.error(...args));
    track('Started App', {app_version: appVersion()});

    // The settings page toggles consent by writing the setting directly (the same way it already
    // reads the alarm history). Listening here is what makes that a real switch rather than a
    // stored preference nothing acts on — withdrawal takes effect on the next event, not next boot.
    this.homey.settings.on('set', (key: string) => {
      if (key === CONSENT_SETTING)
        refreshConsent(this.homey);
    });

    void announceRelease(this.homey).catch(error => this.error('Release announcement failed:', error));

    this.registerAutopilotWidget();
    this.registerHotwaterUseWidget();
    this.registerSavingsWidgets();
    this.registerEnergyWidget();
    this.registerOverviewWidget();
    this.registerCostCheckWidget();
    this.registerDayPlanWidget();
    this.registerGettingStartedWidget();

    this.log('Nibe Live app has been initialized');
  }

  /** Every Heating and Hot water device, the ones Autopilot runs first. */
  private autopilotDevices(): any[] {
    const devices = Object.values(this.homey.drivers.getDrivers()).flatMap((driver: any) => driver.getDevices() as any[]);
    return devices.filter((d) => d.role === 'heating' || d.role === 'hotwater')
      .sort((a, b) => Number(b.smartMode?.() === 'autopilot' || b.smartMode?.() === 'test')
        - Number(a.smartMode?.() === 'autopilot' || a.smartMode?.() === 'test'));
  }

  /** The Autopilot widget (widgets/autopilot): its device picker, and its data by device. Hot water
   *  only since 2026-11-26: heating's shift and indoor are on Heating performance (widgets/energy). */
  private registerAutopilotWidget() {
    const widget = (this.homey as any).dashboards?.getWidget?.('autopilot');
    widget?.registerSettingAutocompleteListener('device', async (query: string) => this.autopilotDevices()
      .filter((d) => d.role === 'hotwater')
      .map((d) => ({id: String(d.getData().id), name: d.getName()}))
      .filter((d) => !query || d.name.toLowerCase().includes(query.toLowerCase())));
  }

  /** For widgets/autopilot/api.js. A problem comes back as a line in the owner's language, never as
   *  an error, so the widget only ever sees a failure when it cannot reach the app at all. */
  autopilotWidget(id: unknown) {
    const line = (key: string) => ({kind: 'none', title: '', chips: [], slots: [], ticks: [], legend: {}, empty: this.homey.__(key)});
    const devices = this.autopilotDevices();
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices.find((d) => d.role === 'hotwater'));
    // Right after a start the devices are not up yet: "starting", not "pick a device".
    if (!device && process.uptime() < 120) return {kind: 'none', title: '', chips: [], slots: [], ticks: [], legend: {}, loading: true,
      status: this.homey.__('autopilot.widget.starting_title'), reason: this.homey.__('autopilot.widget.starting_app')};
    if (!device) return line('autopilot.savings.pick_hotwater');
    // A card set to Heating before heating moved to Heating performance says where it went.
    if (device.role === 'heating') return line('autopilot.widget.heating_moved');
    try {
      return device.autopilotWidget();
    } catch (error) {
      this.error('Autopilot widget:', error);
      return line('autopilot.widget.error');
    }
  }

  /** The Hot water use and Hot water tank widgets (widgets/hotwater_use, hotwater_tank): their
   *  pickers offer the Hot water devices. */
  private registerHotwaterUseWidget() {
    for (const id of ['hotwater_use', 'hotwater_tank']) {
      const widget = (this.homey as any).dashboards?.getWidget?.(id);
      widget?.registerSettingAutocompleteListener('device', async (query: string) => this.autopilotDevices()
        .filter((d) => d.role === 'hotwater')
        .map((d) => ({id: String(d.getData().id), name: d.getName()}))
        .filter((d) => !query || d.name.toLowerCase().includes(query.toLowerCase())));
    }
  }

  /** The heat pumps' Main devices: the Energy today widget shows one pump. */
  private mainDevices(): any[] {
    return Object.values(this.homey.drivers.getDrivers()).flatMap((driver: any) => driver.getDevices() as any[])
      .filter((d) => d.role === 'main');
  }

  /** The Energy today widget (widgets/energy): its picker offers each pump by its Main device. */
  private registerEnergyWidget() {
    const widget = (this.homey as any).dashboards?.getWidget?.('energy');
    widget?.registerSettingAutocompleteListener('device', async (query: string) => this.mainDevices()
      .map((d) => ({id: String(d.getData().id), name: d.getName()}))
      .filter((d) => !query || d.name.toLowerCase().includes(query.toLowerCase())));
  }

  /** The Overview widget (widgets/overview): one heat pump, picked by its Main device. */
  private registerOverviewWidget() {
    const widget = (this.homey as any).dashboards?.getWidget?.('overview');
    widget?.registerSettingAutocompleteListener('device', async (query: string) => this.mainDevices()
      .map((d) => ({id: String(d.getData().id), name: d.getName()}))
      .filter((d) => !query || d.name.toLowerCase().includes(query.toLowerCase())));
  }

  /** The crash journal (lib/crash-journal.ts), for api.ts `crashes`. */
  crashJournal() {
    return readJournal();
  }

  /** A widget's endpoint was asked (widgets/<id>/api.js): it is on a dashboard. Feeds the
   *  `widgets` install property, only with consent. Never throws: the widget's data comes first. */
  widgetShown(id: string) {
    try {
      if (!analyticsConsent(this.homey)) return;
      const {save, changed} = noteShown(this.homey.settings.get(SHOWN_SETTING), id, Date.now());
      if (save) this.homey.settings.set(SHOWN_SETTING, save);
      if (changed)
        for (const driver of Object.values(this.homey.drivers.getDrivers()) as any[]) driver.syncInstallProfile?.();
    } catch (error) {
      this.error('Noting a shown widget failed:', error);
    }
  }

  /** For widgets/overview/api.js. Answers a problem with a line, like the others. */
  overviewWidget(id: unknown) {
    const line = (key: string) => ({title: '', tiles: [], facts: [], empty: this.homey.__(key)});
    const devices = this.mainDevices();
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices[0]);
    if (!device && process.uptime() < 120) return {title: '', tiles: [], facts: [], loading: true};
    if (!device) return line('autopilot.energy.pick');
    try {
      return device.overviewWidget();
    } catch (error) {
      this.error('Overview widget:', error);
      return line('autopilot.widget.error');
    }
  }

  /** The Plan vs actual widget (widgets/cost_check): its picker offers each pump by its Main
   *  device, and the card shows that pump's Heating and Hot water together. */
  private registerCostCheckWidget() {
    const widget = (this.homey as any).dashboards?.getWidget?.('cost_check');
    widget?.registerSettingAutocompleteListener('device', async (query: string) => this.mainDevices()
      .map((d) => ({id: String(d.getData().id), name: d.getName()}))
      .filter((d) => !query || d.name.toLowerCase().includes(query.toLowerCase())));
  }

  /** For widgets/cost_check/api.js. Any device of the pump answers for the whole pump. Answers a
   *  problem with a line, like the others. */
  costCheckWidget(id: unknown) {
    const line = (key: string) => ({title: '', empty: this.homey.__(key)});
    const devices = [...this.mainDevices(), ...this.autopilotDevices()];
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices[0]);
    if (!device && process.uptime() < 120) return {title: '', loading: true, empty: this.homey.__('autopilot.widget.starting_app')};
    if (!device) return line('autopilot.cost_check.pick');
    try {
      return device.costCheckWidget();
    } catch (error) {
      this.error('Plan vs actual widget:', error);
      return line('autopilot.widget.error');
    }
  }

  /** For widgets/energy/api.js. Answers a problem with a line, like the others. */
  energyWidget(id: unknown) {
    const line = (key: string) => ({title: '', empty: this.homey.__(key)});
    const devices = this.mainDevices();
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices[0]);
    if (!device) return line('autopilot.energy.pick');
    try {
      return device.energyWidget();
    } catch (error) {
      this.error('Energy today widget:', error);
      return line('autopilot.widget.error');
    }
  }

  /** The savings widgets: Heating savings (widgets/savings, its id kept from when one widget did
   *  both) and Hot water savings (widgets/savings_hotwater). Each picker offers its own devices. */
  private registerSavingsWidgets() {
    for (const [id, role] of [['savings', 'heating'], ['savings_hotwater', 'hotwater']] as const) {
      const widget = (this.homey as any).dashboards?.getWidget?.(id);
      widget?.registerSettingAutocompleteListener('device', async (query: string) => this.autopilotDevices()
        .filter((d) => d.role === role)
        .map((d) => ({id: String(d.getData().id), name: d.getName()}))
        .filter((d) => !query || d.name.toLowerCase().includes(query.toLowerCase())));
    }
  }

  /** For the two savings widgets' api.js. A card set to a device shows that device, whatever its role, so
   *  a Heating savings card added before the split and set to Hot water keeps working. With no
   *  device picked: the first of `role`. Answers a problem with a line, like the Autopilot widget. */
  savingsWidget(id: unknown, role: 'heating' | 'hotwater' = 'heating') {
    const line = (key: string) => ({title: '', empty: this.homey.__(key)});
    const devices = this.autopilotDevices();
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices.find((d) => d.role === role));
    // Right after a start the devices are not up yet: a card asking then gets "starting", not "pick".
    if (!device && process.uptime() < 120) return {title: '', loading: true, status: this.homey.__('autopilot.widget.starting_title'),
      reason: this.homey.__('autopilot.savings.loading')};
    if (!device) return line(`autopilot.savings.pick_${role}`);
    try {
      return device.savingsWidget();
    } catch (error) {
      this.error('Savings widget:', error);
      return line('autopilot.widget.error');
    }
  }

  /** For widgets/hotwater_use/api.js. Answers a problem with a line, like the Autopilot widget. */
  /** The Day plan widget (widgets/day_plan): one per pump, so its picker offers the Main devices. */
  private registerDayPlanWidget() {
    const widget = (this.homey as any).dashboards?.getWidget?.('day_plan');
    widget?.registerSettingAutocompleteListener('device', async (query: string) => this.mainDevices()
      .map((d) => ({id: String(d.getData().id), name: d.getName()}))
      .filter((d) => !query || d.name.toLowerCase().includes(query.toLowerCase())));
  }

  /** For widgets/day_plan/api.js. Like the others, a problem comes back as a translated line. */
  dayPlanWidget(id: unknown) {
    const line = (key: string) => ({title: '', chips: [], prices: [], ticks: [], lanes: {}, legend: {}, empty: this.homey.__(key)});
    const devices = this.mainDevices();
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices[0]);
    if (!device && process.uptime() < 120) return {title: '', chips: [], prices: [], ticks: [], lanes: {}, legend: {}, loading: true,
      status: this.homey.__('autopilot.widget.starting_title')};
    if (!device) return line('autopilot.day_plan.pick');
    try {
      return device.dayPlanWidget();
    } catch (error) {
      this.error('Day plan widget:', error);
      return line('autopilot.widget.error');
    }
  }

  hotwaterUseWidget(id: unknown) {
    const line = (key: string) => ({title: '', empty: this.homey.__(key)});
    const devices = this.autopilotDevices().filter((d) => d.role === 'hotwater');
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices[0]);
    if (!device) return line('autopilot.hotwater_use.pick');
    try {
      return device.hotwaterUseWidget();
    } catch (error) {
      this.error('Hot water use widget:', error);
      return line('autopilot.widget.error');
    }
  }

  /** For widgets/hotwater_tank/api.js. Answers a problem with a line, like the others. */
  hotwaterTankWidget(id: unknown) {
    const line = (key: string) => ({title: '', empty: this.homey.__(key)});
    const devices = this.autopilotDevices().filter((d) => d.role === 'hotwater');
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices[0]);
    if (!device) return line('autopilot.tank.pick');
    try {
      return device.hotwaterTankWidget();
    } catch (error) {
      this.error('Hot water tank widget:', error);
      return line('autopilot.widget.error');
    }
  }

  /** The Getting started widget (widgets/getting_started): Autopilot heating's first weeks, by
   *  Heating device. */
  private registerGettingStartedWidget() {
    const widget = (this.homey as any).dashboards?.getWidget?.('getting_started');
    widget?.registerSettingAutocompleteListener('device', async (query: string) => this.autopilotDevices()
      .filter((d) => d.role === 'heating')
      .map((d) => ({id: String(d.getData().id), name: d.getName()}))
      .filter((d) => !query || d.name.toLowerCase().includes(query.toLowerCase())));
  }

  /** For widgets/getting_started/api.js. Answers a problem with a line, like the others. */
  gettingStartedWidget(id: unknown) {
    const line = (key: string) => ({title: '', empty: this.homey.__(key)});
    const devices = this.autopilotDevices().filter((d) => d.role === 'heating');
    const device = devices.find((d) => String(d.getData().id) === String(id)) ?? (id ? undefined : devices[0]);
    if (!device && process.uptime() < 120) return {title: '', loading: true, empty: this.homey.__('autopilot.widget.starting_app')};
    if (!device) return line('autopilot.settle_widget.pick');
    try {
      return device.settleWidget();
    } catch (error) {
      this.error('Getting started widget:', error);
      return line('autopilot.widget.error');
    }
  }

  // ---- Carnot API v1 (api.ts, lib/carnot.ts): the companion web app's own routes ----

  /** Every device of every pump, by pump host (the address setting). */
  private pumps(): Map<string, any[]> {
    const out = new Map<string, any[]>();
    for (const d of Object.values(this.homey.drivers.getDrivers()).flatMap((driver: any) => driver.getDevices() as any[])) {
      const host = String(d.getSettings?.().address ?? '');
      if (!host) continue;
      out.set(host, [...out.get(host) ?? [], d]);
    }
    return out;
  }

  /** One pump's devices by role: `pump` names its host, the first pump when left out. */
  private carnotPump(pump: unknown): {host: string; by: (role: string) => any} {
    const pumps = this.pumps();
    if (!pumps.size && process.uptime() < STARTING_S) throw new CarnotError('starting', 'the app is starting, try again shortly');
    const host = pump === undefined || pump === '' ? [...pumps.keys()][0] : String(pump);
    const devices = host === undefined ? undefined : pumps.get(host);
    if (!devices) throw new CarnotError('not_found', 'no such heat pump', 'pump');
    return {host, by: (role) => devices.find((d) => d.role === role)};
  }

  private carnotNeed(device: any, what: string): any {
    if (!device) throw new CarnotError('unavailable', `${what} is not paired on this heat pump`);
    return device;
  }

  /** The home's Away, as Main's switch and the Flow cards hold it. */
  private carnotAway(heating: any) {
    const on = awayOn(readDayType(this.homey.settings.get(DAY_TYPE_SETTING)));
    const until = on ? readAwayUntil(this.homey.settings.get(AWAY_UNTIL_SETTING)) : undefined;
    return {on, until: until ?? null, temperature: heating ? heating.carnotAwayTemperature() : AWAY_DEFAULT_C};
  }

  private carnotSettings(heating: any, hotwater: any) {
    return {
      // `ranges`: how far indoor may move under each range (°C), the live limits themselves, so
      // Carnot never carries its own copy of them.
      heating: heating ? {range: heating.heatingRange(), ranges: rangeBands(), setpoint: Number(heating.getCapabilityValue('target_temperature')), sensors: []} : null,
      hotwater: hotwater ? {reserve: hotwater.reserveLitres(), maxC: null} : null,
      away: {defaultTemperature: heating ? heating.carnotAwayTemperature() : AWAY_DEFAULT_C},
    };
  }

  /** One Carnot route. Throws `CarnotError` (code first in the message) for Homey to answer 500. */
  async carnot(route: string, query: Record<string, unknown> = {}, body?: unknown) {
    const now = Date.now();
    // Writes reach the pump, and the pump or a device can refuse for a reason the owner can act on
    // ("Room-sensor control is off"): that reason goes back as `unavailable`, not a bare failure.
    if (route === 'settings/write' || route === 'away' || route === 'hotwater/boost') {
      try { return await this.carnotRoute(route, query, body, now); } catch (e) {
        if (e instanceof CarnotError) throw e;
        throw new CarnotError('unavailable', e instanceof Error ? e.message : String(e));
      }
    }
    return this.carnotRoute(route, query, body, now);
  }

  private async carnotRoute(route: string, query: Record<string, unknown>, body: unknown, now: number) {
    if (route === 'meta') {
      // Before the devices are up, an answer would say "no heat pump" and Carnot would keep it.
      if (!this.pumps().size && process.uptime() < STARTING_S) throw new CarnotError('starting', 'the app is starting, try again shortly');
      const timezone = this.homey.clock.getTimezone();
      const pumps = [...this.pumps()].map(([host, devices]) => {
        const by = (role: string) => devices.find((d) => d.role === role);
        return {pump: host, model: String(devices[0]?.getSettings?.().heatpump_type ?? ''),
          functions: devices.map((d) => d.role),
          autopilot: {...by('heating') ? {heating: by('heating').smartMode()} : {}, ...by('hotwater') ? {hotwater: by('hotwater').smartMode()} : {}}};
      });
      const ledger = [...this.pumps().values()].flat().find((d) => d.role === 'heating' || d.role === 'hotwater');
      return {api: API_VERSIONS, app: {version: appVersion()},
        homey: {name: '', language: this.homey.i18n.getLanguage(), timezone, currency: ledger?.carnotCurrency() ?? ''}, pumps};
    }
    const {by} = this.carnotPump(query.pump);
    const heating = by('heating'), hotwater = by('hotwater');
    switch (route) {
      case 'status': {
        const prices = heating?.carnotPrices() ?? [];
        return fresh({
          heating: heating ? heating.carnotHeating(now) : null,
          hotwater: hotwater ? hotwater.carnotHotwater(now) : null,
          away: this.carnotAway(heating),
          price: priceSummary(prices.length ? prices : hotwater?.carnotHotwaterPrices(now) ?? [], now),
        }, now);
      }
      case 'plan': {
        const h = this.carnotNeed(heating, 'Heating');
        const water = hotwater?.carnotCharges(now) ?? {charges: []};
        const plan = h.carnotPlan(now, water.charges, water.pricesUntil);
        if (!plan) throw new CarnotError('unavailable', 'Autopilot heating has no plan yet');
        return fresh(plan, now);
      }
      case 'history/month':
        // Heating's savings, or hot water's on a pump without Heating.
      {
        const month = readDateQuery(query.month, 'month');
        const payload = this.carnotNeed(heating ?? hotwater, 'Heating or Hot water').carnotMonth(month);
        // The findings need Heating's history and sensors; a pump without Heating has none.
        const findings = heating ? await heating.carnotMonthFindings(month, now, by('main')?.getData?.().id) : {hotwater: null, coolestRoom: null};
        return fresh({...payload, ...findings}, now);
      }
      case 'insights':
      {
        const h = this.carnotNeed(heating, 'Heating');
        return fresh(await h.carnotInsights(readInsightsWindow(query, now, h.carnotSeasonStart(now)), now, by('main')?.getData?.().id), now);
      }
      case 'history/day':
        return fresh(this.carnotNeed(heating, 'Heating').carnotDay(readDateQuery(query.date, 'date')), now);
      case 'settings':
        return this.carnotSettings(heating, hotwater);
      case 'settings/write': {
        const patch = readSettingsPatch(body, {setpoint: heating?.carnotSetpointLimits() ?? {min: 5, max: 30},
          reserveMax: hotwater?.carnotReserveMax() ?? 0});
        // Every device a field needs, before anything is written.
        if (patch.heating || patch.away) this.carnotNeed(heating, 'Heating');
        if (patch.hotwater) this.carnotNeed(hotwater, 'Hot water');
        if (patch.away?.defaultTemperature !== undefined && !heating.carnotHasAwayTemperature())
          throw new CarnotError('unavailable', 'the Away temperature needs Autopilot heating');
        // While Away holds the thermostat at the Away temperature, a setpoint written now would
        // heat the empty house and be overwritten when Away ends (`applyAway` restores the kept one).
        if (patch.heating?.setpoint !== undefined && heating.getStoreValue('autopilotHome') != null)
          throw new CarnotError('unavailable', 'Away holds the thermostat until you are back.', 'heating.setpoint');
        if (patch.heating?.range !== undefined) await heating.setAutopilotProfile(patch.heating.range);
        if (patch.heating?.setpoint !== undefined) await heating.carnotSetSetpoint(patch.heating.setpoint);
        if (patch.hotwater?.reserve !== undefined) await hotwater.setReserve(patch.hotwater.reserve);
        if (patch.away?.defaultTemperature !== undefined) await heating.carnotSetAwayTemperature(patch.away.defaultTemperature);
        return this.carnotSettings(heating, hotwater);
      }
      case 'away': {
        const request = readAwayRequest(body, now);
        const main = by('main') ?? heating ?? hotwater;
        const driver = this.carnotNeed(main, 'Main')?.driver;
        if (!request.on) {
          await driver.setAway(false, undefined, 'device');
          return this.carnotAway(heating);
        }
        // The trip's temperature first, so the thermostat goes straight to it. Without Autopilot
        // heating there is no Away temperature: Away is hot water's alone, and the temperature moot.
        if (request.temperature !== undefined && heating?.carnotHasAwayTemperature()) await heating.carnotSetAwayTemperature(request.temperature);
        const kept = this.carnotAway(heating);
        const until = request.until === undefined ? (kept.on ? kept.until : null) : request.until;
        await driver.setAway(true, until ?? undefined, 'device');
        return this.carnotAway(heating);
      }
      case 'hotwater/boost': {
        const request = readBoostRequest(body);
        const water = this.carnotNeed(hotwater, 'Hot water');
        await water.carnotBoost(request.on);
        return water.carnotHotwater(Date.now());
      }
      default:
        throw new CarnotError('not_found', `no route ${route}`);
    }
  }

}

module.exports = NibeApp;
