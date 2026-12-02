/**
 * Opening a set's card grid must not send one Lorcast request per card. The grid
 * shows stored prices (any age); the daily per-set refresh is what downloads
 * new ones, and the grid picks them up when it finishes.
 */
import React, {useState} from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, TestDb} from '../testing/sqliteTestDb';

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
jest.mock('../src/services/ImageCacheService', () => ({
  imageCacheService: {preloadSetImages: () => {}},
}));

const {useLorcanaPrices} = require('../src/hooks/useLorcanaPrices');
const {useVisibleCardPrices} = require('../src/hooks/useVisibleCardPrices');
const {priceService} = require('../src/services/PriceService');

type Card = Record<string, any>;
const storedUsd = (id: string) =>
  String(mockDb.all('SELECT usd FROM lorcana_card_prices WHERE card_id = ?', [id])[0].usd);
const setCards = (limit: number): Card[] =>
  mockDb.all(
    "SELECT * FROM lorcana_cards WHERE Unique_ID LIKE 'SSK-%' ORDER BY CAST(Card_Num AS INTEGER) LIMIT ?",
    [limit],
  ) as Card[];
// Let the hooks' async database reads settle.
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }
};
const lorcastListing = (usd: string) => [
  {name: 'n', collector_number: '1', rarity: 'Common', set: {code: '5', name: 's'}, prices: {usd, usd_foil: null}, tcgplayer_id: 1},
];

beforeEach(() => {
  mockDb = openTestDb();
  // Every stored price is two days old: the case that used to trigger per-card requests.
  mockDb.all('UPDATE lorcana_card_prices SET last_updated = ? RETURNING card_id', [
    new Date(Date.now() - 48 * 3600 * 1000).toISOString(),
  ]);
  for (const m of [mockFetchCard, mockSearchCards, mockFetchAllSets, mockFetchAllCardsForSet]) {
    m.mockReset();
  }
  mockFetchCard.mockResolvedValue(null);
  mockSearchCards.mockResolvedValue([]);
});
afterEach(() => mockDb.close());

describe('useLorcanaPrices (whole set in the grid)', () => {
  let latest: Card[] = [];
  const Grid = ({initial}: {initial: Card[]}) => {
    const [cards, setCardsState] = useState(initial);
    latest = cards;
    useLorcanaPrices({cards, onCardsUpdate: setCardsState});
    return null;
  };

  it('fills stale prices from the database without any Lorcast request', async () => {
    const cards = setCards(40);
    await act(async () => {
      TestRenderer.create(<Grid initial={cards} />);
    });
    await settle();

    expect(mockFetchCard).not.toHaveBeenCalled();
    expect(mockSearchCards).not.toHaveBeenCalled();
    expect(latest[0].prices.usd).toBe(storedUsd(cards[0].Unique_ID));
  });

  it('shows the new prices once the background refresh finishes', async () => {
    await act(async () => {
      TestRenderer.create(<Grid initial={setCards(5)} />);
    });
    await settle();

    mockFetchAllSets.mockResolvedValue([{code: '5'}]);
    mockFetchAllCardsForSet.mockResolvedValue(lorcastListing('12.34'));
    await act(async () => {
      await priceService.updateAllPrices(1);
    });
    await settle();

    expect(latest.find(c => c.Unique_ID === 'SSK-1')?.prices.usd).toBe('12.34');
    expect(mockFetchCard).not.toHaveBeenCalled();
  });
});

describe('useVisibleCardPrices (cards on screen)', () => {
  let cache: Record<string, any> = {};
  const getPrice = jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => null);
  const Visible = ({cards}: {cards: Card[]}) => {
    const [priceCache, setPriceCache] = useState<Record<string, any>>({});
    cache = priceCache;
    useVisibleCardPrices({filteredAndSortedCards: cards, getPrice, priceCache, setPriceCache});
    return null;
  };
  beforeEach(() => {
    getPrice.mockClear();
  });

  it('uses stored prices of any age; only a card with no stored price is looked up', async () => {
    const cards = setCards(12);
    const unpriced = cards[11].Unique_ID;
    mockDb.all('DELETE FROM lorcana_card_prices WHERE card_id = ? RETURNING card_id', [unpriced]);

    await act(async () => {
      TestRenderer.create(<Visible cards={cards} />);
    });
    await settle();

    expect(getPrice).toHaveBeenCalledTimes(1);
    expect((getPrice.mock.calls[0][0] as Card).Unique_ID).toBe(unpriced);
    expect(cache[cards[0].Unique_ID].usd).toBe(storedUsd(cards[0].Unique_ID));
  });

  it('updates on-screen prices when the background refresh finishes', async () => {
    await act(async () => {
      TestRenderer.create(<Visible cards={setCards(12)} />);
    });
    await settle();

    mockFetchAllSets.mockResolvedValue([{code: '5'}]);
    mockFetchAllCardsForSet.mockResolvedValue(lorcastListing('12.34'));
    await act(async () => {
      await priceService.updateAllPrices(1);
    });
    await settle();

    expect(cache['SSK-1'].usd).toBe('12.34');
  });
});
