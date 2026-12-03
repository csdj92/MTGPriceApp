/** The daily TCGplayer fallback: script-side matching and app-side parsing. */
import {describe, expect, it, jest} from '@jest/globals';

jest.mock('../src/services/DatabaseAccess', () => ({getLorcanaDatabase: async () => null}));

const {indexProducts, matchCard, buildFallback, normalizeName} = require('../scripts/price-sync/tcgcsvFallback');
const {parseFallbackFile, withFallback} = require('../src/services/fallbackPrices');

const product = (productId: number, name: string, number: string) => ({
  productId,
  name,
  extendedData: [{name: 'Number', value: number}],
});
const price = (productId: number, subTypeName: string, marketPrice: number | null, midPrice = 0) => ({
  productId,
  subTypeName,
  marketPrice,
  midPrice,
});
const lorcast = (set: string, n: string, name: string, version: string, extra: object = {}) => ({
  set: {code: set},
  collector_number: n,
  name,
  version,
  rarity: 'Promo',
  prices: {},
  tcgplayer_id: null,
  ...extra,
});

const byGroup = indexProducts([
  {
    abbreviation: 'D23',
    name: 'D23 Promos',
    products: [
      product(559564, 'Mickey Mouse - Playful Sorcerer', '7'),
      product(711361, 'Hector Rivera - Gone to Pieces', '13'),
      product(559531, 'Disney Lorcana: D23 Collection - 2024', ''), // sealed, no number
    ],
    prices: [price(559564, 'Holofoil', 187.74), price(711361, 'Holofoil', null, 19.99)],
  },
  {
    abbreviation: 'DLPC',
    name: 'Disney Lorcana Promo Cards',
    products: [
      product(1, 'Ariel - Spectacular Singer', '1'),
      product(2, 'Ariel - Spectacular Singer (Foil)', '1'),
      product(3, 'Daisy Duck - Paranormal Investigator', '7'),
    ],
    prices: [price(1, 'Normal', 5), price(2, 'Holofoil', 9), price(3, 'Holofoil', 12)],
  },
  {
    abbreviation: 'Q3',
    name: "Illumineer's Quest",
    products: [product(709862, 'Pete - Made by the Vine', '14/37')],
    prices: [price(709862, 'Normal', 0.5)],
  },
]);

describe('matching Lorcast cards to TCGplayer products', () => {
  it('matches by set group, number and name, ignoring accents', () => {
    expect(matchCard(lorcast('D23', '7', 'Mickey Mouse', 'Playful Sorcerer'), byGroup).productId).toBe(559564);
    expect(matchCard(lorcast('D23', '13', 'Héctor Rivera', 'Gone to Pieces'), byGroup).productId).toBe(711361);
  });

  it('reads "14/37" style numbers', () => {
    expect(matchCard(lorcast('Q3', '14', 'Pete', 'Made by the Vine'), byGroup).productId).toBe(709862);
  });

  it('uses the shared promo group for promo sets without their own group', () => {
    expect(matchCard(lorcast('P4', '7', 'Daisy Duck', 'Paranormal Investigator'), byGroup).productId).toBe(3);
  });

  it('skips a card when more than one product fits', () => {
    expect(matchCard(lorcast('CC1', '1', 'Ariel', 'Spectacular Singer'), byGroup)).toBeNull();
  });

  it('skips a card whose number differs even if the name matches', () => {
    expect(matchCard(lorcast('D23', '8', 'Mickey Mouse', 'Playful Sorcerer'), byGroup)).toBeNull();
  });

  it('publishes only cards Lorcast has no price for, using market then mid price', () => {
    const {entries} = buildFallback(
      [
        lorcast('D23', '7', 'Mickey Mouse', 'Playful Sorcerer'),
        lorcast('D23', '13', 'Héctor Rivera', 'Gone to Pieces'),
        lorcast('Q3', '14', 'Pete', 'Made by the Vine', {prices: {usd: '0.40'}, tcgplayer_id: 709862}),
      ],
      byGroup,
    );
    expect(entries).toEqual([
      {set: 'D23', number: '7', name: 'Mickey Mouse - Playful Sorcerer', rarity: 'Promo', usd: null, usd_foil: '187.74', tcgplayer_id: 559564},
      {set: 'D23', number: '13', name: 'Héctor Rivera - Gone to Pieces', rarity: 'Promo', usd: null, usd_foil: '19.99', tcgplayer_id: 711361},
    ]);
  });

  it('checks matches against the TCGplayer links Lorcast already has', () => {
    const stats = buildFallback([lorcast('Q3', '14', 'Pete', 'Made by the Vine', {prices: {usd: '0.40'}, tcgplayer_id: 709862})], byGroup);
    expect([stats.checked, stats.agreed]).toEqual([1, 1]);
  });

  it('normalizes names', () => {
    expect(normalizeName('Ariel - "Spectacular Singer" (Foil)')).toBe('arielspectacularsinger');
  });
});

describe('app: reading the published file', () => {
  it('turns entries into card ids with stored prices (foil-only uses the foil price)', () => {
    const prices = parseFallbackFile({
      version: 1,
      cards: [
        {set: 'D23', number: '7', rarity: 'Promo', usd: null, usd_foil: '187.74', tcgplayer_id: 559564},
        {set: 'cp', number: '3', rarity: 'Promo', usd: '4.00', usd_foil: null, tcgplayer_id: 1},
        {set: 'D23', number: '99', usd: null, usd_foil: null, tcgplayer_id: 2}, // no price: skipped
      ],
    });
    expect(Object.fromEntries(prices)).toEqual({
      'D23-7': {usd: '187.74', usd_foil: '187.74', tcgplayer_id: '559564'},
      'CP-3': {usd: '4.00', usd_foil: null, tcgplayer_id: '1'},
    });
  });

  it('rejects files it does not understand', () => {
    expect(() => parseFallbackFile({version: 2, cards: []})).toThrow();
    expect(() => parseFallbackFile('<html>')).toThrow();
  });

  it('keeps a Lorcast price and only fills a missing one', () => {
    const fallback = new Map([['D23-7', {usd: '187.74', usd_foil: '187.74', tcgplayer_id: '559564'}]]);
    const lorcastPrice = {usd: '1.00', usd_foil: null, tcgplayer_id: '9'};
    expect(withFallback('D23-7', lorcastPrice, fallback)).toBe(lorcastPrice);
    expect(withFallback('D23-7', {usd: null, usd_foil: null, tcgplayer_id: null}, fallback).usd).toBe('187.74');
    expect(withFallback('D23-8', {usd: null, usd_foil: null, tcgplayer_id: null}, fallback).usd).toBeNull();
  });
});
