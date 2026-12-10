# Hot water modes: analysis and plan (2026-12-07)

## What the owner wants

1. **Hot water when they shower.** A cold shower is the failure that makes someone turn Autopilot off.
2. **To pay less than before, and to see it.** Today the hot water savings widget says the opposite
   (−48 kr this year, +24 % per shower), so the feature reads as a loss whatever it does.
3. **A choice they understand,** with the same three names as heating, and the option to switch it by
   Flow (weekday savings, weekend comfort).
4. **Not to think about it:** pick once in setup and only come back after a cold shower or a bill.

## What we measured

Replays on the maintainer's house, against the real draws:
- 27 Nov – 6 Dec from the water meter (the trustworthy window).
- 16 Nov – 6 Dec from the tank estimate, with draws scaled ×1.96 (weaker).

Every pump runs Small with a 5 °C start under Autopilot (`hotwater-takeover.ts`), so an empty tank in
the replay is real.

| Strategy | kr, 10 days | Empty days | Litres short | kr, 21 days (weaker) | Litres short |
|---|---|---|---|---|---|
| Today (plan above 40 L, heat at any price below it) | 159 | 1 | 106 | 271 | 160 |
| Plan for a usual day, safety net at 40 L, refill to 50 °C | 159 | 1 | 2 | 255 | 349 |
| Plan for a usual day, safety net at 40 L, top up to 45 °C | 156 | 2 | 43 | 254 | 302 |
| Plan for a usual day, safety net at 20 L, top up to 45 °C | 145 | 3 | 96 | 254 | 300 |
| No safety net, plan for a usual day | 143 | 4 | 117 | 255 | 353 |
| The owner's Flow | 117 | 8 | 31.6 kWh short | – | – |

The earlier analyses point the same way:
- **Rescues outside cheap hours, since 15 Nov:** 17 of them. 8 were needed (water was used before the
  next cheap hour) and 9 could have waited.
- **The Flow week (myUplink):** one heat outside the cheap hours every two to three days, which
  looks like the owner pressing for hot water.
- **Timing:** the part of the gap to the Flow that is real is about 1 kr a day. The rest is water the
  Flow never heated.

What this says:
- **There is one real trade-off: comfort for money.** Dropping the safety net saves 5–10 % and the tank
  runs empty a few days out of ten. No strategy we tried beats it on both: whatever looked like a free
  win in one window was a trade in the other.
- **Comfort and Savings are clearly apart. Balanced is not, yet.** Every middle setting lands inside the
  replay's noise (±4 kr over 10 days).
- **Gating rescues on the forecast, or heating them only to 45 °C, changes almost nothing.** There are
  few rescues, and most of them were needed.
- **Replays rank; they cannot settle the middle mode.** Only real days can ("real house over simulation").

## The approach

**Modes are promises about comfort. Each uses the simplest lever that clearly delivers it. The middle
one is settled on real days before it ships.**

| Mode | The promise (what the owner notices) | Lever |
|---|---|---|
| Prioritize comfort (default) | Hot water rarely runs out. Costs the most. | Today's planner: plans above your minimum, heats right away below it, at any price. |
| Balanced | Enough for a usual day. Below your minimum it heats right away only if hot water is expected before the next planned heating (then enough for that use); otherwise it waits for that heating. | Plans for a usual day; `rescueWait` (built 2026-12-07 after a 21:15 rescue with a 04:00 run already planned). To be tested. |
| Prioritize savings | Heats only in the planned, cheap hours. Can run out; turn on More hot water to heat now. | No safety net, plans for a usual day. |

- **Default Prioritize comfort.** It is today's behaviour exactly, so no current owner notices any
  change, and a new owner's first week has no cold showers while Autopilot learns.
- **"Always enough for a shower" stays as the minimum** under Prioritize comfort and Balanced. Under
  Savings: "doesn't apply". Its Off option "Up to your heat pump" goes. Under Autopilot the pump never
  heats by itself, so that label is wrong today.
