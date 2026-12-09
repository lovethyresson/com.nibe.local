# Hot water Autopilot: why the savings widget shows −12 kr (2026-11-28)

Read-only. No pump writes, no installs, no CLI. Nothing committed.

## Verdict

Autopilot hot water does not cost clearly more than the pump's own schedule, and it does not save anything yet either.
The measured saving is about zero. The widget's −12 kr and +9 % per shower exaggerate the loss, and I could not
rebuild them without the app's stored ledger.

- **Electricity is not up, it is down.** Whole days 16–27 Nov used 5.4 kWh/day, against 6.6 kWh/day over 29 Oct–14 Nov.
  COP over the same days was 2.98 against 2.80, and heat delivered was 16.0 against 18.5 kWh/day.
- **Timing is the miss.** The price paid against the day's average is 1.02 for whole days 16–27 Nov (1.03 with the
  15th). The pump's own schedule was about 1.0–1.06. The plan promised 10–15 % from timing and gets about 0–3 %.
- **Release blocker status:** not met. "No more expensive than before" holds on kWh and holds only roughly on price
  paid. No saving has been shown.

## Evidence

Hourly `meter_power.total` for 15–28 Nov comes from Insights, read the way `hourlyUse` reads it. Prices are the
Homey's own (Energy → `fetch-dynamic-electricity-prices`, SE-SE3, 15-minute, averaged per hour), the book the app uses.
That is 31 read-only CLI calls, one per day, over the local connection, spaced out. An earlier pass with a public SE3
spot API and the docs' `(spot + 0.609) × 1.25` gave 40 % higher absolute prices, so the kr figures below replace it;
the ratios barely moved. Before 15 Nov Insights only has 6-hour points, so the before/after price comparison on that
side is coarse. Scripts are in the scratchpad: `an.py` and `coarse.py`.

| Window | kWh/day (el) | Heat/day (1575) | COP | Price paid ÷ day mean |
|---|---|---|---|---|
| Before, 29 Oct–14 Nov | 6.6 | 18.5 | 2.80 | 1.016 (6 h bins); 1.06 hourly for 26 Oct–7 Nov (docs §3) |
| After, whole days 16–27 Nov | 5.4 | 16.0 | 2.98 | 1.026 hourly; 1.047 on 6 h bins |
| After, 15–27 Nov | 6.3 | – | – | 1.049 hourly |

- On the same 6-hour binning, after (1.047) is about 3 points worse than before (1.004–1.016).
- Where the electricity fell, 16–27 Nov: 19 % in the cheapest third of the hours, 53 % in the middle, 28 % in the most
  expensive. The pump's old Flow had 41 % in 16–20 (docs §2.1). Autopilot barely moved that.
- Cost of the 12 whole days was 131 kr. At the day's mean price it would have been 128 kr. The 3 kr over the mean is
  all the timing effect there is to see. The share of electricity in each third of the hours was 19 / 53 / 28 %.
- **Charges land in the middle and top of the day's price ranks.** Rank 0 is the cheapest hour, 1 the most expensive.
  Examples: 16 Nov 19:00 rank 0.96, then 20:00 rank 0.87. 22 Nov 19:00 rank 0.96. 25 Nov 07:00 rank 0.91.
  26 Nov 18:00 rank 0.87. Many others sit at 0.4–0.75.
- **Charges are small and many.** 17 Nov had five runs. 26 Nov had six, from 0.4 to 1.8 kWh.
- **The 15 Nov takeover day was expensive.** It used 17.3 kWh against 5.4 typical, with 0.9 h of immersion (register
  1069 went 203.3 → 204.2) and 37 kWh of heat at COP 2.14. It cost 15.2 kr, at a price ratio of 1.31, against 4–15 kr on ordinary days. `savingDays`
  drops boost days, so the widget never counts this day. A real owner pays for it.
- **The baseline period is odd.** The pump ran dry on 9–12 Nov. There was no electricity for about 2 days at a time,
  `hotwater_estimate` read 0 L on 10 and 11 Nov, and BT6 fell to 14–16 °C. The pump's own schedule did not look like a
  steady "before" there.
- Immersion use after takeover: none apart from the 15 Nov run. Not a cause.
- Charge temperature: the 6-hour BT6 means after the takeover look like before. I could not measure the plan's charge
  target from Insights. A hotter-but-rarer charge pattern is not visible in what I read.

## Ranked causes

