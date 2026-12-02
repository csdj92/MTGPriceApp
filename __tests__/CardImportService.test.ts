/** CardImportService.importSet against a copy of the bundled DB, Lorcast mocked. */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, seedPrice, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;
const mockFetchAllCardsForSet = jest.fn<(...args: unknown[]) => Promise<unknown[]>>();

jest.mock('../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));
jest.mock('../src/services/LorcastAPIService', () => ({
  lorcastAPI: {fetchAllCardsForSet: (...a: unknown[]) => mockFetchAllCardsForSet(...a)},
}));

const {cardImportService} = require('../src/services/CardImportService');

const lorcastCard = (over: Record<string, unknown>) => ({
  id: 'crd_x',
  name: 'Test Card',
  version: 'Version',
  collector_number: '1',
  set: {id: 'set_99', code: '99', name: 'Future Set'},
  rarity: 'Common',
  ink: 'Amber',
  inkwell: true,
  type: ['Character'],
  cost: 1,
  prices: {usd: '0.10', usd_foil: '0.50'},
  image_uris: {digital: {normal: 'https://example.test/x.avif'}},
  ...over,
});

const card = (id: string) => mockDb.all('SELECT * FROM lorcana_cards WHERE Unique_ID = ?', [id])[0];
const price = (id: string) => mockDb.all('SELECT * FROM lorcana_card_prices WHERE card_id = ?', [id])[0];

beforeEach(() => {
  mockDb = openTestDb();
  seedPrice(mockDb, 'SSK-158', {usd: 0.24, usd_foil: null});
  mockFetchAllCardsForSet.mockReset();
});
afterEach(() => mockDb.close());

describe('CardImportService.importSet', () => {
  it('adds new cards for a set not in the database, keyed by the numeric set code', async () => {
    mockFetchAllCardsForSet.mockResolvedValue([lorcastCard({})]);
    const result = await cardImportService.importSet('99');
    expect(result).toEqual({added: 1, updated: 0, skipped: 0});
    expect(card('99-1')).toMatchObject({Name: 'Test Card - Version', Set_ID: '99', Set_Num: 99, Card_Num: 1, collected: 0});
    expect(price('99-1')).toMatchObject({usd: 0.1, usd_foil: 0.5});
  });

  it('updates an existing card in place and preserves its collected flag', async () => {
    mockDb.all("UPDATE lorcana_cards SET collected = 1 WHERE Unique_ID = 'SSK-158' RETURNING id");
    const [base, version] = String(card('SSK-158').Name).split(' - ');
    mockFetchAllCardsForSet.mockResolvedValue([
      lorcastCard({name: base, version,
        collector_number: '158', set: {id: 's5', code: '5', name: 'Shimmering Skies'}, rarity: 'Rare',
        prices: {usd: '0.31', usd_foil: '0.90'}}),
    ]);
    const result = await cardImportService.importSet('5');
    expect(result.updated).toBe(1);
    expect(card('SSK-158')).toMatchObject({price_usd: '0.31', collected: 1});
    expect(price('SSK-158').usd).toBe(0.31);
  });

  it('clears both price tables when Lorcast drops a price, so screens cannot disagree', async () => {
    const [base, version] = String(card('SSK-158').Name).split(' - ');
    mockFetchAllCardsForSet.mockResolvedValue([
      lorcastCard({name: base, version, collector_number: '158',
        set: {id: 's5', code: '5', name: 'Shimmering Skies'}, rarity: 'Rare', prices: {usd: null, usd_foil: null}}),
    ]);
    await cardImportService.importSet('5');
    expect(card('SSK-158').price_usd).toBeNull();
    expect(price('SSK-158')).toMatchObject({usd: null, usd_foil: null});
  });

  it('stores the foil price as usd for foil-only printings', async () => {
    mockFetchAllCardsForSet.mockResolvedValue([
      lorcastCard({collector_number: '242', rarity: 'Iconic', prices: {usd: null, usd_foil: '4166.67'}}),
    ]);
    await cardImportService.importSet('99');
    expect(card('99-242').price_usd).toBe('4166.67');
    expect(price('99-242').usd).toBe(4166.67);
  });

  it('stores the foil price as usd for Enchanted cards, matching PriceService', async () => {
    mockFetchAllCardsForSet.mockResolvedValue([
      lorcastCard({collector_number: '210', rarity: 'Enchanted', prices: {usd: '40.00', usd_foil: '120.00'}}),
    ]);
    await cardImportService.importSet('99');
    expect(card('99-210').price_usd).toBe('120.00');
  });
});
