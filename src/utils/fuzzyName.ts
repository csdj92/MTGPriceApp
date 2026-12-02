/**
 * Fuzzy card-name matching for OCR output.
 *
 * OCR reads card names with predictable errors: look-alike digits (0/O, 5/S,
 * 8/B, 1/I), single letter swaps (U/V, E/F, M/N), and punctuation the native
 * filter can't express (curly apostrophes, "&", "!"). Exact SQL matching turns
 * every one of those into "Card not recognised"; this finds the closest real
 * name instead, and refuses when the read is too short or too far from any name.
 */

const DIGIT_LOOKALIKES: Record<string, string> = {'0': 'O', '1': 'I', '5': 'S', '8': 'B', '6': 'G', '2': 'Z'};

/** Uppercase letters and single spaces only; look-alike digits become letters. */
export const ocrNormalizeName = (s: string): string =>
  s
    .toUpperCase()
    .replace(/[0-9]/g, d => DIGIT_LOOKALIKES[d] ?? d)
    .replace(/[^A-Z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Optimal-string-alignment distance (Levenshtein + adjacent transposition), stops past `max`. */
export const editDistance = (a: string, b: string, max: number): number => {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prevPrev: number[] = new Array(b.length + 1).fill(0);
  let prev: number[] = Array.from({length: b.length + 1}, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prevPrev[j - 2] + 1);
      }
      cur[j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prevPrev[j] = prev[j];
    prev = cur;
  }
  return prev[b.length];
};

/** Edits tolerated for a normalized read of this length: ~1 per 8 characters, none below 4. */
export const maxEditsFor = (length: number): number => (length < 4 ? 0 : Math.max(1, Math.floor(length / 8)));

/**
 * Returns the candidate names closest to `query` (all tied at the best distance),
 * or [] if none is within maxEditsFor(query length).
 */
export const closestNames = (query: string, candidates: readonly string[]): string[] => {
  const q = ocrNormalizeName(query);
  if (!q) return [];
  const max = maxEditsFor(q.length);
  let best = max + 1;
  let out: string[] = [];
  for (const name of candidates) {
    const d = editDistance(q, ocrNormalizeName(name), Math.min(max, best));
    if (d < best) {
      best = d;
      out = [name];
    } else if (d === best && d <= max) {
      out.push(name);
    }
  }
  return best <= max ? out : [];
};