1. **Timing does not beat the old Flow, so the price side of the saving is about zero, or slightly negative.**
   Charges are triggered at the evening draw, when the tank has hit its floor, not before it. They start at ranks
   0.7–0.96 on several evenings.
   The planner needs `MIN_CHARGE_KWH = 4` of heat before it starts a charge unless the reserve (40 L) is already
   breached (`hotwater-planner.ts`, `MIN_CHARGE_KWH`, the `rescue` path). A tank that runs down through the evening
   showers keeps tripping that rescue at any price. The price effect is roughly −2 to −3 points of ratio against
   before, about −2 to −4 kr over the 12 days at Homey's prices.
2. **The widget's second term (kWh per litre) is what turns that into −12 and +9 %, and it cannot be checked from outside.**
   `daySaving` multiplies the day's litres by `Baseline.kwhPerLitre`, then by day mean and baseline ratio. The litres
   come from the app's tank model. My metered figures say kWh per day and COP both improved, so a +9 % kWh per litre
   would have to come from the litres figure being lower on Autopilot days. Autopilot ran a lower stored heat, so the
   model may read less drawn. That needs the stored ledger to confirm.
3. **The baseline is thin.** It can only use days with hourly Insights points, which means the last 14 days when it
   was frozen: 1–14 Nov. That window includes the dry-tank days of 9–12 Nov. The ratio there is 1.004 on my coarse
   re-count, against 1.06 in the docs. A baseline ratio below the true one understates saving.
4. **Boost days are left out only of the saving, not of what is spent.** The takeover day (about +8 kr over a normal day)
   and any future legionella run are real costs the widget leaves out. They are small in 12 days but belong in a "does
   it cost more" test.

## What I could not do

- Read the device's stored ledger (`autopilotSavingsBaseline`, the days with `litres`, `cost`, `mean`). It is needed to
  split the −12 kr into price and kWh-per-litre. Reading it is one read of the store through a diagnostic or the widget
  endpoint on the Homey. I did not run anything.
- Price the pre-15 Nov days by the hour. Insights has only 6-hour points there.
- Say anything about wind, away days or showers per day. The household may have simply used less water.

## Proposed fix for cause 1

First prove it on logged data, then change the planner.

1. Replay the shadow log with `dev/replay-hot-water.ts` over 15–28 Nov. For each evening start above rank 0.6, record
   whether the plan was a rescue (stored < reserve) or a planned start. This is read-only.
2. If most are rescues: plan the evening draw before it happens. Fill the tank in the cheapest hour before the learned
   evening peak, to a target that covers the working-day draw quantile, whenever the price gap exceeds the standing
   loss and the COP penalty of the higher target (docs §3: holding wins above about 6 % of the price). Do not wait for
   the reserve to trip.
3. Drop the 4 kWh minimum when the charge sits in the day's cheapest quarter. Small cheap top-ups are better than a
   rescue at rank 0.9.
4. Do not touch the widget until this runs again for a week. After that, change the comparison. Show electricity cost
   per day against the pump's own schedule, boost days included. Show timing and kWh per litre as two separate figures,
   so a negative number says which one is wrong.

Per the maintainer's rule, no hot water code was changed.

## The benchmark Autopilot has to beat: full charge in the cheapest night hours (added 2026-11-28)

The maintainer's point: the rule an owner would pick without us is "fill the tank in the cheapest hours of the night".
Autopilot has to beat that, not only the old Flow. The Flow was already close to it (docs §1: the cheapest hour of 21–06,
plus top-ups).

**A rough model run on this house's real days** (16–27 Nov, Homey prices, `bench.py` in the scratchpad). The rule: fill
the tank (10 kWh heat, 5.5 kWh heat/h) in the cheapest 2 h block between 22:00 and 06:00. If stored heat falls under
2.5 kWh, charge at once at whatever the price. Draw per day is the measured heat that day (meter 1575) less 2.4 kWh
standing loss, shaped by the docs' working/free-day hours.

| | Cost, 12 whole days | kWh el |
|---|---|---|
| Autopilot, measured | 131 kr | 64.6 (COP 2.98) |
| Night-full rule, model, COP 2.98 | 122 kr | 63.7 |
| Night-full rule, model, COP 2.8 | 130 kr | 67.8 |
| Night-full rule, model, COP 2.5 (a hotter full charge) | 145 kr | 75.9 |