- **Status line and timeline name the mode when it acts,** for example Savings holding back: "Hot water
  is low. Next heating at 03:00. To heat now, turn on More hot water."
- **Flow cards:**
  - "Set Autopilot hot water comfort to …" and "Autopilot hot water comfort is …" (Hot water device).
  - "Autopilot heating comfort range is …" (Heating device), the condition heating lacks.
- **The savings widget is a separate item and it matters as much as the modes.** An owner judges the
  feature by it. Its baseline (the owner's previous kWh per litre) needs checking against the measured
  Flow days before any mode is marketed as saving money.

## Critique, and what changed because of it

1. *"Three modes when only two are proven."*
   - An owner who picks Balanced expecting a saving that isn't there loses trust.
   - Kept three, because the names match heating and the owner asked for the choice. Balanced only
     ships after the live test shows it sits between the other two on both cost and run-outs.
   - If it doesn't, ship Comfort and Savings, and Balanced follows when a lever proves itself.
2. *"Savings for a new owner is a cold-shower trap."*
   - While Autopilot is learning (about two weeks), the forecast comes from setup answers.
   - Offer it anyway (control matters), with one line while learning: "Autopilot is still learning
     your use. Until then hot water may run out more often." No lock.
3. *"Day types."*
   - An unmarked holiday makes a usual-day plan wrong. Savings and Balanced take that hit; Comfort's
     safety net covers it.
   - Nothing new: setup already asks the owner to mark days off. The Savings line names it.
4. *"Is ~1–1.5 kr a day worth a mode?"*
   - For many owners, no. The mode is for those who want it (the owner's point: control).
   - So the copy says "costs less / least", never kronor, and the store text doesn't sell it.
5. *"The replay draws are scaled and from one house."*
   - Agreed. That is why the decision rests on the live test, scored per litre from the water meter,
     not on replay kronor.
6. *"Changing the planner mid-trial."*
   - Comfort is today's code, so the hot water trial and the heating weeks are untouched.
   - Balanced and Savings only run when chosen, after 21 Dec.

## Test (from 23 Dec)

The hot water trial (Planner vs Night + top-ups) keeps running to 20 Dec (decided 2026-12-07): it
keeps the heating weeks comparable with the Comfort week, and the Night + top-ups days inform Balanced. Hot water stays on
Prioritize comfort until then.

- **Arms:**
  - Prioritize comfort, Balanced, Prioritize savings, and your Flow (the owner's own Flow), with Autopilot hot
    water off on Flow days.
  - Each arm gets at least 4 working days and 2 days off, alternating the same way as the hot water trial.
- **Scored per day:**
  - kr per 100 L actually drawn (water meter).
  - Run-out events: water drawn while the tank was under 10 L.
  - Presses of More hot water that weren't Autopilot's.
  - Heats outside the cheapest third of the hours.
- **Caveat:** Christmas is an unusual fortnight (everyone home). Compare arms on the same days, and
  don't read absolute levels as normal.
- **Ship rule:** Balanced ships when it is cheaper than Comfort and has fewer run-outs than Savings
  over the test; otherwise two modes.

## Build order (built 2026-12-07 except where marked)

1. Profile table in the planner (floor, planned-day blend, safety net and its top-up); default =
   today exactly, with a test that the default's decisions are unchanged on the logged days.
2. Device store and setter, replan on change, the mode in the shadow log's context.
3. The setup step (mock: tasks/hw-profiles-mock.png, copy after the UX pass), the summary row, and
   removing "Up to your heat pump".
4. Flow cards (three), status and timeline lines, locales ×6, docs (autopilot-hot-water.md §4.2/§4.5,
   FAQ).
5. Test, typecheck, validate, code review. Install only on the owner's word.
6. Separately: the savings widget baseline check.

## Smart moments (added 2026-12-07)

The owner's view: feeling that Autopilot is smart matters almost as much as the savings. So moments
where a decision is visibly clever are built for their own sake, each with a one-line status and a
timeline entry saying what and why. Narrated where it acts, never as a nudge on a daily screen (see
"don't overmarket").

1. **Free power, in every mode:**
   - When the effective price is zero or below for about an hour (a negative all-in price, or solar
     surplus at a negative export price), heat hot water to the legionella temperature (65 °C by
     default), with the immersion heater finishing above the heat pump's ceiling.
   - It counts as the legionella run and resets its interval.
   - Guards: a window long enough to finish, the daily start limit, a top not already near 65 °C, and
     check how alarms 216/382 are handled on legionella runs today.
2. **Legionella in free or cheapest hours:** pull the due run forward into a free window. Check that
   the legionella planner sees solar surplus; it appears to pick by purchase price only.
3. **Later, heating:** on free power, warm the house to the top of its range and say so.

Then a pass over the existing hot water and heating status and timeline lines, so each decision says
why it is clever in plain words. Example: "Heated at 03:00, the cheapest hour before your morning
showers." Wording goes through the writer.

## Heating on Autopilot, hot water on SPA (added 2026-12-07)

Allowed today (smart mode is per function; heating stops only on its own SPA, 844). Heating then gets
no hot water runs to plan around (`deliveryFree`), and SPA picks the same cheap hours, so a pre-heat
can come up short and be made up later at a higher price.

- [ ] The hot water mode cards fail with a clear error when hot water isn't on Autopilot.
- [ ] Heating setup: one line when hot water uses SPA, saying Autopilot plans heating better when it
      runs hot water too. A hint, not a block.
- [ ] Note only: learn the pump's hot water pattern for heating's busy slots, if analytics show the mix
      is common.

## Day-total rule: planned, tested, not built (2026-12-07)

**Idea.** For the rest of today, expect only what is left of the day's usual amount (day type mean;
Prioritize comfort its heavier-day figure), shaped like the profile's remaining hours; tomorrow as
before. "You've used today's usual amount" would let Balanced wait after the evening's showers.

**Test on every low-tank heat since 11 Nov (26 events, shadow log, litres since local midnight).**
The rule says "done" in 10 of them: right 7, wrong 3. The wrong ones are evenings that were
already above the usual total and then had another big draw: Tue 17 Nov 17:45 (203 L more),
Thu 26 Nov 19:45 (180 L), Wed 2 Dec 20:00 (172 L). Using the heavier-day total instead still
misses 2 of 4. Daily totals vary 5–47 kWh; a heavy day stays heavy, so a total says little about
whether the evening is over. Not better than the early-shower credit (4 wrong of 18), and the
failure is the one an owner notices: no hot water at 21:00.

**Decision.** Not built. Balanced keeps the forecast check (heat now when the tank would run
more than a shower short before the next planned heating). Better evening forecasts (per weekday
evenings, the household's busy-evening answers) are the lever to look at instead, tested the same
way before anything acts.

## Evening forecasts: per weekday against day type (tested 2026-12-07)

25 whole days (11 Nov – 7 Dec) from the 15-minute hot water log. Question at 20, 21 and 22: will
40 L or more still be drawn before midnight? Per-weekday forecasts use only earlier weeks.

| Forecast | at 21:00: right | says "no more", 40+ L came | says "more", none came |
|---|---|---|---|
| Today's day-type profile | 4 of 25 | 0 | 21 |
| Same weekday, any earlier week had 40+ L after 21:00 | 16 of 25 | 2 | 7 |

At 22:00 both are right 25 of 25; at 20:00 per weekday is right 12–13, day type 10.
- Today's profile is never wrong in the dangerous direction but expects more after 21:00 on every
  working day (the 21–22 hour averages several evenings that end at different times), which is
  why Balanced still heats after an early last shower.
- Per weekday's two misses at 21:00: Wed 2 Dec, an unusual Wednesday (173 L after 21; earlier
  Wednesdays 0, 6, 0), and Mon 7 Dec, which is tonight's 21:00 shower itself (the hourly
  checkpoint cannot tell before and after a 21:00 draw).
- Thursdays show it working: 19 and 26 Nov both had about 180 L after 21:00, so a Thursday keeps
  expecting it.
- Caveats: 3–4 samples per weekday; seasons, holidays and visitors change patterns.

**Built (2026-12-07), in Balanced's check only.** Below the minimum, Balanced plans tonight's
evening (17–24) as the earlier evening of the same weekday and day type that drew most from now
on (`weekdayEvening`), once two such evenings are known; until then the day type's profile, as
before. The learner now carries its evening days between relearns for six weeks
(`EVE_KEEP_DAYS`): Insights keeps hourly readings for only 14 days, two of each weekday.
- Scored with the shipped function on the shadow log (22 whole days, 11 Nov – 7 Dec; evenings
  with two earlier same-weekday evenings only): at 21:00 right 5 of 7, one dangerous miss
  (Wed 2 Dec), against the profile's 3 of 22; at 22:00 7 of 7.
- The logged rescues (dev/balanced-rescues.mts, evenings rebuilt from the log): Balanced waits on
  5 of 15 (was 2), water drawn meanwhile on none. Tonight's 21:15 cannot be replayed: the log has
  no prices past its last line. The unit test covers its shape.

**2026-12-08: yesterday's Balanced kept, with three fixes.** The "planner decides" Balanced was
rejected. Fixed: water seen used while Balanced waits ends the wait (`usedWhileLow`); a charge
planned for now either starts or is planned later, never slides slot by slot; the replay's own
bugs (start cap 3 not 4, blocked starts logged, no weekday forecast). An empty tank waits like any
other: Balanced heats for expected use, not for the litres (owner's rule).
- Measured on the log without simulation (dev/balanced-rescues.mts, episode starts only): 6
  low-tank heats in 4 weeks, 33 kr of 275 kr hot water. Balanced waits on 3, all right, saving
  1.55 kr; on the other 3 the plan itself heats now. Small here because low-tank heats are rare.
- The replay's ±1–3 kr between modes is noise (11 days, scaled draws, path dependence): use it
  only for large gaps.

**2026-12-08 (later): Balanced plans like Prioritize savings.** As a floor in the plan, the minimum
made Balanced heat before every evening, the same as Prioritize comfort (replay: 174.7 against
175.4 kr). Now Balanced keeps no floor above the minimum; under it, it heats now when the expected
use before the next planned heating is more than the tank holds, else waits (the owner's rule; the
shower's margin is gone). Replay 26 Nov – 7 Dec: Comfort 175.4 kr, Balanced 163.4 (2 dry days,
44 L short), Savings 165.8 (3 dry days, 51 L). The 1 Dec dry tank is a forecast miss: it expected
under 20 L before 19:45 and 25 L came, so the stricter wait does not change it.

**2026-12-10: Balanced heats for the expected use, not a top-up to 45 °C.** The top-up dated from
when the minimum was a floor in Balanced's plan, which then heated the rest before the use came.
Since 8 Dec it has no floor, so a top-up could leave the evening short. Now (`balancedRescueC`):
when its plan without the minimum heats now, that run's target (sized for the use at the best
price); when it heats later but the use before then is more than the tank holds, enough for that
use and the minimum after (`rescueForUseC`); never above the plan with the minimum.
- On the logged low-tank heats (dev/balanced-rescues.mts): 2 Dec 17:45 45 °C, 6 Dec 15:00 47 °C,
  7 Dec 21:15 46 °C, against 45 °C each before. On this house the plan's sizing lands near the old
  top-up; the difference is that it now follows the forecast use instead of a fixed floor.
