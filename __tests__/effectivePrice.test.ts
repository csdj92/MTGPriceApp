import {describe, expect, it} from '@jest/globals';
import {getCopiesValue, getEffectivePrices} from '../src/utils/effectivePrice';

describe('getEffectivePrices', () => {
  it('uses usd for normal copies and usd_foil for foil copies when both exist', () => {
    expect(getEffectivePrices({prices: {usd: '0.24', usd_foil: '1.10'}})).toEqual({normal: 0.24, foil: 1.1});
  });

  it('values a foil-only printing at its foil price, not $0', () => {
    expect(getEffectivePrices({prices: {usd: null, usd_foil: '1526.15'}})).toEqual({normal: 1526.15, foil: 1526.15});
    expect(getEffectivePrices({price_usd: null, price_usd_foil: '80.49'})).toEqual({normal: 80.49, foil: 80.49});
  });

  it('values a foil copy at the normal price when no foil price exists', () => {
    expect(getEffectivePrices({prices: {usd: '0.11'}})).toEqual({normal: 0.11, foil: 0.11});
  });

  it('accepts the legacy usdFoil key and the DB column names', () => {
    expect(getEffectivePrices({prices: {usdFoil: 3}}).foil).toBe(3);
    expect(getEffectivePrices({price_usd: '2.5'}).normal).toBe(2.5);
  });

  it('treats missing, empty and non-numeric prices as 0', () => {
    expect(getEffectivePrices(null)).toEqual({normal: 0, foil: 0});
    expect(getEffectivePrices({prices: {usd: '', usd_foil: 'n/a'}})).toEqual({normal: 0, foil: 0});
  });
});

describe('getCopiesValue', () => {
  it('sums normal and foil copies', () => {
    expect(getCopiesValue({prices: {usd: '1', usd_foil: '3'}}, 2, 1)).toBe(5);
  });
});
