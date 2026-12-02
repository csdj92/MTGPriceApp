/** Backup and restore of the user's own data, against a copy of the bundled database. */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;
jest.mock('../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));

const {createBackup, parseBackup, restoreBackup, summarizeBackup, BACKUP_FORMAT, BACKUP_VERSION} =
  require('../src/services/BackupService');

const T = '2026-11-30T10:00:00.000Z';
const seedUserData = () => {
  mockDb.all(
    `INSERT INTO lorcana_collections (id, name, description, created_at, updated_at, card_count) VALUES
       ('c-binder', 'Trade binder', 'for trades', ?, ?, 2), ('c-main', 'Main', NULL, ?, ?, 1) RETURNING id`,
    [T, T, T, T],
  );
  mockDb.all(
    `INSERT INTO lorcana_collection_cards (collection_id, card_id, quantity, quantity_normal, quantity_foil, added_at) VALUES
       ('c-binder', 'SSK-158', 3, 2, 1, ?), ('c-binder', 'FAB-242', 1, 0, 1, ?), ('c-main', 'SSK-1', 4, 4, 0, ?) RETURNING id`,
    [T, T, T],
  );
  mockDb.all(
    "INSERT INTO lorcana_decks (id, name, description, created_at, updated_at, card_count) VALUES ('d-1', 'Amber Steel', NULL, ?, ?, 4) RETURNING id",
    [T, T],
  );
  mockDb.all("INSERT INTO lorcana_deck_cards (deck_id, card_id, quantity, added_at) VALUES ('d-1', 'SSK-1', 4, ?) RETURNING id", [T]);
  mockDb.all("INSERT INTO lorcana_price_watchlist (card_id, target_buy, target_sell, created_at) VALUES ('FAB-242', 1000, 5000, ?) RETURNING card_id", [T]);
  mockDb.all("INSERT INTO lorcana_price_history (card_id, usd, usd_foil, recorded_at, first_scan) VALUES ('SSK-158', 0.24, NULL, ?, 1) RETURNING id", [T]);
  // Collected via collections, plus one marked collected without a collection row.
  mockDb.all("UPDATE lorcana_cards SET collected = 1 WHERE Unique_ID IN ('SSK-158', 'FAB-242', 'SSK-1', 'TFC-1') RETURNING Unique_ID");
};
const userData = () => ({
  collections: mockDb.all('SELECT * FROM lorcana_collections ORDER BY id'),
  collectionCards: mockDb.all('SELECT collection_id, card_id, quantity, quantity_normal, quantity_foil, added_at FROM lorcana_collection_cards ORDER BY collection_id, card_id'),
  decks: mockDb.all('SELECT * FROM lorcana_decks ORDER BY id'),
  deckCards: mockDb.all('SELECT deck_id, card_id, quantity, added_at FROM lorcana_deck_cards ORDER BY deck_id, card_id'),
  watchlist: mockDb.all('SELECT * FROM lorcana_price_watchlist ORDER BY card_id'),
  history: mockDb.all('SELECT card_id, usd, usd_foil, recorded_at, first_scan FROM lorcana_price_history ORDER BY id'),
  collected: mockDb.all('SELECT Unique_ID FROM lorcana_cards WHERE collected = 1 ORDER BY Unique_ID').map(r => r.Unique_ID),
});
const scrambleUserData = () => {
  mockDb.all("DELETE FROM lorcana_collection_cards WHERE card_id = 'SSK-1' RETURNING id");
  mockDb.all("UPDATE lorcana_collections SET name = 'Renamed' WHERE id = 'c-binder' RETURNING id");
  mockDb.all("INSERT INTO lorcana_collections (id, name, created_at, updated_at) VALUES ('c-new', 'Made after the backup', ?, ?) RETURNING id", [T, T]);
  mockDb.all('DELETE FROM lorcana_decks RETURNING id');
  mockDb.all('DELETE FROM lorcana_deck_cards RETURNING id');
  mockDb.all("UPDATE lorcana_cards SET collected = 1 WHERE Unique_ID = 'URS-1' RETURNING Unique_ID");
  mockDb.all("UPDATE lorcana_cards SET collected = 0 WHERE Unique_ID = 'TFC-1' RETURNING Unique_ID");
};

beforeEach(() => {
  mockDb = openTestDb();
  seedUserData();
});
afterEach(() => mockDb.close());

describe('backup and restore', () => {
  it('restores exactly what was backed up, through the JSON file format', async () => {
    const before = userData();
    const file = JSON.stringify(await createBackup());

    scrambleUserData();
    expect(userData()).not.toEqual(before);

    await restoreBackup(parseBackup(file));
    expect(userData()).toEqual(before);
  });

  it('summarizes what a backup contains (shown before restoring)', async () => {
    const summary = summarizeBackup(await createBackup());
    expect(summary).toMatchObject({collections: 2, collectionCards: 3, cardCopies: 8, decks: 1, watchlist: 1, priceHistory: 1});
  });

  it('does not include the card catalog or prices, only user data', async () => {
    const backup = await createBackup();
    expect(Object.keys(backup.tables).sort()).toEqual(
      ['lorcana_collection_cards', 'lorcana_collections', 'lorcana_deck_cards', 'lorcana_decks', 'lorcana_price_history', 'lorcana_price_watchlist'].sort(),
    );
    expect(backup).toMatchObject({format: BACKUP_FORMAT, version: BACKUP_VERSION});
  });

  it('changes nothing when a backup fails partway (all or nothing)', async () => {
    const backup = JSON.parse(JSON.stringify(await createBackup()));
    backup.tables.lorcana_collection_cards.push({collection_id: 'c-main', card_id: null, quantity: 1, added_at: T}); // card_id is NOT NULL
    scrambleUserData();
    const before = userData();

    await expect(restoreBackup(parseBackup(JSON.stringify(backup)))).rejects.toThrow();
    expect(userData()).toEqual(before);
  });

  it('ignores columns this version does not know and tolerates missing optional ones', async () => {
    const backup = JSON.parse(JSON.stringify(await createBackup()));
    for (const row of backup.tables.lorcana_collections) {
      row.added_in_a_future_version = 'x';
      delete row.description;
    }
    await restoreBackup(parseBackup(JSON.stringify(backup)));
    expect(mockDb.all('SELECT name, description FROM lorcana_collections ORDER BY id')).toEqual([
      {name: 'Trade binder', description: null},
      {name: 'Main', description: null},
    ]);
  });
});

describe('parseBackup', () => {
  it.each([
    ['not JSON', 'hello', /not a Lorcana Collector backup/],
    ['some other JSON file', '{"cards": []}', /not a Lorcana Collector backup/],
    ['a backup from a newer app version', JSON.stringify({format: BACKUP_FORMAT, version: BACKUP_VERSION + 1, tables: {}}), /newer version/],
    ['a backup with a damaged table', JSON.stringify({format: BACKUP_FORMAT, version: BACKUP_VERSION, tables: {lorcana_collections: 'x'}}), /damaged/],
  ])('rejects %s with a clear message', (_label, text, message) => {
    expect(() => parseBackup(text)).toThrow(message);
  });
});
