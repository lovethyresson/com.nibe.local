# FAQ

Find answers about [pairing and connections](#setup-and-connectivity), [room sensors](#homey-temperature-sensors),
[Autopilot](#autopilot), [hot water](#hot-water), [efficiency](#cop) and [privacy](#privacy).
For the calculation behind each energy figure, see [energy attribution](energy-attribution.md).

## F-series (experimental)

### What does the F-series driver support?

Choose **NIBE F-series (experimental)** when you pair through a compatible Modbus gateway. Which
readings and controls you get depends on your heat pump, its accessories and whether the gateway
accepts changes. You can start testing with writing turned off on the gateway. LOG.SET should
include the energy readings you use most. Other readings update more slowly. See the
[F-series guide](f-series.md).

Splitting energy between functions is experimental. On an F730 the compressor power reading
moved, but its scale in watts isn't verified, and the produced-energy counters stayed at zero.
COP needs working production figures. Don't treat F-series energy figures as a verified meter.

## Heating cutoff

### Why is heating running when it is warmer outside than the heating-stop setting?

In Auto mode, your heat pump compares the heating-stop setting with the **average outdoor
temperature**. The current outdoor reading can be above the limit while the average is still below
it. For example, 16.8 °C outside with a 14.8 °C average doesn't reach a 15 °C heating stop. This
doesn't apply in Manual mode. Since 1.4.2, the app's explanation of what your heat pump is doing
uses the average too, and leaves out the heating-stop reason if that reading isn't available.

## Homey temperature sensors

### Can I use my own sensors instead of NIBE's room sensor?

Yes, if your heat pump and its software support an external room sensor (BT50). Open
**Heating → Repair → Heating setup** and choose **Use your own Homey temperature sensors**. Search by
sensor name, room or device type, or select **Show all sensors**. Rooms follow Homey's order. Choose
one sensor, or several for an equal average. With three sensors, each counts for a third. There are
no custom weights or floor groups.

The app accepts standard Homey temperature sensors that report in Celsius, including the
temperature on devices such as smoke alarms. It leaves out Nibe Live's own readings to avoid a loop.

### What do I change on my heat pump?

**If Autopilot controls heating**, leave room-sensor control off on your heat pump.
Follow the BT1 checks in Heating setup. If external BT50 is already active, Homey can keep
sending it room temperatures to prevent a sensor alarm.

**If your heat pump controls heating**, turn on external room sensor BT50 in menu **7.5.9.2**,
assign BT50 to the right zone in the room sensor and zone settings (**1.3.3 / 1.3.4**), and select
it to control heating. Replace the previous controlling sensor if that's what you want. Menus and
support vary by model and software. BT50 updates were verified to take effect on an S1155-16. The
temperature is sent again every 30 seconds, even when it hasn't changed.

Use **Verify settings** in Repair to start sending and check the BT50 reading on your heat pump.
This confirms that your heat pump receives the temperature. It can't show which zone your heat
pump uses for control. Pairing saves your room sensor choice without starting the BT50 feed. Finish the setup in
Repair when you're at your heat pump.

### Does this replace my thermostat or Smart Price Adaption?

No. The app sends the measured indoor temperature. Your heat pump still controls heating with its
own target temperature and Smart Price Adaption settings. BT50 and the zone's average temperature
can differ if your heat pump combines BT50 with other room sensors.

## Autopilot

### How does the Savings widget work?

Homey Energy supplies the prices. The heat pump's meter supplies the electricity use.
The estimate compares the same dates at those prices with your earlier routine.
Heating holds kWh constant, so you see the effect of timing. It cannot tell you whether
preheating increased overall consumption. Hot water holds estimated litres constant,
using your previous electricity per litre. A higher cost appears as **more**.

We need at least three earlier days and 14 qualifying days with Autopilot across months.
Days count after setup when Autopilot ran for at least 80% of the day. We skip the
switch-on date, known meter gaps, nonpositive daily average prices, and water boosts.
Water also needs a known boost status and an estimate of litres used. Main compares
only days that qualify for both functions. Pick Heating or Hot water separately if only
one has a usable history.

The bars cover the same qualifying days. Recorded spending includes other days too,
including any partial readings. Without an earlier reference, you can still see the
price paid per kWh and the daily average weighted by use. We withhold the estimate
when a separate heating model points the other way across at least 14 matching days.
An apparent reduction above 30% prompts a settings check before you rely on it.
This comparison covers the selected functions. Your electricity bill also covers other
devices and may include other charges.

### Can I try the comfort ranges before I start?

Yes. Open **Heating → Repair → Heating setup**, choose **Autopilot** and open **Example day**.
Switch between **Prioritize comfort**, **Balanced** and **Prioritize savings**. The chart uses
sample prices and temperatures. Go back to leave the example without changing the heat pump.

### When do changes take effect?

During pairing, **Check the heat pump** sends an outdoor temperature to BT1. This can temporarily
affect price planning. Autopilot starts when you add the device.

In Repair, **Verify and start Autopilot** starts heating control and **Turn on Autopilot** starts
hot water control. On later visits, tap the row you want to change. **Save** applies that setting
straight away. Closing Repair won’t undo it.

### Does Autopilot follow my thermostat?

Yes. Your thermostat sets the target. Autopilot reads the indoor temperature and adjusts the
outdoor temperature sent to BT1 to guide heating. Your comfort range tells it how far to plan
above or below the target. The actual temperature may vary, especially during the first week.

To pause temperature control and price shifting, choose **Off (no shift)** under **Comfort range**
on the Heating device. To stop Autopilot, change **Smart mode** in Heating setup and follow the
instructions for turning off external BT1 on your heat pump.

### How long does Autopilot heating learn before it starts?

It needs five days of usable readings. If Insights already has enough history, it can finish
learning in as little as three days. Gaps in the readings can extend the wait. Autopilot checks
how closely it predicts indoor temperature six hours ahead and whether the estimates for your
home have stayed stable for three days.

### Why is my house below my temperature in the first week?

Your heating curve may leave your home a little cooler or warmer than the thermostat setting
as Autopilot takes over. A home with concrete floors or thick walls may take longer to adjust.

Add **Autopilot Setup** to your Homey dashboard. The widget shows what Autopilot is learning,
how yesterday’s average compares with your target and whether you need to adjust the curve.
The estimated finish date can move. Check the Timeline for progress updates.

### Will Autopilot change my heating curve?

You decide who changes the **curve offset** in menu **1.1.1**. The offset moves the whole
heating curve up or down. Autopilot leaves the slope in menu **1.30.1** alone.

- **I'll do it myself** leaves the adjustment to you. Look for advice in the Timeline.
- **Set it for me** appears when there’s already a recommendation. Review the proposed offset
  before starting. This first adjustment can be larger than three steps.
- **Adjust it for me** lets Autopilot adjust the offset after learning, by up to three steps
  at a time. Open Heating setup to undo the latest automatic change while it’s still in effect.

## Sensors and zones

### Why does the app need permission to access other Homey devices?

It uses Homey's API permission to find temperature sensors, show their rooms, and read their
values and update times. The permission covers more than temperatures, but this feature uses it to
read sensors and rooms. It doesn't change those devices. Sensor names, room names and readings
aren't sent as anonymous usage data.

### What happens if a sensor stops reporting?

The app sends the latest temperature to BT50 every 30 seconds after each completed update, even
when the value hasn't changed. When a sensor last changed doesn't affect this, and an old reading
doesn't expire.

Every selected sensor must be available and have a valid temperature. If a sensor is missing,
unavailable or outside 5–40 °C, the app stops sending and tries again. If it keeps failing for 5
minutes, you get one warning on the Heating device and in the Timeline. The app doesn't drop a
room from the average on its own. Homey's availability status depends on the sensor's app. It
doesn't guarantee that a battery sensor is still reporting.

Once set up, sending continues after Repair closes and resumes after an app restart. If Homey or
the updates stop for long enough, your heat pump can raise a BT50 alarm. Don't assume it switches
back to its own sensor by itself.

### How do I go back to my heat pump's own sensor?

First, on your heat pump, make its own sensor the zone's controlling sensor again and turn off
external BT50. Then choose **Use your heat pump’s own temperature sensor** in Heating setup. The
app checks that external BT50 is off before it stops sending.

### Can the thermostat show one of my NIBE wireless room sensors?

Yes, since 1.5.0 on S-series. Open **Heating → Repair → Heating setup** and keep your heat pump's
own sensor. Each wireless sensor is listed with its current reading, next to your heat pump's
average. Your heat pump doesn't name the sensors, and their order matches neither the zone list nor
menu 5.4, so use the reading to tell them apart. To give a sensor its own
device, with humidity, see the next question.

### Can a room sensor be its own device, in the room where it is?

Yes, since 1.6.0 on S-series: **Add device → Nibe Live → Room sensor**, after your heat pump is
added. Each room unit or wireless room sensor that reports humidity is listed with its reading, and
each becomes a device with temperature and humidity that you place in its room. Sensors you picked to
show on the Heating device move to their new devices when the app restarts. Their history up to then
stays on Heating, and Flows that used them need the new device. The thermostat's own temperature on
Heating does not change.

### Where are the external supply and return temperatures (BT25, BT71)?

On the Heating device, as External supply (BT25) and External return (BT71), on S-series heat pumps that
have those sensors fitted. BT25 exists on the S1155/S1255, S1156/S1256 and SMO S40, and BT71 on the
S1155/S1255 and SMO S40. Most heat pumps have neither, so they are off until detection finds them: open
**Heating → Repair** and let it detect your heat pump. Each is ticked when its sensor reads a temperature.

### Can I see the supply air and outdoor air temperatures of my ERS (BT22, BT23)?

Yes, since 1.6.0, on the Main device as Supply air (BT22) and Outdoor air (BT23), next to Extract air
(BT20) and Exhaust air (BT21). They exist only with an ERS heat recovery unit, so they are off until
detection finds them: open **Main → Repair** and let it detect your heat pump. Confirmed on an S1155
with an ERS S10. The S735 keeps these sensors at other addresses and does not show them yet; a
diagnostic report from an S735 with Debug logging on tells us which.

### What else does the app show for an ERS?

Since 1.6.1, on Main: the live speed of both fans, Extract air fan (GQ2) and Supply air fan (GQ3), in
percent, and **Heat recovery**. Run **Main → Repair** to add the fan speeds. Heat recovery appears by
itself once Extract air (BT20), Supply air (BT22) and Outdoor air (BT23) are all on the device.

Heat recovery is how much of the temperature gap between outdoor air and the air leaving your rooms
the supply air has closed: (BT22 − BT23) / (BT20 − BT23). With 22 °C extract air, 8.8 °C outdoor air
and 20.8 °C supply air it reads 91 %. It shows no value while outdoor air is within 5 °C of the
extract air, where there is too little difference to measure. It reads near 0 % while the bypass is
open. Some ERS installations have no BT23, and then there is no figure.

Four settings are changed from Flow cards on Main and have no control on the device: **Night cooling start temperature**,
**Bypass cut-out temperature**, **Bypass during heating** and **Humidity set point**. Run
**Main → Repair** to add them. Repair ticks the first three where your heat pump has them. Tick
Humidity set point yourself if you have an HTS 40: the heat pump reports a set point whether or not
a humidity sensor is fitted, so the app cannot tell. The condition card **Heat recovery is less
than** lets a Flow react to a clogged filter or frost protection. It is also true while the bypass
is open, when the figure is near 0 %.

Fan speed per mode and the lowest extract air temperature are not in the app. The first is your
installer's ventilation adjustment and the second protects the heat exchanger from freezing.

### My heat pump has two zones. Which one does the thermostat set?

The one you choose. On heat pumps with two or more zones, Heating setup first asks which zone the
thermostat sets. Pick the zone whose room sensor controls the heating (menu 1.3.3). Before 1.5.0
the thermostat always set zone 1, which on some heat pumps only displays.

### What does Set outdoor temperature (BT1) do?

This Heating Flow card sends one outdoor temperature reading. It's separate from the indoor
temperature the app sends automatically. If the card succeeds, your heat pump accepted the value,
but that doesn't prove it uses it. Turn on Modbus TCP/IP in menu **7.5.9**, then turn on
**Outdoor temperature (BT1)** under **7.5.9.2 External sensor inputs**. Modbus alone isn't enough.
See the [README setup steps](../README.md#set-outdoor-temperature-bt1). What happens when the
readings stop isn't verified. Don't assume that stopping a Flow brings the wired sensor back.

## Hot water

### Which hot water comfort should I pick?

Choose **Hot water → Repair → Hot water setup → Comfort** while Autopilot is on.

| Choice | What happens if you use more water than usual |
| --- | --- |
| **Prioritize comfort** | Starts heating when hot water runs low, even during expensive hours. |
| **Balanced** | Heats more if Autopilot expects you’ll need it before the next planned heating. |
| **Prioritize savings** | Sticks to the plan. Turn on **More hot water** if you need extra. |

The first two use a 40 L threshold. Prioritize savings has no minimum. The threshold is part
of the comfort choice. It doesn’t guarantee that 40 L will always be available.

### Where did the hot water tank settings move?

Open **Hot water → Repair → Hot water setup** and choose your tank or enter its capacity.
You can skip the estimate when Autopilot is off. Autopilot needs a tank size to plan in litres.
To change the temperature of the cold water entering the tank, use **Incoming water** on
the Hot water device.

## Numbers that don't match myUplink or your heat pump

### Should the app agree with my heat pump's own display?

For temperatures, pressures, speeds, states and settings, yes, exactly. The app reads those
straight from your heat pump with no arithmetic. If one disagrees with the menu on your heat pump,
report it as a bug.

Energy and COP work differently. See below.

### Where did fan speed, fan mode and night cooling go?

To the **Nibe Main** device, since 1.4.7. Ventilation serves heating and hot water alike, so it's
on Main next to the other settings for the whole heat pump. Your on/off choice for ventilation
moved with it. Flows that used these cards on the Heating or Cooling device need the Main device
picked again. History from before the update stays on the old device.

### Can I change the fan mode from Homey?

Yes, since 1.6.0, on the S1155/S1255, S1156/S1256, S320/S325 and S735 with ventilation. The **Nibe
Main** device has a **Fan mode** control, and the **Set fan mode** Flow card does the same from a
Flow: Normal or Speed 1–4. Speed 1–4 goes back to Normal after the return time set on your heat
pump, as it does when you pick a speed on the heat pump itself.

### Do I need to update my heat pump's software?

Yes, before pairing if you can. Many readings the app uses only exist on recent software, and older
software has been seen counting several times too much delivered energy. One S1255 showed a hot
water COP near 9 until a software update, after which its counters matched the heat pump's own
hourly log within 1%. Updating later works too. Run **Repair** on each device afterwards so the
app checks what your heat pump now offers. The COP is a 30-day average, so readings from before the
update take a month to roll out.

### Why doesn't my energy total match myUplink?

Counters start at zero **when you add the device**, so everything reads "since you paired it".
That's what lets the figures on
each device add up to the same total. It also means the totals will never equal myUplink's
lifetime totals.

The *change* over a given period should agree. Compare a day or a week.

### My solar panels show up in the Energy tab but with no production figure

Fixed in **1.1.4**. The Solar device published its live output under a name only its own tile
could read, so Homey's Energy tab listed the device without a production value. The tile was
right. Update the app to fix it. You don't need to change anything on your heat pump or in the
device settings.

The solar energy total counts from when you added the device, like every other energy figure in
this app. Your heat pump's own lifetime total is still in myUplink and in its menus.

### Why does Main show so little energy used?

Main shows what's left over: standby draw, plus any function you haven't added a device for. Your
heat pump's full total is the sum across all your Nibe Live devices, which is what Homey's Energy tab
adds up.

On Main this figure is called **Idle energy**. On the other devices it's **Energy used**.

### How does the app work out how much electricity heating, hot water and cooling each used?

Your heat pump has one electricity meter for everything. It reports its **total power right now**
and **what it's working on**. On every update (every 10 seconds by default) the app reads both,
works out the energy used since the last update, and puts all of it on the function your heat pump
named. Standby goes to Main.

Each moment goes to exactly one function, so the devices always add up to your heat pump's full
total. That's what Homey's Energy tab shows.

Delivered heat works the other way round. Your heat pump counts it per function, so those figures
are read straight from your heat pump and are exact.

### My Heating device shows energy produced but 0 kWh used, even though it's heating

A bug, fixed in **0.9.14**. The reading the app uses for "what is your heat pump working on"
sometimes said **idle** through a whole heating cycle, while the compressor was running and the
produced-energy counter was going up. So all the electricity for that cycle went to Main instead of
Heating. Energy *produced* stayed right, because it's read straight from your heat pump. The
Heating device showed 0 kWh *used*.

The app now cross-checks that reading against a second one and corrects it when it says idle by
mistake. See [`energy-attribution.md`](energy-attribution.md) for how. It only ever corrects an
idle reading. If the first reading already names a function, the app trusts it. The S2125,
S320/S325 and S330/S332 don't have the second reading, so they use the first one alone, as before
0.9.14.

### Why not use my heat pump's own per-function energy figures instead?

Your heat pump keeps them, but it only publishes them **once an hour, for the hour that just
ended**. That's too late for what most people want them for:

- **Electricity prices change faster.** With hourly or 15-minute prices, learning at 15:00 what hot
  water cost between 14:00 and 15:00 puts the cost in the wrong price slot. Homey can't rewrite an
  hour that has passed, so late figures can't be fixed afterwards.
- **There'd be no live power reading.** Your heat pump publishes no current figure per function, so
  the power on each device tile wouldn't exist.
- **Everything would move in hourly steps** instead of while things happen.

So the app uses the live method and checks it against your heat pump's hourly figures every hour.

**How close is it?** Within about **1%** of your heat pump's own hourly figure on measured hot water
cycles, across two heat pump models. That's why the app doesn't adjust toward the hourly numbers.
Your heat pump's hourly figures match what myUplink shows, so that's also about how close to
myUplink you can expect to be.

**What you give up.** Per-function electricity is a close estimate from live readings, so it won't
match myUplink to the last decimal. If Homey restarts or loses contact with your heat pump, the
electricity used during the gap isn't counted. Your heat pump keeps counting, but the app can't see
it.

### I compared for ten minutes and it's wildly wrong.

Compare over a day. Your heat pump's lifetime counters move in 0.1 kWh steps and settle about an
hour behind its own hourly log, so a short comparison can look far off while both figures are fine.
A single 0.1 kWh step can hold several hours of slow build-up.

### The app and myUplink show different power right now.

Both are probably right. Nibe Live reads your heat pump directly every 10 seconds by default.
myUplink goes through NIBE's cloud and can lag by minutes, so they won't match moment to moment.

### Can I see this hour's energy, like menu 3.1 on my heat pump?

No. Your heat pump works it out (that's the filling bar in the menu) but doesn't make it available
over Modbus. Checked three ways: every "hour" title in all six S-series Modbus lists, NIBE's
published symbol list, and the myUplink Homey device. Modbus offers only the *previous completed*
hour.

## COP

### Why is my COP blank?

One of three reasons:

- The 30-day average needs an earlier snapshot to compare against, so it's blank after you first
  pair.
- It stays blank until more than 0.1 kWh has been used in the 30 days, because a tiny amount gives
  a meaningless number.
- A function that never runs, such as a pool you don't have, never reaches that amount, so it shows
  nothing instead of zero.

### Which COP should I trust?

**Total COP on Main.** Both sides of it come from your heat pump's own counters, so it matches
myUplink over the same period. A per-function COP divides a measured heat figure by an estimated
electricity figure, so it carries the estimate's small error.

### Why 30 days and not lifetime?

A lifetime average stops moving. A 30-day average follows the season, so you can see the effect of
a setting change or a cold spell.

### My hot water COP was 15. What happened?

A bug, fixed in **0.9.12**. The delivered-heat counter ran whenever your heat pump ran, while
electricity used only counted when the app could measure it. So months of heat were divided by
hours of electricity. Both now count over the same periods. The affected history was discarded, so
COP is blank for a while after the update and then rebuilds correctly.

### How does the app know how much hot water I have left?

You tell it which tank you have, and it reads the tank's two temperature sensors.

**How it's worked out.** "Hot water available" is litres of **40 °C** water. NIBE uses the same
measure on its tank datasheets, and it's what matters for a shower. 175 litres at 55 °C gives a lot
more than 175 litres of 40 °C water. The app works out how much of the tank is still above 40 °C
from where the boundary between warm and cold water sits between the two sensors, and how hot that
part is. That's also why the figure can read higher than your tank's size. Hot water mixed down to
40 °C makes more than the tank holds.

**Setting it up.** Open the Hot water device, run **Repair**, and pick your tank. There's one entry
per tank family. You don't need to know whether yours is copper, stainless or enamel, because that
changes the answer by about 2%. Without a tank there's no estimate.

**Why you have to choose it.** The app used to work out the size by itself, from the heat your heat
pump reported and how far the sensors rose. On a heat pump with a known 176 L tank it measured
436 L. A charge only stops when the bottom sensor reaches its target, so hot water used *during*
the charge makes it run longer, and that extra heat looks the same as a bigger tank. Charges
usually start because someone is using hot water, so this happens most of the time.

**Treat it as a guide.** Two sensors aren't many for a whole tank. Once a shower has cooled the
bottom sensor, the app can't see exactly how much hot water is left above it, so the figure can be
20 L or so out until your heat pump next heats hot water. Since 1.6.0 it's three to five times
closer to what a water meter measured than before.

### It went to zero but the tank isn't empty.

That's expected. "Hot water available" counts water you could still shower in at 40 °C. Once the
hottest water in the tank is below 40 °C, there is none, even if the tank is full of 39 °C water
that's fine for washing up.

### Hot water available is blank or missing.

If it's missing, no tank has been chosen yet. Run **Repair** on the Hot water device.

If it's there but empty, your heat pump hasn't reported both tank temperatures yet. That clears on
the next update.

### Why does a hot water boost heat past my stop temperature?

Because a boost temporarily switches your heat pump to its **Large** hot water mode and heats to
*that* stop temperature, whatever mode you normally use. NIBE's manuals describe menu 2.1 "More hot
water" as temporarily raising it to luxury hot water, and measurements agree. On an S1155 in demand
mode Small (stop 48 °C), with Large set to 68 °C, a boost ran to **68.4 °C**.

So the setting that decides how hot a boost gets is **Hot water stop (Large)**, even if you don't
use Large day to day.

### My boost stops well short of that. Why?

Most likely the immersion heater isn't available, and the compressor alone can't get there.

The compressor has a hard limit. It must run several degrees hotter than the tank, and a heat pump
can't go past a certain discharge temperature. Expect about **55–60 °C** in the tank on the
compressor alone, less when the source is cold. Above that the immersion heater has to make up the
difference. Two common reasons it doesn't:

- **Operating mode is Auto.** The immersion heater tick box in menu 4.1 on your heat pump,
  **Allow immersion heater** in the app, only applies in **Manual** mode. In Auto your heat pump
  decides for itself and ignores the setting. You can change the mode from the Main device.
- **A schedule blocks it.** Each schedule mode has a switch that blocks the immersion heater, for
  heating and hot water alike. It can't be read over Modbus, so the app can't show it.

On an S1155, five boosts in a row stopped at 53–59 °C with the immersion heater drawing 0 W. First
a schedule had blocked it for a year, then Auto mode ignored the setting. With both fixed and the
mode set to Manual, the immersion heater ran at its full **7 kW** and the same boost reached
68 °C.

### Why doesn't cancelling "More hot water" stop the compressor?

Cancelling ends the *request* straight away. Measured live, your heat pump's own minutes-remaining
and status readings both reset within one update after the boost was turned off. It doesn't
interrupt a compressor cycle that has already started. Your heat pump finishes that cycle to
protect the compressor, like any heat pump.

Turning **Allow hot water** off and on again does stop a running cycle, which was also confirmed,
but the app doesn't do this for you. Forcing the compressor off like that on every cancelled boost
is likely worse for it than letting the cycle finish. It's something you can choose to do now and
then.

## Setup and connectivity

### Can I run this and myUplink at the same time?

Yes. myUplink is a cloud service and doesn't use Modbus. You can't connect a second **Modbus**
integration to your heat pump at the same time. It accepts one client at a time.

### Autodetect didn't find my heat pump.

Modbus TCP has no way to announce itself, and NIBE heat pumps don't advertise themselves, so the app
searches your Homey's subnet for port 502. It only works when **Modbus TCP is on in your heat pump
(menu 7.5.9)** and Homey is on the same subnet. Otherwise enter the IP address by hand. That always
works.

### My devices say "Can't reach your heat pump".

Nothing answered at your heat pump's address. Usually the router gave your heat pump a new IP
address, or it dropped off the network (Wi-Fi is the usual cause). The app tries again by itself,
less often as the outage goes on (down to once a minute). After three minutes it also searches your
Homey's subnet for your heat pump. If it finds **exactly one** unpaired heat pump of the same model,
it moves all of that heat pump's devices there and sends a notification. It won't guess between
two. If the address is a host name instead of a number, the app never replaces it.

The lasting fix is a **DHCP reservation** for your heat pump in your router. To change the address
by hand, edit **IP address** on any one of its devices. The others follow.

"Refused the connection" is different. Something is at that address, but Modbus TCP is off
(menu 7.5.9 on S-series).

"Returns no NIBE data" means something at that address speaks Modbus but returns nothing a heat pump
would. This used to show as -1 everywhere. Check that the address is your heat pump's own and not
another device's, and that Modbus TCP is on (menu 7.5.9). The log records what that address turned
out to be.

### A reading stays blank.

Your model probably doesn't have that reading. Turn on **Debug logging** under **Advanced** in the
device's settings. It lists every reading that has failed, with its Modbus address, and lists them
again after you turn it on. So a log you send for support shows the cause even if the failure
happened hours earlier.

### Why did a Flow card fail with a Modbus error?

Your heat pump refuses changes it considers invalid, most often with "Illegal Function", which
usually means the feature is turned off. The classic case: turning **Allow hot water** off makes
your heat pump block demand mode and "More hot water" entirely. The app logs the error name and the
full response, so the log says which one it was.

## Privacy

### What does "Share anonymous usage data" send?

Your heat pump's model and software (as the code your heat pump reports), which of the six devices
you created (Main, Heating, Hot water, Pool, Cooling, Solar), which features you turned on for each,
which Flow cards and buttons get used, alarm codes, how Autopilot is set up and how each day went,
whether detection worked, and whether the connection to your heat pump drops. Plus your Homey's
version, model, timezone and language.

It doesn't send any reading from your heat pump: no temperatures, no power, no hot water use. A
timestamped log of when your compressor ran and when someone showered would say a lot about when
you're home, and none of the questions the data is for need it. It also sends no IP address, no
serial number, no device or Flow names, and nothing that identifies you. The only ID attached is a
random number created on your Homey.

### Why does the app want this at all?

It's maintained by one person with one heat pump. Whether a feature works on an S1255, an S320 or an
S2125, or whether detection finds anything on them, is otherwise guesswork, because people whose
setup works don't post about it. Knowing which models and functions are in use decides where the
work goes.

### How do I turn it off?

Open the settings of any Nibe Live device and untick **Share anonymous usage data** under **Privacy**.
It changes for all your Nibe Live devices and takes effect straight away. You don't need to delete or
repair anything. It's off unless you turned it on. The box during pairing starts unticked.

### Where is the data stored?

In the EU. The app sends to Amplitude's European servers and the data is kept in their EU instance.
It isn't transferred outside the EU. [docs/analytics.md](analytics.md) lists every event and
property, and everything deliberately left out.

## Missing readings and unconfirmed changes

### Why did hot water available or COP briefly go blank?

Since 1.2.1, an update must include every reading that estimate needs. If one is missing, the app
shows no estimate until readings resume. It doesn't combine a new temperature with an old one, or
fire a low hot water trigger across a gap in readings.

### Why does a setting now say my heat pump didn't confirm it?

The app checks your heat pump's value after every change from a tile or a Flow. Your heat pump
accepting the change over Modbus doesn't guarantee it applied it. A confirmation error means the new
value couldn't be verified. Check the current value before you try again.
