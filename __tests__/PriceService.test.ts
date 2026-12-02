/**
 * Characterization tests for PriceService.getCardPrice, run against a copy of
 * the bundled database with the Lorcast API mocked.
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, seedPrice, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;

jest.mock('../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));

const mockFetchCard = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockSearchCards = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFetchAllSets = jest.fn<() => Promise<unknown[]>>();
const mockFetchAllCardsForSet = jest.fn<(...args: unknown[]) => Promise<unknown[]>>();
jest.mock('../src/services/LorcastAPIService', () => ({
  lorcastAPI: {
    fetchCard: (...a: unknown[]) => mockFetchCard(...a),
    searchCards: (...a: unknown[]) => mockSearchCards(...a),
    fetchAllSets: () => mockFetchAllSets(),
    fetchAllCardsForSet: (...a: unknown[]) => mockFetchAllCardsForSet(...a),
  },
}));

// Imported after the mocks are registered.
const {priceService} = require('../src/services/PriceService');

const cardRow = (id: string) => mockDb.all('SELECT * FROM lorcana_cards WHERE Unique_ID = ?', [id])[0];
const priceRow = (id: string) => mockDb.all('SELECT * FROM lorcana_card_prices WHERE card_id = ?', [id])[0];
const setPriceAge = (id: string, iso: string) =>
  mockDb.all('UPDATE lorcana_card_prices SET last_updated = ? WHERE card_id = ? RETURNING card_id', [iso, id]);

const offline = () => {
  mockFetchCard.mockResolvedValue(null); // LorcastAPIService.fetchCard swallows network errors and returns null
  mockSearchCards.mockRejectedValue(new Error('Network request failed'));
};

beforeEach(() => {
  mockDb = openTestDb();
  // Stale (older than 24h) stored prices; FAB-242 in the legacy foil-only shape (usd NULL).
  seedPrice(mockDb, 'SSK-158', {usd: 0.24, usd_foil: null});
  seedPrice(mockDb, 'FAB-242', {usd: null, usd_foil: 1526.15});
  mockFetchCard.mockReset();
  mockSearchCards.mockReset();
  mockFetchAllSets.mockReset();
  mockFetchAllCardsForSet.mockReset();
});
afterEach(() => mockDb.close());

describe('PriceService.getCardPrice', () => {
  it('serves a price cached within 24h without touching the network', async () => {
    setPriceAge('SSK-158', new Date().toISOString());
    const price = await priceService.getCardPrice(cardRow('SSK-158'));
    expect(price.usd).toBe('0.24');
    expect(mockFetchCard).not.toHaveBeenCalled();
  });

  it('refreshes a stale price from Lorcast and persists it with a history row', async () => {
    mockFetchCard.mockResolvedValue({name: 'x', prices: {usd: '0.27', usd_foil: '1.10'}, tcgplayer_id: 123});
    const before = mockDb.all('SELECT COUNT(*) n FROM lorcana_price_history WHERE card_id = ?', ['SSK-158'])[0].n;

    const price = await priceService.getCardPrice(cardRow('SSK-158'));

    expect(mockFetchCard).toHaveBeenCalledWith(5, 158);
    expect(price).toEqual({usd: '0.27', usd_foil: '1.10', tcgplayer_id: '123'});
    expect(priceRow('SSK-158').usd).toBe(0.27);
    expect(cardRow('SSK-158').price_usd).toBe('0.27');
    const after = mockDb.all('SELECT COUNT(*) n FROM lorcana_price_history WHERE card_id = ?', ['SSK-158'])[0].n;
    expect(after).toBe(Number(before) + 1);
  });

  it('uses the foil price as usd for Enchanted cards', async () => {
    mockFetchCard.mockResolvedValue({prices: {usd: '50.00', usd_foil: '146.43'}});
    const price = await priceService.getCardPrice(cardRow('URS-220'));
    expect(price.usd).toBe('146.43');
  });

  it('falls back to the foil price as usd for foil-only printings (Iconic)', async () => {
    mockFetchCard.mockResolvedValue({prices: {usd: null, usd_foil: '4166.67'}});
    const price = await priceService.getCardPrice(cardRow('FAB-242'));
    expect(price.usd).toBe('4166.67');
    expect(price.usd_foil).toBe('4166.67');
  });

  it('returns nulls when there is no stored price and Lorcast is unreachable', async () => {
    mockDb.all('DELETE FROM lorcana_card_prices WHERE card_id = ? RETURNING card_id', ['SSK-158']);
    offline();
    const price = await priceService.getCardPrice(cardRow('SSK-158'));
    expect(price).toEqual({usd: null, usd_foil: null, tcgplayer_id: null});
  });

  it('falls back to the last known price when the cache is stale and Lorcast is unreachable', async () => {
    offline();
    const price = await priceService.getCardPrice(cardRow('SSK-158'));
    expect(price.usd).toBe('0.24');
  });

  it('serves a foil-only last known price as usd when offline', async () => {
    offline();
    const price = await priceService.getCardPrice(cardRow('FAB-242'));
    expect(price.usd).toBe('1526.15');
    expect(price.usd_foil).toBe('1526.15');
  });

  it('does not write anything when it falls back to the last known price', async () => {
    offline();
    const before = priceRow('SSK-158');
    await priceService.getCardPrice(cardRow('SSK-158'));
    expect(priceRow('SSK-158')).toEqual(before);
  });
});

describe('PriceService.updateAllPrices (background daily refresh)', () => {
  const historyCount = (id: string) =>
    Number(mockDb.all('SELECT COUNT(*) n FROM lorcana_price_history WHERE card_id = ?', [id])[0].n);
  const lorcast = (code: string, collector: string, rarity: string, usd: string | null, usdFoil: string | null) => ({
    name: 'n', collector_number: collector, rarity, set: {code, name: 's'}, prices: {usd, usd_foil: usdFoil}, tcgplayer_id: 7,
  });

  beforeEach(() => {
    // Everything fresh except the cards a test makes stale.
    const now = new Date().toISOString();
    mockDb.all('UPDATE lorcana_card_prices SET last_updated = ? RETURNING card_id', [now]);
    mockDb.all(
      `INSERT INTO lorcana_card_prices (card_id, usd, usd_foil, tcgplayer_id, last_updated)
       SELECT Unique_ID, NULL, NULL, NULL, ? FROM lorcana_cards
       WHERE Unique_ID NOT IN (SELECT card_id FROM lorcana_card_prices) RETURNING card_id`,
      [now],
    );
    seedPrice(mockDb, 'SSK-158', {usd: 0.24, usd_foil: null});
    seedPrice(mockDb, 'FAB-242', {usd: null, usd_foil: 1526.15});
    mockFetchAllSets.mockResolvedValue([{code: '5'}, {code: '9'}]);
    mockFetchAllCardsForSet.mockImplementation(async (code: unknown) =>
      code === '5'
        ? [lorcast('5', '158', 'Rare', '0.31', '0.90'), lorcast('5', '23', 'Uncommon', '9.99', null)]
        : [lorcast('9', '242', 'Iconic', null, '4166.67')],
    );
  });

  it('refreshes stale cards from per-set listings, never one request per card', async () => {
    const result = await priceService.updateAllPrices(1);

    expect(mockFetchCard).not.toHaveBeenCalled();
    expect(mockSearchCards).not.toHaveBeenCalled();
    expect(mockFetchAllCardsForSet).toHaveBeenCalledTimes(2);
    expect(result).toEqual({updated: 2, skipped: 0});
    expect(priceRow('SSK-158')).toMatchObject({usd: 0.31, usd_foil: 0.9, tcgplayer_id: 7});
    expect(cardRow('SSK-158').price_usd).toBe('0.31');
    expect(priceRow('FAB-242')).toMatchObject({usd: 4166.67, usd_foil: 4166.67});
    expect(historyCount('SSK-158')).toBe(1);
  });

  it('leaves cards refreshed within the threshold alone', async () => {
    const before = priceRow('SSK-23');
    await priceService.updateAllPrices(1);
    expect(priceRow('SSK-23')).toEqual(before);
    expect(historyCount('SSK-23')).toBe(0);
  });

  it('counts stale cards that no set listing returned as skipped', async () => {
    seedPrice(mockDb, 'TFC-1', {usd: 0.1, usd_foil: null});
    const result = await priceService.updateAllPrices(1);
    expect(result).toEqual({updated: 2, skipped: 1});
  });

  it('keeps going when one set fails to download', async () => {
    mockFetchAllCardsForSet.mockImplementation(async (code: unknown) => {
      if (code === '5') {
        throw new Error('Network request failed');
      }
      return [lorcast('9', '242', 'Iconic', null, '4166.67')];
    });
    const result = await priceService.updateAllPrices(1);
    expect(result).toEqual({updated: 1, skipped: 1});
    expect(priceRow('SSK-158').usd).toBe(0.24);
  });
});
