"""Data-integrity baseline for a Lorcana Collector SQLite database.

Usage:  python -I scripts/audit/integrity.py prebuilt/lorcana.db
        python -I scripts/audit/integrity.py device.db      (pulled with adb, see README)

Every check prints a count of problem rows; "done" means all PROBLEM rows are 0.
INFO rows are context, not failures.
"""
import sqlite3
import sys

PROBLEMS = {
    "orphan collection_cards -> cards":
        "select count(*) from lorcana_collection_cards cc left join lorcana_cards c "
        "on c.Unique_ID = cc.card_id where c.id is null",
    "orphan collection_cards -> collections":
        "select count(*) from lorcana_collection_cards cc left join lorcana_collections l "
        "on l.id = cc.collection_id where l.id is null",
    "duplicate (collection, card) rows":
        "select count(*) from (select collection_id, card_id from lorcana_collection_cards "
        "group by 1, 2 having count(*) > 1)",
    "quantity != quantity_normal + quantity_foil":
        "select count(*) from lorcana_collection_cards where quantity != quantity_normal + quantity_foil",
    "orphan prices":
        "select count(*) from lorcana_card_prices p left join lorcana_cards c "
        "on c.Unique_ID = p.card_id where c.id is null",
    "foil-only card with usd NULL (shows $0 when offline/stale)":
        "select count(*) from lorcana_card_prices where usd is null and usd_foil is not null",
    "cards.price_usd disagrees with card_prices.usd":
        "select count(*) from lorcana_cards c join lorcana_card_prices p on p.card_id = c.Unique_ID "
        "where abs(coalesce(cast(c.price_usd as real), -1) - coalesce(p.usd, -1)) > 0.001",
    "cards whose Set_ID is not a known set":
        "select count(*) from lorcana_cards c left join lorcana_sets s on s.code = c.Set_ID where s.code is null",
    "duplicate Unique_ID":
        "select count(*) from (select Unique_ID from lorcana_cards group by 1 having count(*) > 1)",
}

INFO = {
    "PRAGMA integrity_check": "PRAGMA integrity_check",
    "cards": "select count(*) from lorcana_cards",
    "cards with numeric Set_ID (deleted by cleanupDuplicateCards!)":
        "select count(*) from lorcana_cards where Set_ID glob '[0-9]*'",
    "cards with no price at all": "select count(*) from lorcana_card_prices where usd is null and usd_foil is null",
    "oldest price": "select min(last_updated) from lorcana_card_prices",
    "newest price": "select max(last_updated) from lorcana_card_prices",
    "collection card_count column drift (column unused?)":
        "select count(*) from lorcana_collections l where card_count != "
        "(select coalesce(sum(quantity), 0) from lorcana_collection_cards where collection_id = l.id)",
}


def main(path: str) -> int:
    db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    failures = 0
    print(f"== {path}")
    print("-- PROBLEMS (target 0)")
    for label, sql in PROBLEMS.items():
        n = db.execute(sql).fetchone()[0]
        failures += n
        print(f"{n:8}  {label}")
    print("-- INFO")
    for label, sql in INFO.items():
        print(f"{str(db.execute(sql).fetchone()[0]):>8}  {label}")
    print(f"\nTOTAL PROBLEM ROWS: {failures}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "prebuilt/lorcana.db"))
