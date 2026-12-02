# Audit baselines

Re-run these **before and after** every change. Write the numbers into the table at the bottom.

| Script | Measures | Needs |
|---|---|---|
| `integrity.py <db>` | Database problem rows (target: 0) | Python |
| `price_check.py <db> <out.json>` | Stored price compared with live Lorcast, 30-card stratified sample (seeded) | Python, network |
| `scan_eval.py labels.csv scan_run.log` | Scanner first-guess accuracy and identify latency | Phone, adb, debug or release build with the `[ScanEval]` log line |

Run Python with `-I`: `python -I scripts/audit/integrity.py prebuilt/lorcana.db`

## Pull the on-device database (debug build only)

```sh
adb exec-out run-as com.lorcanacollector cat databases/lorcana.db > device.db
python -I scripts/audit/integrity.py device.db
```

## Cold start (run 10 times, report the median `TotalTime`)

```sh
adb shell am force-stop com.lorcanacollector
adb shell am start -W -n com.lorcanacollector/.MainActivity | grep -E "TotalTime|WaitTime"
```
First launch after install, which copies `lorcana.db` from the assets, is a separate number:
```sh
adb shell pm clear com.lorcanacollector
adb shell am start -W -n com.lorcanacollector/.MainActivity | grep TotalTime
```
`TotalTime` only measures until the first frame is drawn. To time until the app is actually usable, run
`adb logcat -v epoch -s ReactNativeJS:I` and note when the loading screen disappears.

## Scanner photo set (24 physical cards, scanned live, same phone, same desk)

Fill `labels.csv` in scan order. Use real cards. The point is to cover the cases where matching is hard:

| # | What | Why it's in the set | condition |
|---|---|---|---|
| 4 | Plain commons or uncommons, 4 different sets, including 1 Winterspell (set 11) | Easy cases; set 11 is stored with a numeric Set_ID | `normal` |
| 3 | Same character, different versions (for example 3 different "Mickey Mouse" cards) | Tests the subtitle/version matching | `same-name` |
| 3 | Same collector number in different sets (for example #5 from TFC, ROF, URS) | Tests that the set number is read correctly | `same-number` |
| 3 | Enchanted or Iconic (foil, full art) | Foil glare; these cards have foil-only prices | `foil-glare` |
| 2 | Cold foil versions of normal cards | Glare on a normal layout | `foil-glare` |
| 3 | Promos (P1, P2, or D23) | The OCR collector-number regex can't read `25/P1`, so these fall back to name matching | `promo` |
| 2 | Dim room light | Low light | `low-light` |
| 2 | Card in a toploader or sleeve | Glare and reflections | `sleeved` |
| 2 | Held at an angle (about 30°) | Perspective distortion | `angled` |

## Baseline log

| Date | Commit | Integrity problem rows | Price median drift | Foil-only prices NULL | Scan top-1 | Identify median ms | Cold start median ms |
|---|---|---|---|---|---|---|---|
| 2026-12-02 | 8d5bbad (shipped) | 331 | 14.6% exact-printing (12/30 stored NULL) | 329 | _phone needed_ | _phone needed_ | _phone needed_ |
| 2026-12-02 | eb30432 | 0 | 0.0% (0/30 NULL) | 0 | _phone needed_ | _phone needed_ | _phone needed_ |

Matching-stage accuracy (no phone needed) is tracked by `__tests__/identify.test.ts`; see commit eb30432 for before/after.

## Pending phone validation: native name filter (`LiveOcr.kt`)

`__tests__/identify.test.ts` mirrors the native filters. 187 of 3,519 card names (5.3%) can never be emitted as a name:
- **Characters:** 179 names contain `!`, `&`, `.`, digits, or `’` (`Ambush!`, `Belle & Beast`, `B.E.N.`, `99 Puppies`). `LORCANA_NAME_REGEX` only allows `A-Z`, whitespace, `'`, `,` and `-`.
- **Keyword filter:** 8 names are rejected because `KEYWORD_FILTER` matches substrings, not whole words (`Black Heron`, `Chemical Reaction`, `The Mob Song`, `Zero to Hero`).
- **Subtitles:** 93 subtitles in `"quotes"` are dropped by `LORCANA_VERSION_REGEX`.

These cards can only be identified through the collector-number line. The candidate fix is to add `\b` word boundaries to `KEYWORD_FILTER`, and allow `!&.’"` and digits in the name and version regexes. Caps-lock ability names in the card text also pass the name filter and compete for the name slot, so the change can lower accuracy as well as raise it. **Apply it only with a before/after run of the photo set above.**
