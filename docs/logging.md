# Logging

`Log` is the only print path. It wraps `console.log` with a color and the tick. Levels, from quietest to loudest:

| Level | Shows |
| --- | --- |
| `error` | errors only |
| `warn` | errors and warnings |
| `info` | errors, warnings, info, and console-command replies (the default) |
| `debug` | everything |

The default is the constant `DEFAULT_LOG_LEVEL` in `src/lib/log.ts` (`"info"`). Set a runtime override with:

```js
Memory.LOG_LEVEL = "debug"
```

Use `"error"`, `"warn"`, `"info"`, or `"debug"`. A missing value, or any other string, falls back to the default. The level is not stored on `Memory.settings`.

`Log.debug`, `Log.info`, `Log.warn` / `Log.warning`, `Log.error`, and `Log.console` take a string or a function. The function runs only when that level is enabled, so a disabled debug line does not build its string:

```js
Log.debug(() => `City ${city}: stored energy: ${storedEnergy}`)
```

`Log.warning` is the same level as `Log.warn`. `Log.console` is info, used for replies to commands typed in the console.

## What moved

Active `Log.*` calls were classified, then periodic status and tracing were demoted to debug. Errors, warnings that ask for a human, and economy or military milestones stayed where they were.

### Per-tick or periodic routine status (now debug)

These fired on a schedule or whenever a search missed, and dominated a fast run.

| Call | Was | Why |
| --- | --- | --- |
| City stored energy and upgraders requested | info | Every 50 ticks (500 at RCL 8) |
| City stored energy and builders requested | info | Same logistics pass, while the bank is a container |
| Searching for new remotes | info | Remote search heartbeat |
| Remote profit, spawn time, energy per spawn | info | Printed for each candidate during that search |
| No valid remotes found | info | The miss case of that search |
| No valid rooms in range for expansion | info | Expansion search miss |
| No remotes to remove (city spawn pressure, and CPU drop) | info | The miss case of a drop |
| No link placement for a controller or source | info | Room plan could not place a link |
| No route from creep to target | info | Pathing miss while moving |
| Ally segment id missing (`simpleAllies`) | warning | `readAllySegment` hits this on every run until the id is set |

### Debug tracing (now debug)

| Call | Was | Why |
| --- | --- | --- |
| Action success dump (`fn.toString()`) | info | Opt-in trace of one creep action |
| Unexpected action result | info | Per failed action, includes `toString()` |
| Pathing failure after repeated misses | warning | Repeats for a stuck creep |
| Quad found no form point | info | Formation attempt |
| Profiler skipped a function with no name | info | Profiler setup trace |

### Stayed at info or above

- **Errors** (25 call sites): bucket too low, uncaught city exceptions, missing recipes or boosts, invalid console arguments, creeps that cannot find a target or route, a source missing from memory, and ally-segment parse failures. Unchanged.
- **Warnings** (4): nuclear launch, an unassigned power creep (every 500 ticks), no allies for `simpleAllies` (every 1000 ticks), and room-data storage running low.
- **Milestones** (info): emergency miner, transporter, or runner; a remote added or removed; market sends and sales; a power bank; a quad spawn or a request for one; spawn pressure dropping a remote; a remote dropped for a threat or an unreachable source.
- **One-time init** (info): "Resetting cache..." and "Cache reset complete" on a global reset.
- **Console commands** (`Log.console`, and the `RemoveJunk` / `CleanCities` info lines): only run when someone types the command. They stay visible at the default level.

Commented-out `Log` and `console.log` lines were left commented. Test files print their own harness lines and were not changed.

### Left as info on purpose

`No valid rooms in range for quad` stays info. It runs when a quad deploy cannot find a city in range, which is a failed order rather than a periodic status line.
