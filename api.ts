/** The app's Web API: Carnot's routes (below), and one read-only endpoint that returns exactly what a dashboard widget is sent,
 *  so the maintainer (or Claude) can check a widget against live data without a phone:
 *  GET /api/app/com.nibe.local/widget/<savings|savings_hotwater|autopilot|hotwater_use|hotwater_tank|energy|cost_check|day_plan|overview|crashes>?device=<data id>.
 *  It needs an owner's token like any app endpoint, and writes nothing. */
module.exports = {
  async getWidgetData({homey, params, query}: {homey: any; params: {id: string}; query: {device?: string}}) {
    const app = homey.app;
    switch (params.id) {
      case 'savings': return app.savingsWidget(query.device, 'heating');
      case 'savings_hotwater': return app.savingsWidget(query.device, 'hotwater');
      case 'autopilot': return app.autopilotWidget(query.device);
      case 'hotwater_use': return app.hotwaterUseWidget(query.device);
      case 'hotwater_tank': return app.hotwaterTankWidget(query.device);
      case 'energy': return app.energyWidget(query.device);
      case 'cost_check': return app.costCheckWidget(query.device);
      case 'day_plan': return app.dayPlanWidget(query.device);
      case 'overview': return app.overviewWidget(query.device);
      case 'getting_started': return app.gettingStartedWidget(query.device);
      case 'crashes': return app.crashJournal();
      default: throw new Error(`No widget ${params.id}`);
    }
  },

  // Carnot API v1 (lib/carnot.ts, app.ts `carnot`): the companion web app's routes. Not public:
  // Homey checks the owner's session, which needs `homey.app.control`.
  async carnotGet({homey, params, query}: {homey: any; params: {route: string}; query: Record<string, unknown>}) {
    if (!['meta', 'status', 'plan', 'settings', 'insights'].includes(params.route)) throw new Error(`not_found: no route ${params.route}`);
    return homey.app.carnot(params.route, query);
  },
  async carnotHistory({homey, params, query}: {homey: any; params: {kind: string}; query: Record<string, unknown>}) {
    if (params.kind !== 'month' && params.kind !== 'day') throw new Error(`not_found: no route history/${params.kind}`);
    return homey.app.carnot(`history/${params.kind}`, query);
  },
  async carnotSettings({homey, query, body}: {homey: any; query: Record<string, unknown>; body: unknown}) {
    return homey.app.carnot('settings/write', query, body);
  },
  async carnotAway({homey, query, body}: {homey: any; query: Record<string, unknown>; body: unknown}) {
    return homey.app.carnot('away', query, body);
  },
  async carnotBoost({homey, query, body}: {homey: any; query: Record<string, unknown>; body: unknown}) {
    return homey.app.carnot('hotwater/boost', query, body);
  },
};
