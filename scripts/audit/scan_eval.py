"""Score scanner accuracy and identify latency from a logcat capture.

1. Fill labels.csv (scan order, one row per card):   expected_id,condition
       FAB-242,foil-glare
       11-5,normal
2. adb logcat -c
   adb logcat -v epoch -s ReactNativeJS:I > scan_run.log
   Scan each card in labels.csv order. Hold each card until the app adds it
   (or ~10 s if nothing happens), then move to the next. Ctrl-C when done.
3. python -I scripts/audit/scan_eval.py labels.csv scan_run.log

Each card in labels.csv is matched to the first [ScanEval] event at or after
its turn whose result contains the expected id; anything else counts as a miss.
Reports top-1 accuracy (resolved straight to the right card), any-match rate
(right card in a multi-pick list), wrong-card rate, and identify latency.
"""
import csv
import json
import re
import statistics
import sys

EVENT = re.compile(r"\[ScanEval\] (\{.*\})")


def load_events(log_path):
    events = []
    with open(log_path, encoding="utf-8", errors="replace") as f:
        for line in f:
            m = EVENT.search(line)
            if m:
                try:
                    events.append(json.loads(m.group(1)))
                except json.JSONDecodeError:
                    pass
    return events


def main(labels_path, log_path):
    labels = list(csv.DictReader(open(labels_path, encoding="utf-8")))
    events = load_events(log_path)
    i = 0
    rows = []
    for lab in labels:
        want = lab["expected_id"].strip()
        outcome, ms = "missed", None
        # consume events until we see this card resolved (or the next card's id shows up)
        j = i
        while j < len(events):
            ev = events[j]
            j += 1
            if want in ev["ids"]:
                outcome = "top1" if ev["kind"] == "single" else "in-list"
                ms = ev["ms"]
                i = j
                break
            if ev["kind"] == "single" and ev["ids"]:
                outcome, ms = f"WRONG:{ev['ids'][0]}", ev["ms"]
                i = j
                break
        rows.append((want, lab.get("condition", ""), outcome, ms))

    for r in rows:
        print(f"{r[0]:10} {r[1]:14} {r[2]:20} {'' if r[3] is None else str(r[3]) + ' ms'}")
    n = len(rows)
    top1 = sum(r[2] == "top1" for r in rows)
    listed = sum(r[2] == "in-list" for r in rows)
    wrong = sum(r[2].startswith("WRONG") for r in rows)
    lat = [r[3] for r in rows if r[3] is not None]
    print(f"\ncards={n} top1={top1} ({top1 / n:.0%}) in-list={listed} wrong={wrong} missed={n - top1 - listed - wrong}")
    if lat:
        lat.sort()
        print(f"identify ms: median={statistics.median(lat):.0f} p90={lat[int(0.9 * (len(lat) - 1))]} max={lat[-1]}")
    by_cond = {}
    for r in rows:
        by_cond.setdefault(r[1], []).append(r[2] == "top1")
    print("top1 by condition: " + ", ".join(f"{k}={sum(v)}/{len(v)}" for k, v in sorted(by_cond.items())))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
