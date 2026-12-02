/** Deck value must count foil-only printings, both in SQL (deck list) and in JS (deck stats). */
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, seedPrice, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;
jest.mock('../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));

const DeckService = require('../src/services/DeckService');

beforeEach(() => {
  mockDb = openTestDb();
  seedPrice(mockDb, 'FAB-242', {usd: null, usd_foil: 1526.15}); // foil-only, legacy shape
  seedPrice(mockDb, 'SSK-158', {usd: 0.24, usd_foil: null});
});
afterEach(() => mockDb.close());

describe('deck value', () => {
  it('includes foil-only cards (Iconic FAB-242) at their foil price', async () => {
    const deck = await DeckService.createDeck('Test');
    await DeckService.addCardToDeck(deck.id, 'FAB-242'); // price_usd NULL, price_usd_foil 1526.15
    await DeckService.addCardToDeck(deck.id, 'SSK-158'); // price_usd 0.24

    const [stored] = mockDb.all('SELECT total_value FROM lorcana_decks WHERE id = ?', [deck.id]);
    expect(stored.total_value).toBeCloseTo(1526.39, 2);

    const stats = DeckService.getDeckStats(await DeckService.getDeckCards(deck.id));
    expect(stats.totalValue).toBeCloseTo(1526.39, 2);
  });
});
