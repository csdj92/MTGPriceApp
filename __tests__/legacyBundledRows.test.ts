/** One-time removal of the dev collection rows that shipped inside the old bundled DB. */
import {afterEach, beforeEach, describe, expect, it} from '@jest/globals';
import {openTestDb, TestDb} from '../testing/sqliteTestDb';
import {LEGACY_BUNDLED_COLLECTION_ROWS, LEGACY_BUNDLED_PRICE_HISTORY} from '../src/data/legacyBundledRows';
import {removeLegacyBundledRows, LEGACY_CLEANUP_SETTING} from '../src/services/migrations/legacyBundledRows';

let db: TestDb;

const insertRow = (r: readonly [string, string, number, number, number, string]) =>
  db.all(
    `INSERT INTO lorcana_collection_cards (collection_id, card_id, quantity, quantity_normal, quantity_foil, added_at)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    [...r],
  );
const rowsFor = (cardId: string) => db.all('SELECT * FROM lorcana_collection_cards WHERE card_id = ?', [cardId]);
const collected = (cardId: string) => db.all('SELECT collected FROM lorcana_cards WHERE Unique_ID = ?', [cardId])[0]?.collected;

// Recreate what an install of the old build looks like: every legacy row present and its card marked collected.
beforeEach(() => {
  db = openTestDb();
  const collectionIds = new Set([...LEGACY_BUNDLED_COLLECTION_ROWS.map(r => r[0]), 'user-collection']);
  for (const id of collectionIds) {
    db.all(
      `INSERT INTO lorcana_collections (id, name, created_at, updated_at)
       VALUES (?, ?, '2026-02-28T00:00:00.000Z', '2026-02-28T00:00:00.000Z') RETURNING id`,
      [id, `Collection ${id}`],
    );
  }
  for (const r of LEGACY_BUNDLED_COLLECTION_ROWS) {
    insertRow(r);
    db.all('UPDATE lorcana_cards SET collected = 1 WHERE Unique_ID = ? RETURNING id', [r[1]]);
  }
  for (const [cardId, recordedAt] of LEGACY_BUNDLED_PRICE_HISTORY) {
    db.all(
      'INSERT INTO lorcana_price_history (card_id, usd, recorded_at, first_scan) VALUES (?, 1, ?, 1) RETURNING id',
      [cardId, recordedAt],
    );
  }
});
afterEach(() => db.close());

// three legacy rows for three different cards
const [untouched, edited, alsoOwned] = LEGACY_BUNDLED_COLLECTION_ROWS.slice(-3);

describe('removeLegacyBundledRows', () => {
  it('removes every legacy row that is still exactly as shipped', async () => {
    const result = await removeLegacyBundledRows(db);
    expect(result.removedRows).toBe(LEGACY_BUNDLED_COLLECTION_ROWS.length);
    expect(db.all('SELECT COUNT(*) n FROM lorcana_collection_cards')[0].n).toBe(0);
    expect(rowsFor(untouched[1])).toHaveLength(0);
    expect(db.all('SELECT COUNT(*) n FROM lorcana_price_history')[0].n).toBe(0);
  });

  it('clears the collected flag on those cards', async () => {
    await removeLegacyBundledRows(db);
    expect(collected(untouched[1])).toBe(0);
  });

  it('keeps a legacy row the user has changed since (their copies win)', async () => {
    db.all('UPDATE lorcana_collection_cards SET quantity = 3, quantity_normal = 3 WHERE card_id = ? RETURNING id', [
      edited[1],
    ]);
    await removeLegacyBundledRows(db);
    expect(rowsFor(edited[1])).toHaveLength(1);
    expect(collected(edited[1])).toBe(1);
  });

  it('keeps the collected flag when the user also has the card in another collection', async () => {
    insertRow(['user-collection', alsoOwned[1], 1, 1, 0, '2026-11-30T10:00:00.000Z']);
    await removeLegacyBundledRows(db);
    expect(rowsFor(alsoOwned[1])).toHaveLength(1);
    expect(collected(alsoOwned[1])).toBe(1);
  });

  it("never touches the user's own rows or price history", async () => {
    insertRow(['user-collection', 'SSK-158', 2, 1, 1, '2026-11-30T10:00:00.000Z']);
    db.all("INSERT INTO lorcana_price_history (card_id, usd, recorded_at) VALUES ('SSK-158', 1, '2026-11-30T10:00:00.000Z') RETURNING id");
    await removeLegacyBundledRows(db);
    expect(rowsFor('SSK-158')).toHaveLength(1);
    expect(db.all("SELECT COUNT(*) n FROM lorcana_price_history WHERE card_id = 'SSK-158'")[0].n).toBe(1);
  });

  it('runs once: a second call is a no-op even if matching rows reappear', async () => {
    await removeLegacyBundledRows(db);
    expect(db.all('SELECT value FROM lorcana_app_settings WHERE key = ?', [LEGACY_CLEANUP_SETTING])).toHaveLength(1);
    insertRow(untouched);
    const second = await removeLegacyBundledRows(db);
    expect(second).toEqual({skipped: true, removedRows: 0});
    expect(rowsFor(untouched[1])).toHaveLength(1);
  });
});
