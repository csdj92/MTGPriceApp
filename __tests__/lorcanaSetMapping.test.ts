/**
 * @format
 */

import {describe, expect, it} from '@jest/globals';

import {
  buildLorcanaUniqueId,
  getLorcanaSetCodeFromIdentifier,
  getLorcanaSetNumberFromIdentifier,
} from '../src/utils/lorcanaSetMapping';

describe('lorcanaSetMapping', () => {
  it('maps set codes to set numbers', () => {
    expect(getLorcanaSetNumberFromIdentifier('TFC')).toBe(1);
    expect(getLorcanaSetNumberFromIdentifier('whi')).toBe(10);
    expect(getLorcanaSetNumberFromIdentifier('10')).toBe(10);
    expect(getLorcanaSetNumberFromIdentifier(null)).toBeNull();
  });

  it('maps numeric identifiers and aliases to canonical set codes', () => {
    expect(getLorcanaSetCodeFromIdentifier(1)).toBe('TFC');
    expect(getLorcanaSetCodeFromIdentifier('JAF')).toBe('ROJ');
    expect(getLorcanaSetCodeFromIdentifier('unknown')).toBeNull();
  });

  it('builds unique IDs in the canonical unpadded format', () => {
    expect(buildLorcanaUniqueId('WHI', 1)).toBe('WHI-1');
    expect(buildLorcanaUniqueId('10', '42')).toBe('WHI-42');
    expect(buildLorcanaUniqueId('WHI', null)).toBeNull();
    expect(buildLorcanaUniqueId(null, 3)).toBeNull();
  });
});