- The result is a tie within the model's error. It says nothing yet about Autopilot being better.
- One night charge is not enough on this house: the tank holds about 10 kWh heat and a day uses 13–28. The rule needs
  about 14 rescue charges in 12 days, and those are 80 % of its cost (about 103 of 122 kr). That is the same weakness
  as Autopilot's evening rescues in cause 1 above.
- The answer turns on the COP of a full charge. A hotter fill costs more per kWh, and the model only brackets it.
- It is a model with a docs-based draw shape. Per the real-house-over-simulation rule it is not evidence. It is a
  reason the benchmark is worth measuring.

**How to be sure we beat it, on the house:**
1. **Shadow benchmark in the app (free, every day).** Each day, from the measured hourly draw (the tank balance the
   learner already builds), compute what the night-full rule would have cost at that day's real prices, with the
   measured COP of Autopilot's own charges and its measured loss. Log it beside the real cost, with the rescues counted.
   Show "vs night-full" in the savings widget in place of, or beside, "before Autopilot".
2. **A/B days on the pump.** Alternate days (weekday with weekday, free day with free day) between Autopilot and the
   night-full rule for two weeks, with a manual 697 + 62 at the cheapest night block and Autopilot off, so the maintainer
   sees measured cost per litre on both. This needs the warn-before-changing-a-test step, and it pauses Autopilot's live run.
3. **Ship rule:** Autopilot hot water only goes out if it is ahead of night-full on measured cost per litre over at least
   10 matched days. A tie ships nothing, because the owner's own simple rule is then as good and has no moving parts.

Autopilot's possible edge over night-full is narrow: it can split the day into a night charge and a pre-evening top-up
so that no rescue happens at a peak price. Cause 1's fix is that same idea.

## Why the planner rescues (code read, 2026-11-28; maintainer confirms the evening starts are rescues)

`plan()` in `lib/autopilot/hotwater-planner.ts` is a cost-minimising DP that is allowed to land on the reserve floor
(40 L) by design:
- Draws are planned at a blend between the mean and the 80th percentile (`plannedHours`), not at a high quantile.
- Heat in the tank costs standing loss and is only worth 0.9 × the mean price at the end of the horizon (`terminal`).
  So the cheapest plan keeps the tank near the floor through the afternoon.
- The shortfall penalty (50 kr/kWh) applies only below the floor in the plan itself. A draw larger than forecast
  therefore has no cost in the plan, and `rescue` (stored < reserve) then starts a charge at any price.
- The header comment records a 2026-11-?? back-test that found "a margin above the reserve kept the tank hot for
  nothing". That test used simulated draws; the real house has the opposite problem on busy evenings.

