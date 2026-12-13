# Monthly comparison and dashboard validation

## What belongs on the dashboard

| Widget | Question | When to use it |
| --- | --- | --- |
| Heat pump | Is something wrong? What is running? | Start here. Includes setup progress, temperature, hot water and today's energy. |
| Autopilot plan | What happens next, and when are prices high? | People who schedule around prices. The dashed marker separates past and future. |
| Hot water | How much is left? | Households with a tank. Open the charts to compare use with the usual day. More hot water stays on the device. |
| Savings | How did this month compare? | Review periodically. Main combines the paired functions. Select a single function for its own comparison. |

Existing dashboards keep their IDs. Hot water plan, Hot water use, Hot water savings,
Heating performance, Autopilot Setup and Plan vs actual remain available for deeper questions.
There is no automatic dashboard change. The new names and previews recommend a starting set.
Carnot Insights provides the current and previous monthly reports with day selection. Reports
stay in the app. No recurring messages, exports, analytics fields or new write endpoints.

## Reading the numbers

The authoritative comparison is in [report.ts](../lib/autopilot/report.ts). Both interfaces
use it. All costs use the ledger currency. The report excludes today. Recorded totals cover
available readings for the selected functions. An entirely missing date has no row. A day
with one missing function or known meter gaps may contribute a partial cost, never an estimate.
Legacy ledger rows predate the missing-hour flag. Missing readings cannot always be identified
retrospectively. Energy today can include idle power, outside this comparison.

A frozen pre-live reference needs at least three usable days, up to 28. The old relative
price is total cost divided by the sum of each day's kWh times its average price. Each
qualifying heating day reuses that day's actual kWh and mean price with the frozen ratio.
Water uses estimated litres times the frozen kWh per litre instead of current kWh. Its
reference requires verified non-boost days with known litres, including for the price ratio.
Older installations can add this separate reference from retained pre-live rows. Without
those rows the water estimate may remain unavailable. A missing reference never becomes
an assumption that previous use followed the daily average.

After the switch-on date, require 80% live operation, a positive mean price and no known
meter gaps. Water also requires positive draw and a known non-boost day. Main uses the
intersection. The threshold is 14 eligible dates through the selected month in the retained
ledger. An earlier month cannot qualify from later dates. The observed and estimated costs
cover identical dates. Their difference is positive for lower cost. Rounding individual
days and parts may differ from the combined amount by cents.

The thermal model is an independent check on the direction of heating's timing effect.
Opposite signs over 14 or more matched thermal dates in the month suppress the amount.
An apparent reduction above 30% triggers a settings check. These are product safeguards,
not statistical significance tests. Comfort is the fraction of available samples in range,
with coverage. The detailed log still keeps 14 days. The daily ledger now retains counts.
The estimate cannot isolate weather, demand changes, tariff changes or the extra cost of
preheating. Do not extrapolate to annual savings or infer the total household bill.

## Offline check on 13 December 2026

Run with a local history snapshot and its adjacent model. Do not commit household files.

    node --import tsx dev/comfort-trial.mjs <history.bin> --audit \
      --week comfortable=2026-12-02=Comfort=5 --week save_most=2026-12-07=Savings=6

The first two days of each profile are for settling. December 9, 10 and 12 had 78, 53 and
89 priced electricity slots respectively, short of 96. Four days remained. Values below
are kr, rounded per day. Positive means lower cost against the column's own comparison.

| December | Thermal, recorded schedule | Thermal, hindsight schedule | Difference from flat daily price |
| --- | ---: | ---: | ---: |
| 4 | 7.64 | 4.39 | 9.12 |
| 5 | −0.15 | −0.27 | 0.38 |
| 6 | 0.12 | −0.24 | 0.50 |
| 11 | 0.29 | 1.09 | 4.68 |
| Sum | 7.90 | 4.97 | 14.68 |

The replay runs the planner once per day with recorded prices and outdoor temperatures,
then centres its changes on the observed mean bias. Both schedules use the same thermal
model, start, steady reference and terminal heat adjustment. This is a sensitivity check.
It does not establish an optimum, an achievable improvement or equivalent comfort. The
flat-price column simply values observed use at the day's mean price. Its sign even differs
from the thermal estimate on December 5. The snapshot lacks the frozen household ledger
and water reference. These data cannot validate either the production savings amount or a
winning comfort profile. Recheck with the ledger after at least 14 matched days, including
flat and volatile prices. Inspect meter gaps, changes of settings, water boosts, indoor
coverage, outliers and the result with the largest day removed.

## Before release

1. On a separate test Homey or after the ongoing trial, verify the existing cards survive an
   upgrade. Check Main and each function, two pumps, a restart, a missing sensor, both themes,
   small widths, expandable cards and midnight rollover. Confirm the unselected pump is absent.
2. With the same retained ledger compare Homey and Carnot for qualifying dates, prices,
   comfort sample counts, role split, negative amounts and missing data. Compare a sample
   of hourly meter deltas with Homey Energy. Verify that a boost or missing hour removes
   both sides of that date. Check a 23-hour and a 25-hour date.
3. Give owners a five-second look at Heat pump. Ask what is running, what needs attention,
   when the tank heats next, and how to get extra water. Ask them to choose cards to keep.
   Revisit after two weeks. Record which decisions each card actually helped them make.
4. Show lower, higher, missing-reference and incomplete-month examples in random order.
   Ask what each amount covers, which dates count, what was estimated and whether a lower
   bill is guaranteed. Revise any screen consistently mistaken for measured savings.
5. Where consent exists, compare the existing 14-day widget presence sets by build after
   two full windows. Report counts and denominators. Presence can reflect automatic refresh.
   It cannot tell us intent, interactions, or whether the card helped. Pair it with interviews.
   No card should be removed solely because of a low presence count.

No live-device validation or owner interviews have been run as part of this offline check.
