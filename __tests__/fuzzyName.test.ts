import {describe, expect, it} from '@jest/globals';
import {closestNames, editDistance, maxEditsFor, ocrNormalizeName} from '../src/utils/fuzzyName';

describe('ocrNormalizeName', () => {
  it('maps look-alike digits to letters and drops punctuation', () => {
    expect(ocrNormalizeName('EL5A')).toBe('ELSA');
    expect(ocrNormalizeName('RAB8IT')).toBe('RABBIT');
    expect(ocrNormalizeName('Ariel’s  Grotto')).toBe('ARIELS GROTTO');
    expect(ocrNormalizeName('Belle & Beast')).toBe('BELLE BEAST');
  });
});

describe('editDistance', () => {
  it('counts substitutions, insertions, deletions and adjacent swaps', () => {
    expect(editDistance('MORNA', 'MOANA', 3)).toBe(1);
    expect(editDistance('MOANA', 'MAONA', 3)).toBe(1);
    expect(editDistance('ELSA', 'ELS', 3)).toBe(1);
    expect(editDistance('ABC', 'XYZ', 1)).toBe(2); // stops early past max
  });
});

describe('closestNames', () => {
  const names = ['Moana', 'Mulan', 'Elsa', 'Tod', 'Minnie Mouse', 'Mickey Mouse', 'Belle & Beast'];

  it('finds the intended name from a one-letter misread', () => {
    expect(closestNames('MORNA', names)).toEqual(['Moana']);
    expect(closestNames('MINNIE NOUSE', names)).toEqual(['Minnie Mouse']);
    expect(closestNames('BELLE BEAST', names)).toEqual(['Belle & Beast']);
  });

  it('requires an exact read (after digit mapping) for names under 4 letters', () => {
    expect(maxEditsFor(3)).toBe(0);
    expect(closestNames('T0D', names)).toEqual(['Tod']);
    expect(closestNames('TOM', names)).toEqual([]);
  });

  it('returns nothing for text that is not close to any name', () => {
    expect(closestNames('ROYAL SUMMONS', names)).toEqual([]);
    expect(closestNames('', names)).toEqual([]);
  });

  it('returns every name tied at the best distance', () => {
    expect(closestNames('MULNA', ['Mulan', 'Muina'])).toHaveLength(2);
  });
});
