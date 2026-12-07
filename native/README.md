# C++ Host core

This directory contains the native core for the `private` branch rewrite.

## Layout

- `src/core.cpp` — state, session folding, aggregation, heuristic rules, injection, rule effects.
- `third_party/nlohmann/json.hpp` — vendored nlohmann/json 3.11.3 (MIT).
- `bin/cot-core.exe` — prebuilt Windows x86_64 binary (MinGW-w64 UCRT, static).
- `build.ps1` — reproducible local build.
- `tmp/` — compiler and test scratch space (ignored).

## Protocol

One process per call. Arguments: `<command> --state <state.json>`. Request JSON on stdin, response JSON on stdout.

| Command | Input | Output |
|---|---|---|
| `fold` | `sessionId`, `header`, `events`, `source`, optional `promptChars` | `records` |
| `ingest` | same as `fold` | `added`, `records` (merges and persists) |
| `panel` | `range` (`all`/`7d`/`30d`) | totals, groups, rules, injection, effects, recent |
| `stats` | optional `task` | `text`, `groups`, `totals` |
| `match` | `prompt`, `preset` | task signature and up to 2 matching trusted rules |
| `thresholds` | `prompt`, `preset` | adaptive warn/hard step thresholds from recorded turns |
| `feedback` | `ruleIds`, `tokens`, `steps`, `arm` | persist triggered-turn outcome counters for rule effects |
| `injection` | — | injection preview |
| `rules` | `action`: list/create/update/delete | `rules` / `rule` |
| `settings` | `autoBackfill`, `promptChars` | `settings` |
| `deleteSession` | `sessionId` | `removed` |
| `clearRecords` | — | `ok` |
| `export` | — | records, rules, totals |
| `backfillSet` | status fields | `backfill` |
| `status` | — | counts, settings, backfill |

State is the same schema as the JavaScript release, stored at `$DSH_HOME/cot-optimizer/state.json`. Writes use a temporary file plus replace.

## Build

```powershell
powershell -ExecutionPolicy Bypass -File native/build.ps1 -Cxx "C:\path\to\g++.exe"
```

The build needs MinGW-w64 g++ with C++17. `COT_CXX` or `-Cxx` selects the compiler; `g++` on `PATH` is used otherwise. The sandboxed Windows token may not be able to use the default temp directory, so the script points `TEMP`/`TMP` at `native/tmp`.

## Runtime constraint

The DSH host plugin is a Node module and the panel is browser JavaScript. A pure C/C++ module cannot be loaded as a DSH plugin, so this branch uses a **sidecar executable** called by `index.js`; the browser panel (`client.js`) is unchanged.
