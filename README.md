# Nibe Live

**Control your NIBE heat pump from [Homey](https://homey.app/) over your local network.**

Add Heating, Hot water, Pool, Cooling or Solar as separate devices. You can boost hot water
without changing the room temperature, see which function used the most electricity and build
Flows for each one. Main shows what the heat pump is doing and any alarms it reports.

Nibe Live connects directly to S-series heat pumps over Modbus TCP. Local readings and controls
work without a myUplink account. Online features such as price updates and weather forecasts
need their own data connections. [F-series support](#f-series-testing) through a gateway is experimental.

[Get started](#getting-started) · [Choose a Smart mode](#shift-usage-to-cheaper-hours) · [FAQ](docs/FAQ.md)

> Forked from [Jan Sparud's NIBE S-series app](https://github.com/sparud/net.sparud.nibe_s), reworked into a
> local, multi-device app with per-function energy tracking, COP, alarms in plain language, and broad
> S-series coverage.

---

## Why one pump becomes several devices

Choose the devices you need during pairing. Each has its own controls and Flow cards.

| Device | What it's for |
| --- | --- |
| **Main** | Operating mode, alarms, diagnostics, total energy, overall efficiency and the main Smart Price Adaption switch. Ventilation controls appear here if fitted. |
| **Heating** | Indoor temperature and thermostat in Homey’s Climate view, heating curve, supply temperatures and outdoor limits. |
| **Hot water** | Demand mode, start and stop temperatures, periodic heating and **More hot water** for a one-time boost. |
| **Pool** | A thermostat for pool water, if you have the POOL 40 accessory. |
| **Cooling** | Cooling permit and the outdoor temperature that starts it. |
| **Solar** | If you have the EME 20 accessory: what your panels are making, reported to Homey's Energy tab as **production**. |

Energy, efficiency and Smart Price Adaption controls depend on the readings your model reports.
To add another device later, run pairing again. To change the features on an existing device,
open it and choose **Repair**. Review any removals before saving. Removing a reading also removes
its Insights history.

## Let your rooms guide the heating

Use one Homey sensor or average several rooms. Each sensor counts equally.

The steps below are for heating controlled by the heat pump. **If you use Autopilot**, choose the
sensors in Heating setup and leave room-sensor control off on the heat pump. Autopilot uses indoor
readings to plan heating and sends an outdoor temperature through BT1.

### Set up your heating sensors

1. Open your **Heating** device, choose **Repair**, and open **Heating setup** from Device setup.
2. Choose **Use your heat pump’s own temperature sensor** to keep a detected pump source, or
   **Use your own Homey temperature sensors** to supply temperatures from Homey.
3. For Homey sensors, search by name, room or device type, or choose **Show all sensors**.
   Rooms follow Homey's order. Select one sensor or several, then review their readings and the
   combined temperature. Every selected sensor has equal influence.
4. Follow **Set up your heat pump**: enable external BT50, assign it to your intended heating zone,
   and select it to control heating. The screen shows the relevant pump menus.
5. Confirm the zone selection and press **Verify settings**. This starts regular temperature updates
   and checks that the pump's BT50 reading matches. A successful check confirms receipt; the zone
   assignment is the setting you confirm on the pump.
6. Continue back to Device setup and press **Save changes**. The activated temperature feed keeps
   running after you close Repair.

When adding a new Heating device, pairing can save your sensor choices. Finish activation in
**Repair** once the device has been created. You can also return to Repair to change sensors.

This needs a heat pump and firmware that support external BT50, and Homey and every selected sensor
must keep reporting. See the [sensor FAQ](docs/FAQ.md#homey-temperature-sensors) for which models
are confirmed, permissions, missing readings and returning to your own sensor.

In **Hot water → Repair → Hot water setup**, choose your tank or enter its capacity. You can skip
the estimate if Autopilot is off. Autopilot needs the tank size to plan in litres.

### Wireless room sensors and zones

With NIBE wireless room sensors, the Heating thermostat can show one sensor's temperature instead of
the pump's average. The pump doesn't name its sensors, so Heating setup lists each one with its
current reading: pick the one that matches the room.

Room units and wireless room sensors can also be added as their own devices, with temperature and
humidity, in the room they are in: **Add device → Nibe Live → Room sensor**, once your heat pump is
added. A sensor that shows on your Heating device today moves to its new device when the app
restarts.

On a pump with more than one zone, Heating setup first asks which zone the thermostat sets. Pick the
zone whose room sensor controls the heating (menu 1.3.3). Run **Repair** on the Heating device to set
up either one.

### Set outdoor temperature (BT1)

The Heating device's **Set outdoor temperature (BT1)** Flow action only takes effect when
**external BT1 input is enabled on the heat pump**. Enabling Modbus alone is not enough.

On the pump:

1. Open menu **7.5.9 — Modbus TCP/IP** and enable Modbus TCP/IP.
2. Open submenu **7.5.9.2 — External sensor inputs** and enable **Outdoor temperature (BT1)**.
3. Run the Flow action and check that the pump's outdoor-temperature reading reflects the supplied value.

Menu labels can vary by model, language and firmware. NIBE documents external-sensor support
from firmware 2.21.12; see the [NIBE Modbus manual](https://headless.nibe.eu/download/18.3bd9d98318c457ffd811678/1703680919076/M12676EN2.pdf).

The card sends a single reading. It does not start the automatic 30-second feed used for indoor
BT50 sensors. See [external temperatures](docs/external-sensors.md) for refresh and fallback limitations.

## Understand your energy figures

Homey’s Energy tab shows separate meters for the devices you add.

- **Energy used** estimates how much electricity went to each function based on what the
  heat pump was doing. Main includes standby use and functions without their own device.
- **Energy delivered** comes from the heat pump’s own counters where available.
- **COP** compares energy delivered with electricity used over the last 30 days. A COP of 3
  means the heat pump delivered 3 kWh of heat for each 1 kWh of electricity it used.

Use **Total COP** on Main for the whole heat pump. Give new devices a few days to collect
readings before comparing them. See [how energy is split](docs/energy-attribution.md) for
the calculation and its limits.

## Shift usage to cheaper hours

Open **Heating → Repair → Heating setup** or **Hot water → Repair → Hot water setup**.
Choose **Smart mode** separately for each function.

- **Autopilot** uses prices from Homey Energy. For heating, choose a comfort range, check the
  temperature sources and decide who can adjust the heating curve. **Example day** lets you
  compare the ranges without changing settings. For hot water, choose your tank, household
  routine and comfort level. [See the setup FAQ](docs/FAQ.md#autopilot).
- **Smart Price Adaption** runs on the heat pump and gets prices through myUplink. The table
  below shows how strongly price can influence each function on supported models.
- **Off** leaves the function on its usual heat pump settings. Turning Smart mode off is
  different from turning off heating or hot water on the device.

In Repair, **Verify and start Autopilot** and **Turn on Autopilot** take effect immediately.
During pairing, checking BT1 sends a reading and may temporarily affect price planning.
Autopilot starts when the device is added.

| | On/off | How strongly the price may move it |
| --- | --- | --- |
| **Heating** | yes | 1–10 |
| **Hot water** | yes | 1–4 |
| **Pool** | follows the master | 0–10 (0 = not at all) |
| **Cooling** | yes | 0–10 |

The main Smart Price Adaption switch on Main applies to all functions using that planner.
Pool follows the main switch. You can also adjust the available controls in Flows.

### Choose a dashboard widget

Start with **Heat pump** for alerts, indoor temperature, hot water and today's spend.
Add **Autopilot plan** to see when heating eases off, or **Hot water** to see how much
is left and when it will heat again. Tap **Tank and usage today** for the charts.

**Savings** compares this month's recorded costs with an estimate based on your earlier
routine. Choose Main for heating and hot water together, or pick one function.
[How the estimate works](docs/FAQ.md#how-does-the-savings-widget-work)

## Understand alarms and changes

**Alarm details.** The pump reports faults as a bare code like `438`. The app ships NIBE's own
database of all 467 S-series codes, so you get *"438: Lost connection to wireless device"* — plus a Flow
trigger with the description as a tag, so a phone notification tells you what actually happened. NIBE's own
cause-and-action text is there too, in the app's **Alarms** page.

**Why the pump switched.** A Flow trigger fires whenever the pump changes what it's producing, and it
explains itself:

> The house fell behind on heat: degree minutes are down to −60, at or past the −60 threshold that starts the
> compressor. The supply line is 34.2 °C against a calculated 35.1 °C.

> Hot water ran down to 43.6 °C, reaching the 44.0 °C start point for Medium demand.

Nibe Live infers the likely reason from the readings available at the time. The heat pump
doesn’t report a reason directly.

## Getting started

For an S-series heat pump, connect Homey Pro and the heat pump to the same network.
On the heat pump, turn on **Modbus TCP/IP** in menu **7.5.9**.

1. In Homey, choose **Add device → Nibe Live → NIBE S-series**.
2. Check the heat pump software and follow the prompts to back up your settings if you wish.
3. Choose the heat pump Homey finds or enter its IP address.
4. Allow about 30 seconds for detection. Review the selected devices and their features.
5. Complete **Device setup**. Check **What gets added**, then tap **Add selected devices**.

Run pairing again any time to add more devices for the same pump. **[docs/pairing.md](docs/pairing.md)** has
the flow as a diagram and explains what detection decides.

## Automating it

Open a device in Homey to find its Flow cards. Use a trigger to respond to an alarm or a change
in operating mode, a condition to check a reading, or an action to adjust a setting.

## Good to know

- **Check what a switch controls.** Turning off the Hot water device blocks automatic heating
  and manual boosts. Main shows the operating mode and has no whole-pump power switch.
- **Hot water has three temperature pairs**, one per demand mode (Small / Medium / Large). Editing the Medium
  pair does nothing while you're in Small.
- **The pump refuses writes to a feature it has switched off.** Turn "Allow hot water" off and the pump
  rejects the demand-mode and boost registers outright ("Illegal Function") rather than ignoring them — so a
  Flow that sets one will report an error. The same goes for price adaption: its per-function influence is
  only writable while that function's adaption is switched on.
- **Insights only charts what moves.** Settings you choose — the supply temperature limits, the hot water
  start and stop points, the degree-minute thresholds — sit on the device and stay adjustable, but draw no
  graph. Use Insights for readings that vary over time.
- **Pair every function you want metered.** If you skip the Hot water device, the energy the pump spends on
  hot water lands on Main instead. The app logs a warning when that happens.
- **Energy counts from when you added the device**, so the numbers reconcile with each other rather than
  matching myUplink's lifetime totals.
- **The pump accepts one Modbus connection at a time.** Don't point another integration at it simultaneously.
- **Changing settings changes a live heating system.** Same settings myUplink gives you, but automate with
  care. Provided as-is, no warranty.

**Comparing with myUplink?** Check that both readings cover the same period. The
[FAQ](docs/FAQ.md) explains energy totals, blank COP figures and differences in timing.

## Which pumps

The S-series driver covers models including S1155/S1255, S1156/S1256, S2125, S320/S325,
S330/S332 and S735. Features vary by model, accessories and software.

**Allow hot water** is unavailable over Modbus on S2125, S320/S325, S330/S332 and S735.
Several models omit the delivered-energy counters for pool or cooling, so the corresponding
device can’t show COP.

## Something looks empty?

Open **Repair** on the device to check which readings your heat pump reports. If you still
expect a missing reading, enable **Debug logging** under **Advanced** in device settings
before collecting logs for support.

## Documentation

| | |
| --- | --- |
| [docs/FAQ.md](docs/FAQ.md) | Common questions — myUplink differences, blank COP, write errors |
| [docs/pairing.md](docs/pairing.md) | Pairing and detection, with diagrams |
| [docs/energy-attribution.md](docs/energy-attribution.md) | How a watt gets assigned to a device, and how accurate it is |
| [docs/hot-water-estimate.md](docs/hot-water-estimate.md) | How litres of hot water are estimated, and why the tank size is asked for |
| [docs/engineering.md](docs/engineering.md) | Alarm database, S-series coverage, diagnostics |
| [docs/analytics.md](docs/analytics.md) | Anonymous usage data — what is collected, what never is, and how to turn it off |
| [docs/releases.md](docs/releases.md) | Full engineering changelog, newest first |

**Support:** the [Homey Community thread](https://community.homey.app/t/app-pro-nibe-live-local-nibe-control-split-into-the-devices-you-actually-automate/157330)
· **Bugs:** [GitHub issues](https://github.com/lovethyresson/com.nibe.local/issues)

## Credits

- Original app: [Jan Sparud](https://github.com/sparud).
- Local multi-device rework, per-function energy, delivered-energy/COP, Solar device and S-series coverage:
  Love Thyresson.
- [Henrik Aldermo (halderex)](https://github.com/halderex) — independent verification of the per-function
  energy log on a NIBE S735 (against myUplink on the same hardware), which corrected our reading of both
  standby attribution and the lifetime counters' timing; and the register-fallback mechanism behind
  [alternate address resolution](docs/pairing.md), found via a room-temperature sensor that reads at an
  undocumented address on the S735.
- Register definitions cross-checked against [yozik04/nibe](https://github.com/yozik04/nibe)
  (GPL-3.0), a per-model Modbus register library for NIBE heat pumps — used as a reference
  to verify addresses, scales and ranges across the S-series; no code is bundled from it.
- Alarm-code descriptions generated from NIBE's own alarm-code database (nibe.eu/sv-se/support/larmkoder),
  which is the only source that maps the alarm register's numbers to text.

Not affiliated with or endorsed by NIBE Energy Systems.


### F-series testing

F-series support is experimental and connects through a compatible local Modbus gateway.
For responsive energy allocation, put the important readings in the pump's `LOG.SET` file;
other parameters are read individually at a lower frequency. See the
[recommended F730 baseline and gateway behavior](docs/f-series.md#logset-and-slow-reads).
Available features are detected automatically. Heating shows curve controls when room
regulation is not in use; a working indoor sensor with room regulation enabled adds the
thermostat view. Control writes require a gateway that supports them.

Energy allocation estimates compressor and immersion-heater consumption. Fans, circulation
pumps, controls and inverter losses are not accounted for, so Main can show zero despite
standby consumption. COP is experimental and depends on the pump's production readings;
compressor scaling still needs verification on real F-series installations.

[Setup and limitations](docs/f-series.md) · [First test checklist](docs/f-series-user-test.md)

## License

Licensed under the [GNU General Public License v3.0](LICENSE) (GPL-3.0-only).
See [NOTICE](NOTICE) for retained upstream attribution and third-party exclusions.
