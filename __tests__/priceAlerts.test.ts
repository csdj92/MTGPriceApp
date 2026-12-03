/** Price alerts notify once per crossing of a watchlist buy/sell target. */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, seedPrice, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;
const mockShow = jest.fn(async (_key: string, _title: string, _body: string) => true);
jest.mock('../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));
jest.mock('react-native', () => ({
  NativeModules: {PriceAlertNotifier: {show: (k: string, t: string, b: string) => mockShow(k, t, b), areEnabled: async () => true}},
  PermissionsAndroid: {},
  Platform: {OS: 'android', Version: 35},
}));

const {planPriceAlerts, checkPriceAlerts, syncAlertFlags, setPriceAlertsEnabled, MAX_NOTIFICATIONS} =
  require('../src/services/priceAlerts');
const {upsertWatchlistEntry} = require('../src/services/WatchlistService');

const row = (o: object) => ({card_id: 'X-1', name: 'Elsa - Snow Queen', price: 10, target_buy: null, target_sell: null,
  buy_alerted: 0, sell_alerted: 0, ...o});

describe('planPriceAlerts', () => {
  it('alerts when the price reaches a buy or sell target', () => {
    const plan = planPriceAlerts([row({target_buy: 12}), row({card_id: 'X-2', price: 30, target_sell: 25})]);
    expect(plan.alerts.map((a: {key: string}) => a.key)).toEqual(['buy:X-1', 'sell:X-2']);
    expect(plan.alerts[0].body).toBe('Now $10.00, at or below your target of $12.00.');
    expect(plan.flags).toEqual([{cardId: 'X-1', buy: 1, sell: 0}, {cardId: 'X-2', buy: 0, sell: 1}]);
  });

  it('does not repeat an alert already sent', () => {
    expect(planPriceAlerts([row({target_buy: 12, buy_alerted: 1})])).toEqual({alerts: [], flags: []});
  });

  it('clears the flag when the price moves back, so the next crossing alerts again', () => {
    expect(planPriceAlerts([row({price: 15, target_buy: 12, buy_alerted: 1})])).toEqual({
      alerts: [],
      flags: [{cardId: 'X-1', buy: 0, sell: 0}],
    });
  });

  it('ignores cards with no price', () => {
    expect(planPriceAlerts([row({price: null, target_buy: 12}), row({price: 0, target_buy: 12})]).alerts).toEqual([]);
  });
});

describe('checkPriceAlerts (database)', () => {
  beforeEach(() => {
    mockDb = openTestDb();
    mockShow.mockClear();
  });
  afterEach(() => mockDb.close());

  it('notifies once, then again only after the price leaves and returns', async () => {
    seedPrice(mockDb, 'TFC-41', {usd: 20, usd_foil: null});
    await upsertWatchlistEntry('TFC-41', 15, null); // not met yet

    expect(await checkPriceAlerts()).toEqual([]);

    seedPrice(mockDb, 'TFC-41', {usd: 14, usd_foil: null});
    expect((await checkPriceAlerts()).map((a: {key: string}) => a.key)).toEqual(['buy:TFC-41']);
    expect(mockShow).toHaveBeenCalledWith('buy:TFC-41', 'Buy price reached: Elsa - Snow Queen', expect.any(String));

    expect(await checkPriceAlerts()).toEqual([]); // still below: no repeat

    seedPrice(mockDb, 'TFC-41', {usd: 18, usd_foil: null});
    await checkPriceAlerts();
    seedPrice(mockDb, 'TFC-41', {usd: 13, usd_foil: null});
    expect(await checkPriceAlerts()).toHaveLength(1);
    expect(mockShow).toHaveBeenCalledTimes(2);
  });

  it('a target saved when already met does not notify later', async () => {
    seedPrice(mockDb, 'TFC-41', {usd: 40, usd_foil: null});
    await upsertWatchlistEntry('TFC-41', null, 30);
    expect(await syncAlertFlags('TFC-41')).toEqual({buy: false, sell: true});
    expect(await checkPriceAlerts()).toEqual([]);
    expect(mockShow).not.toHaveBeenCalled();
  });

  it('sends nothing when price alerts are switched off', async () => {
    seedPrice(mockDb, 'TFC-41', {usd: 20, usd_foil: null});
    await upsertWatchlistEntry('TFC-41', 15, null);
    await setPriceAlertsEnabled(false);
    seedPrice(mockDb, 'TFC-41', {usd: 10, usd_foil: null});
    expect(await checkPriceAlerts()).toEqual([]);
    expect(mockShow).not.toHaveBeenCalled();
  });

  it('caps the number of notifications and summarizes the rest', async () => {
    const cards = ['TFC-1', 'TFC-2', 'TFC-3', 'TFC-4', 'TFC-5', 'TFC-6', 'TFC-7'];
    for (const id of cards) {
      seedPrice(mockDb, id, {usd: 50, usd_foil: null});
      await upsertWatchlistEntry(id, 10, null);
      seedPrice(mockDb, id, {usd: 5, usd_foil: null});
    }
    expect(await checkPriceAlerts()).toHaveLength(7);
    expect(mockShow).toHaveBeenCalledTimes(MAX_NOTIFICATIONS + 1);
    expect(mockShow).toHaveBeenLastCalledWith('more', '2 more watchlist prices reached', expect.any(String));
  });
});
