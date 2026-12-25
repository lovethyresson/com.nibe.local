# Nibe Live release checks

The endurance runner accepts only a series, a speed and an optional poll count.
The replay runner accepts local files. Neither needs a Homey login, an API key
or an installation. Keep captures and reports outside the repository. Reports
can contain timestamps, temperatures, consumption and other private readings.

## Endurance

Run from the repository root with dependencies installed. Use separate processes
for S and F because the production connection registry is keyed by host.

```sh
node --expose-gc --import tsx dev/qualification/endurance.ts s fast > /tmp/fast-s.jsonl
node --expose-gc --import tsx dev/qualification/endurance.ts f fast > /tmp/fast-f.jsonl
```

Replace `fast` with `wall` for the real-time run. For a short check append `120`
after the speed. The count must be a multiple of 60 and at least 120. The default
34,560 polls at five seconds each take approximately 48 hours in wall mode.
Sleep can extend the run. Interruptions can leave an incomplete file. Keep stderr
with the report. Require a zero exit and a final `passed` record with zero sockets.

Both modes use a new local TCP port on 127.0.0.1, the actual S or F profile,
the production Modbus client, poll and wire queues, and simulated Homey methods.
F uses the zero-based gateway offset 40001. Fast mode advances the poll loop as
quickly as the socket permits and shortens reconnect delays. It keeps real elapsed
time for power integration and F background eligibility. Its kWh and elapsed time
cannot be interpreted as two days of usage. Wall mode follows the app's timer
signals and retry delays. It also exercises the normal background cadence.

Each block of 60 polls includes these checks.

- Switch priority, briefly lose S priority corroboration, then confirm idle.
  Expect a single S boost reset at confirmed idle. Drop power input on a
  transition and verify the priority callback still fires.
- Raise a fault, inject an unavailable alarm reading, repeat the same fault
  and clear it. Expect exactly one alarm trigger.
- Submit competing hot water settings during a slow poll. Verify the two
  commands in order, their function codes, addresses, payloads and readbacks.
- Invalidate the selection during another delayed poll. Check for late data.
- Return all-ones, reject a command before wire access and recover on valid data.
- Check every metered delta against the fixture watts and the elapsed interval,
  including the recipient and gaps. Disconnect between blocks and check socket
  ownership, fresh baselines and recovery.

JSON lines include cumulative counts, latency maxima, queue depth, socket count,
heap and RSS. `--expose-gc` enables a retained heap check. Growth above 16 MiB
from the 120-poll baseline at three consecutive checkpoints fails the run. This
is a regression threshold for the local test process. Homey app memory, Flow
delivery, hardware compatibility and the physical consequences of commands
still need separate evidence.

## Offline replay

Compare the local candidate with a **trusted** Git revision. The command compiles
and executes local code from both trees with the installed dependencies, using
a temporary directory. It leaves the checkout and the packaged app alone.

```sh
node --import tsx dev/qualification/replay.ts 1d04e6f \
  tank=/path/to/tank-trace.jsonl csv=/path/to/live.csv \
  log=/path/to/syslog.jsonl log=/path/to/old-console.log \
  faults=/path/to/tank-trace.jsonl > /tmp/nibe-comparison.json
```

Use any subset of these inputs. Supply one S-series installation per file.
Each file starts from fresh state. Input order determines report order.
Each modern replay session has its own clock driven by frame timestamps.
A comparison against a legacy revision without `lib/pump-runtime` temporarily
overrides the process clock used by that revision. Run those comparisons
in a separate CLI process.

| Input | Evidence used | Limits |
|---|---|---|
| `tank` | Minute snapshots of two tank temperatures, produced heat counter, compressor frequency, stop temperature, cached priority and boolean boost | Re-encoded from scaled values. No raw 3804, whole-pump electricity, boost duration or sub-minute transitions. Split at gaps over 90 seconds. |
| `csv` | Outdoor and mean outdoor temperatures, actual and calculated supply and degree minutes | Heating power has already been allocated. The source of indoor and target values is unknown. Split at gaps over three minutes. |
| `log` | Raw diagnostic words and register dumps in 1.5-second bursts, plus isolated paired priority events | Conflicting values in a burst are omitted. Only bursts with priority qualify. Never integrate over an isolated event or a gap over 15 seconds. |
| `faults` | Synthetic four-poll sequences derived from captured boosted starts | Force idle on 1028. Set 3804 to hot water, missing, hot water, then idle. Require exactly one candidate reset on the final poll. |

`before` is the Git revision and `after` the local tree. The report counts
per-sample changes and includes up to three examples per field. Review all
differences. The CLI fails on invalid inputs, incomplete polls and unsafe
injected resets. Other differences may be intended and require interpretation.

- `producedKwh` is the heat counter advance in complete, settled hot water runs.
  `meteredKwh` covers only contiguous observed electrical samples. Zero with
  zero measured intervals means no evidence.
- `announcementsWithoutPowerInput` counts callback differences when neither
  electrical source was supplied, including initial baselines. Missing data in
  a file cannot establish whether a live Flow fired.
- A reset is an attempted write captured in memory. Replay never feeds it back
  into the next observation. This keeps both versions on identical inputs.
- The runner compares the connection, decoder and hot water run recorder.
  It does not evaluate Autopilot policy or infer historical savings.
