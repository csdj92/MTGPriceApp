/** Edits to the scan list apply to the collection for cards the scanner added. */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;
jest.mock('../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));
jest.mock('../src/services/LorcanaService', () => ({addCardToLorcanaCollection: jest.fn()}));

const {planCollectionSync, removeCopiesFromCollection} = require('../src/services/scanCollectionSync');

describe('planCollectionSync', () => {
  const synced = new Map([
    ['14-221', {collectionId: 'set-14', normal: 1, foil: 0}],
    ['14-236', {collectionId: 'set-14', normal: 2, foil: 0}],
  ]);

  it('takes back every copy the scanner added when the card is removed from the list', () => {
    const list = new Map([['14-236', {normal: 2, foil: 0}]]); // 14-221 (the wrong Toulouse) removed
    expect(planCollectionSync(synced, list)).toEqual([{cardId: '14-221', collectionId: 'set-14', normal: -1, foil: 0}]);
  });

  it('applies +/- and the foil toggle', () => {
    const list = new Map([
      ['14-221', {normal: 0, foil: 1}], // toggled to foil
      ['14-236', {normal: 3, foil: 0}], // +1
    ]);
    expect(planCollectionSync(synced, list)).toEqual([
      {cardId: '14-221', collectionId: 'set-14', normal: -1, foil: 1},
      {cardId: '14-236', collectionId: 'set-14', normal: 1, foil: 0},
    ]);
  });

  it('changes nothing for unchanged cards or cards the scanner did not add (typed searches)', () => {
    const list = new Map([
      ['14-221', {normal: 1, foil: 0}],
      ['14-236', {normal: 2, foil: 0}],
      ['TFC-1', {normal: 1, foil: 0}],
    ]);
    expect(planCollectionSync(synced, list)).toEqual([]);
  });
});

describe('removeCopiesFromCollection', () => {
  const T = '2026-12-02T16:00:00.000Z';
  beforeEach(() => {
    mockDb = openTestDb();
    mockDb.all(
      `INSERT INTO lorcana_collections (id, name, created_at, updated_at) VALUES ('set-14', 'Set 14', ?, ?), ('binder', 'Binder', ?, ?) RETURNING id`,
      [T, T, T, T],
    );
    mockDb.all(
      `INSERT INTO lorcana_collection_cards (collection_id, card_id, quantity, quantity_normal, quantity_foil, added_at) VALUES
         ('set-14', '14-236', 3, 2, 1, ?), ('set-14', '14-221', 1, 1, 0, ?), ('set-14', '14-227', 1, 1, 0, ?), ('binder', '14-227', 1, 1, 0, ?) RETURNING id`,
      [T, T, T, T],
    );
    mockDb.all("UPDATE lorcana_cards SET collected = 1 WHERE Unique_ID IN ('14-236', '14-221', '14-227') RETURNING Unique_ID");
  });
  afterEach(() => mockDb.close());

  const row = (cardId: string, collectionId = 'set-14') =>
    mockDb.all('SELECT quantity, quantity_normal, quantity_foil FROM lorcana_collection_cards WHERE card_id = ? AND collection_id = ?', [cardId, collectionId])[0];
  const collected = (cardId: string) =>
    (mockDb.all('SELECT collected FROM lorcana_cards WHERE Unique_ID = ?', [cardId])[0] as {collected: number}).collected;

  it('removes some copies and keeps the rest', async () => {
    await removeCopiesFromCollection('14-236', 'set-14', 1, 0);
    expect(row('14-236')).toEqual({quantity: 2, quantity_normal: 1, quantity_foil: 1});
    expect(collected('14-236')).toBe(1);
  });

  it('deletes the row and unmarks the card when no copies are left', async () => {
    await removeCopiesFromCollection('14-221', 'set-14', 1, 0);
    expect(row('14-221')).toBeUndefined();
    expect(collected('14-221')).toBe(0);
  });

  it('keeps the card marked collected if another collection still has it', async () => {
    await removeCopiesFromCollection('14-227', 'set-14', 1, 0);
    expect(row('14-227')).toBeUndefined();
    expect(collected('14-227')).toBe(1);
  });

  it('never goes below zero (copies already removed elsewhere)', async () => {
    await removeCopiesFromCollection('14-236', 'set-14', 5, 0);
    expect(row('14-236')).toEqual({quantity: 1, quantity_normal: 0, quantity_foil: 1});
  });
});
