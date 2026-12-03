/**
 * The once-a-day price refresh, shared by app startup and the background job
 * (Android WorkManager -> headless JS task 'PriceRefresh').
 */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, seedPrice, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;
jest.mock('../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));

const mockFetchCard = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFetchAllSets = jest.fn<() => Promise<unknown[]>>();
const mockFetchAllCardsForSet = jest.fn<(...args: unknown[]) => Promise<unknown[]>>();
jest.mock('../src/services/LorcastAPIService', () => ({
  lorcastAPI: {
    fetchCard: (...a: unknown[]) => mockFetchCard(...a),
    searchCards: async () => [],
    fetchAllSets: () => mockFetchAllSets(),
    fetchAllCardsForSet: (...a: unknown[]) => mockFetchAllCardsForSet(...a),
  },
}));

const {runDailyPriceRefreshIfDue, LAST_PRICE_UPDATE_KEY} = require('../src/services/dailyPriceRefresh');

const HOUR = 3600 * 1000;
const setLastUpdate = (msAgo: number | null) => {
  mockDb.all('DELETE FROM lorcana_app_settings WHERE key = ? RETURNING key', [LAST_PRICE_UPDATE_KEY]);
  if (msAgo !== null) {
    mockDb.all('INSERT INTO lorcana_app_settings (key, value) VALUES (?, ?) RETURNING key', [
      LAST_PRICE_UPDATE_KEY,
      new Date(Date.now() - msAgo).toISOString(),
    ]);
  }
};
const lastUpdate = () =>
  mockDb.all('SELECT value FROM lorcana_app_settings WHERE key = ?', [LAST_PRICE_UPDATE_KEY])[0]?.value as string | undefined;

beforeEach(() => {
  mockDb = openTestDb();
  // Prices two days old, so the refresh has work to do.
  mockDb.all('UPDATE lorcana_card_prices SET last_updated = ? RETURNING card_id', [new Date(Date.now() - 48 * HOUR).toISOString()]);
  for (const m of [mockFetchCard, mockFetchAllSets, mockFetchAllCardsForSet]) {
    m.mockReset();
  }
  mockFetchAllSets.mockResolvedValue([{code: '5'}]);
  mockFetchAllCardsForSet.mockResolvedValue([
    {name: 'n', collector_number: '1', rarity: 'Common', set: {code: '5', name: 's'}, prices: {usd: '1.00', usd_foil: null}, tcgplayer_id: 1},
  ]);
});
afterEach(() => mockDb.close());

describe('runDailyPriceRefreshIfDue', () => {
  it('refreshes by set and records the time when the last refresh is over a day old', async () => {
    setLastUpdate(25 * HOUR);
    const result = await runDailyPriceRefreshIfDue();

    expect(result.ran).toBe(true);
    expect(result.updated).toBeGreaterThan(0);
    expect(mockFetchAllCardsForSet).toHaveBeenCalledTimes(1);
    expect(mockFetchCard).not.toHaveBeenCalled();
    expect(Date.now() - Date.parse(lastUpdate()!)).toBeLessThan(60 * 1000);
  });

  it('runs on a fresh install with no recorded refresh', async () => {
    setLastUpdate(null);
    expect((await runDailyPriceRefreshIfDue()).ran).toBe(true);
  });

  it('does nothing when prices were refreshed within the last day', async () => {
    setLastUpdate(2 * HOUR);
    const before = lastUpdate();
    const result = await runDailyPriceRefreshIfDue();

    expect(result).toEqual({ran: false, updated: 0, skipped: 0});
    expect(mockFetchAllSets).not.toHaveBeenCalled();
    expect(lastUpdate()).toBe(before);
  });

  it('does not record the time when offline, so the next run tries again', async () => {
    setLastUpdate(25 * HOUR);
    const before = lastUpdate();
    mockFetchAllSets.mockRejectedValue(new Error('Network request failed'));

    const result = await runDailyPriceRefreshIfDue();
    expect(result.ran).toBe(true);
    expect(result.updated).toBe(0);
    expect(lastUpdate()).toBe(before);
  });

  it('sends a price alert when the refresh brings a watched card to its target', async () => {
    const mockShow = jest.fn(async (..._a: unknown[]) => true);
    require('react-native').NativeModules.PriceAlertNotifier = {show: mockShow, areEnabled: async () => true};
    const {upsertWatchlistEntry} = require('../src/services/WatchlistService');
    const [{Unique_ID: id}] = mockDb.all("SELECT Unique_ID FROM lorcana_cards WHERE Set_Num = 5 AND Card_Num = 1") as {Unique_ID: string}[];
    seedPrice(mockDb, id, {usd: 5, usd_foil: null, last_updated: new Date(Date.now() - 48 * HOUR).toISOString()});
    await upsertWatchlistEntry(id, 2, null);

    setLastUpdate(25 * HOUR);
    await runDailyPriceRefreshIfDue(); // the set refresh prices it at $1.00
    expect(mockShow).toHaveBeenCalledWith(`buy:${id}`, expect.stringContaining('Buy price reached'), 'Now $1.00, at or below your target of $2.00.');
  });

  it('shares one refresh when startup and the background job overlap', async () => {
    setLastUpdate(25 * HOUR);
    await Promise.all([runDailyPriceRefreshIfDue(), runDailyPriceRefreshIfDue()]);
    expect(mockFetchAllSets).toHaveBeenCalledTimes(1);
    expect(mockFetchAllCardsForSet).toHaveBeenCalledTimes(1);
  });
});
