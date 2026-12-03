/** Search tab: typed queries, numbers, filters and ranking against the real catalog. */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, seedPrice, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;
jest.mock('../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));

const {
  searchCatalog,
  canSearch,
  parseQuery,
  suggestNames,
  listSets,
  getOwnedCopies,
  EMPTY_FILTERS,
} = require('../src/services/cardBrowseSearch');

const ids = (r: {cards: {Unique_ID: string}[]}) => r.cards.map(c => c.Unique_ID);
const names = (r: {cards: {Name: string}[]}) => r.cards.map(c => c.Name);
const T = '2026-12-03T00:00:00.000Z';

beforeEach(() => {
  mockDb = openTestDb();
});
afterEach(() => mockDb.close());

describe('parseQuery / canSearch', () => {
  it('splits words from card numbers', () => {
    expect(parseQuery("Merlin's  shop 221")).toEqual({
      words: ['merlins', 'shop'],
      numbers: [{set: null, num: 221, text: '221'}],
    });
    expect(parseQuery('14-221').numbers).toEqual([{set: '14', num: 221, text: '14-221'}]);
    expect(parseQuery('tfc/40').numbers).toEqual([{set: 'tfc', num: 40, text: 'tfc/40'}]);
  });

  it('needs two letters, a number, or a filter', () => {
    expect(canSearch('e', EMPTY_FILTERS)).toBe(false);
    expect(canSearch('ed', EMPTY_FILTERS)).toBe(true);
    expect(canSearch('5', EMPTY_FILTERS)).toBe(true);
    expect(canSearch('', {...EMPTY_FILTERS, ownedOnly: true})).toBe(true);
  });
});

describe('searchCatalog', () => {
  it('finds a name with words from the subtitle, in any order', async () => {
    expect(ids(await searchCatalog('elsa queen regent'))).toContain('TFC-40');
    expect(ids(await searchCatalog('regent elsa'))).toContain('TFC-40');
  });

  it('ignores apostrophes', async () => {
    expect(names(await searchCatalog('merlins wand'))).toContain("Merlin's Wand");
  });

  it('puts the card itself before cards that only contain the word', async () => {
    const r = await searchCatalog('elsa');
    expect(r.cards.slice(0, 10).every((c: {Name: string}) => c.Name.startsWith('Elsa'))).toBe(true);
  });

  it('finds a card by set and number', async () => {
    expect(ids(await searchCatalog('14-221'))).toEqual(['14-221']);
    expect(ids(await searchCatalog('14/221'))).toEqual(['14-221']);
    expect(ids(await searchCatalog('TFC-40'))).toEqual(['TFC-40']);
  });

  it('a bare number matches card numbers and numbers in names', async () => {
    const r = await searchCatalog('99');
    expect(names(r)).toContain('99 Puppies');
    expect(r.cards.some((c: {Card_Num: number}) => c.Card_Num === 99)).toBe(true);
  });

  it('matches classifications, e.g. "princess"', async () => {
    expect(ids(await searchCatalog('princess'))).toContain('TFC-3');
  });

  it('filters by ink and set', async () => {
    const r = await searchCatalog('elsa', {...EMPTY_FILTERS, inks: ['Amethyst'], setId: 'TFC'});
    expect(r.total).toBeGreaterThan(0);
    expect(r.cards.every((c: {Color: string; Set_ID: string}) => c.Color.includes('Amethyst') && c.Set_ID === 'TFC')).toBe(true);
  });

  it('shows owned counts and can list only owned cards', async () => {
    mockDb.all(
      `INSERT INTO lorcana_collections (id, name, created_at, updated_at) VALUES ('set-tfc', 'TFC', ?, ?) RETURNING id`,
      [T, T],
    );
    mockDb.all(
      `INSERT INTO lorcana_collection_cards (collection_id, card_id, quantity, quantity_normal, quantity_foil, added_at)
       VALUES ('set-tfc', 'TFC-40', 3, 2, 1, ?) RETURNING id`,
      [T],
    );
    const all = await searchCatalog('elsa');
    expect(all.cards.find((c: {Unique_ID: string}) => c.Unique_ID === 'TFC-40').owned).toBe(3);
    expect(all.cards.find((c: {Unique_ID: string}) => c.Unique_ID === 'TFC-41').owned).toBe(0);

    const owned = await searchCatalog('', {...EMPTY_FILTERS, ownedOnly: true});
    expect(ids(owned)).toEqual(['TFC-40']);
    expect(await getOwnedCopies('TFC-40')).toEqual({collectionId: 'set-tfc', normal: 2, foil: 1});
    expect(await getOwnedCopies('TFC-41')).toBeNull();
  });

  it('sorts by stored price', async () => {
    seedPrice(mockDb, 'TFC-41', {usd: 90000, usd_foil: 99000});
    seedPrice(mockDb, 'TFC-40', {usd: 80000, usd_foil: null});
    const r = await searchCatalog('elsa', {...EMPTY_FILTERS, sort: 'price'});
    expect(ids(r).slice(0, 2)).toEqual(['TFC-41', 'TFC-40']);
  });

  it('caps the list but reports the full count', async () => {
    const r = await searchCatalog('', {...EMPTY_FILTERS, inks: ['Amber']});
    expect(r.cards.length).toBe(200);
    expect(r.total).toBeGreaterThan(200);
  });

  it('returns nothing for a too-short query', async () => {
    expect(await searchCatalog('e')).toEqual({cards: [], total: 0});
  });
});

describe('suggestNames / listSets', () => {
  it('suggests the name for a typo', () => {
    expect(suggestNames('cinderela', ['Cinderella', 'Elsa', 'Mulan'])).toEqual(['Cinderella']);
    expect(suggestNames('zzzzzz', ['Cinderella'])).toEqual([]);
  });

  it('lists sets newest first with promos last', async () => {
    const sets = await listSets();
    expect(sets[0]).toEqual({setId: '14', name: 'Hyperia City', setNum: 14});
    expect(sets[sets.length - 1].setNum).toBeNull();
  });
});