The fix that follows from this: put the forecast error in the plan as a price. A soft floor above the reserve
(about one evening's P80 excess, from `dailyP80 − daily`), where each kWh under it costs the expected rescue premium
(the evening's peak price less this slot's price, over COP), times the chance the evening runs over. This keeps a
margin only when the price gap to the evening is large, which is the case where a rescue is costly. Explainable
reason for an owner: "filled before the evening so a busy evening doesn't need a peak-price charge". It needs the
days file and the model from the Homey to tune the chance and the margin against real evenings.

### Update: built as an expected-overrun cost, off by default (branch `hw-benchmark`, worktree `.claude/worktrees/hw-benchmark`)

The first idea, a per-slot soft floor, priced a rescue far too low: a rescue is a one-off event, and the price gap on this
house is only 0.2–0.9 kr per kWh of heat. What is built is `PlanInput.risk = {overrun}` in `hotwater-planner.ts`.
At a draw slot, an overrun the stored heat cannot cover is bought at that slot's price instead of the cheapest slot in
the 12 h before it. The plan pays that price gap per kWh of heat times the expected uncovered overrun,
`overrun × exp(−spare / overrun)`. Nothing passes `risk` yet, so live behaviour is unchanged.
Unit tests: a bigger fill before a dear evening (7.5 vs 6 kWh, 58 vs 51 °C at `overrun = 4`), no change on flat prices,
no change at zero. `npm run typecheck` is clean for the app and the tests. Not yet code-reviewed, not wired to the shadow log,
not tuned: the value of `overrun` (the evening's `dailyP80 − daily`) needs the days file.

## The shadow log says most expensive starts are planned, not rescues (2026-11-28, Homey files fetched read-only)

Source: `autopilot-ad9d30f6….shadow.jsonl` (1692 plan lines, 10–28 Nov) priced with Homey's hourly prices.
Starts since 16 Nov: 28. Only 2 are labelled `rescue`, and a few more begin with the tank at 36–43 L. The other
26 are planned starts at 47–180 L with the tank above the 40 L reserve.

- **Mean price rank of the starts is 0.48.** Rank 0 is the cheapest hour of the day.
  Evening starts: 16 Nov 19:15 (0.92), 22 Nov 18:00 (0.88), 26 Nov 18:15 (0.83), 24 Nov 19:15 (0.79), 27 Nov 17:00 (0.71).
- **Price paid above the cheapest hour in the prior 12 h**, counting positive gaps only: about 32 kr over the 28 starts
  (per kWh heat ÷ 2.9). The two rescues account for about 2.4 kr of that. The two largest gaps are 26 Nov 11:45
  (3.66 against 1.70 earlier, 4.1 kr) and 27 Nov 17:00 (3.81 against 2.35, 3.2 kr).
- **The gap is an upper bound.** It ignores that the tank holds about 10 kWh of heat and a day uses 13–28. A charge at
  an earlier cheap hour could not always have been held until the water was needed. The log's plans show the DP choosing
  these starts with tank space limiting.
- **Autopilot starts 2.2 charges a day**, each about 6–8 kWh heat. The old Flow had 1.7 (docs §2.1).
- **Reading:** the rescue-risk term built above addresses a small part (about 2–5 kr in 13 days). The larger loss is
  that a 176 L tank forces several mid-priced charges a day, so night-full and Autopilot both land near the day's average
  price. The honest ceiling on timing for this house is low, and the benchmark has to be capacity-aware.

What this changes: do not wire the risk term in as the fix for the −12 kr. Build the night-full benchmark on the real
days first (the shadow lines already carry stored heat, prices and draws per slot), then see what timing can still win.

## Cross-check against the per-minute tank trace (26 Nov 20:45 – 28 Nov 22:15 only, 5 starts)

| Start (local) | Litres at start | Water drawn in the next 3 h | Verdict |
|---|---|---|---|
| 27 Nov 04:00 | 55 | 87 L | night charge ahead of the morning, rank 0.21: fine |
| 27 Nov 17:00 | 81 | 87 L | forced: the tank would have been near 0 within 3 h. Price 3.81 against 2.35 a few hours earlier |
| 28 Nov 10:00 | 67 | 313 L | forced: tank still fell to 51 L with the charge running |
| 28 Nov 15:45 | 126 | 35 L | planned ahead of the evening |
| 28 Nov 23:00 | 42 | 0 L | cheapest hour of the day (rank 0.0): fine |

So the starts the plan labels `start` are often forced by draws the tank cannot cover within 3 h: a rescue in effect, not
in label. For 27 Nov 17:00 a fill at the 2.35 hour (about 14:00) would have fitted the tank (about 100 L + 170 L under
the 290 L full) and been held 3 h at little loss. That is the case the `risk` term prices. It covers 2 days of trace only.
The trace is a rolling file, so it needs saving daily to build a longer record.

## Addendum 2026-12-07: the Flow's real runs (myUplink history) and Autopilot's rescues

Source: myUplink History CSV exports of BT6 and BT7, 7–16 Nov (myUplink keeps about a month without
Premium), change-logged, in the session scratchpad. Prices from the Autopilot history (from 10 Nov).
"Before Autopilot" is the owner's Flow ("your Flow" in the trial), not the pump's own schedule.

- **Flow, 7–14 Nov:** 11 runs in 8 days. The tank top fell under 40 °C four times: two nights (10 h and
  5 h) that waited for the cheap night run (not needed), and two that ended with a run outside the cheap
  hours, which look like presses: Tue 10 Nov 08:03 after 12 h under 40 °C (5.32 kr/kWh, rank 0.63) and
  Sat 7 Nov 14:20. Sat 14 Nov 16:02 (rank 0.97, top still 47 °C) looks like one too. About one heat in a
  non-cheap hour every 2–3 days.
- **Autopilot, 15 Nov – 6 Dec:** of 17 low-tank heats outside the cheap hours, 8 were needed (water used
  before the next cheap hour) and 9 could have waited. 8 in 22 days is the same rate as the Flow's
  presses. The 9 that could wait are Autopilot's extra cost.
- Caveat: a run outside the Flow's rules could also be the pump's own start temperature, not a press;
  the button's history is not kept anywhere.
