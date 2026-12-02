/**
 * Identify-step accuracy: the real CardSearchService.findLorcanaCard against the
 * bundled catalog, fed what the native OCR module sends for each card under
 * several read conditions. This measures matching only; camera/OCR quality is
 * measured on a phone with scripts/audit/scan_eval.py.
 *
 * Outcomes per scan: top1 (resolved straight to the right card), listed (right
 * card in the pick list), wrong (resolved to a different card), none.
 */
import {afterAll, beforeAll, describe, expect, it, jest} from '@jest/globals';
import {openTestDb, TestDb} from '../testing/sqliteTestDb';

let mockDb: TestDb;
jest.mock('../src/services/DatabaseAccess', () => ({getLorcanaDatabase: async () => mockDb}));
jest.mock('../src/services/DatabaseInitializer', () => ({
  __esModule: true,
  default: {initializeAllDatabases: async () => {}, getDatabase: async () => mockDb},
}));
jest.mock('../src/services/LorcastAPIService', () => ({
  lorcastAPI: {
    fetchAllSets: async () => [],
    fetchCard: async () => null,
    searchCards: async () => {
      throw new Error('offline');
    },
  },
}));
jest.mock('react-native-fs', () => ({}));
jest.mock('@d11/react-native-fast-image', () => ({preload: () => {}}));
jest.mock('../src/services/ImageCacheService', () => ({imageCacheService: new Proxy({}, {get: () => async () => {}})}));
jest.mock('@react-native-async-storage/async-storage', () => ({getItem: async () => null, setItem: async () => {}}));
jest.mock('@react-native-community/netinfo', () => ({fetch: async () => ({isConnected: false}), addEventListener: () => () => {}}));

jest.setTimeout(120000);

// Mirrors android/.../ocr/LiveOcr.kt: which name/version lines the native side can emit at all.
const NATIVE_NAME = /^(?=.*[A-ZÀ-Þ])[A-Z0-9À-Þ][A-Z0-9À-Þ\s',\-!&.’?*]+$/;
const NATIVE_VERSION = /^(?=.*[A-Za-zÀ-ÿ])[A-Za-z0-9À-ÿ"“][A-Za-z0-9À-ÿ\s\-',()!&.’"“”?*]+$/;
const KEYWORD_WORDS =
  'Hero|Villain|Action|Character|Item|Song|Dreamborn|Floodborn|Storyborn|Shift|Exert|Evasive|Illustrated|Collector|Number|Disney Lorcana';
// Rejects type and footer lines: only keywords and separators, or the footer's marks.
const KEYWORD_LINE = new RegExp('^(?:\\s*(?:' + KEYWORD_WORDS + '|[•·|-]))+\\s*$', 'i');
const FOOTER_MARKS = /™|©|Illustrated|Disney Lorcana|Collector Number/i;
// The collector line misread ("241204-EN- 14"), and misread classifications ("Dreomborn").
const COLLECTOR_LIKE = /\d{4,}|\d\s*[-•·.]?\s*(EN|DE|FR|IT|JA|ZH)\b/i;
const CLASSIFICATION = /(?:dr|fl|st[o0]r)\w{0,4}b[o0]rn\b/i;
const NATIVE_KEYWORDS = {
  test: (s: string) => KEYWORD_LINE.test(s) || FOOTER_MARKS.test(s) || COLLECTOR_LIKE.test(s) || CLASSIFICATION.test(s),
};
const tooManyDigitsForName = (s: string) => {
  const digits = (s.match(/\d/g) ?? []).length;
  const letters = (s.match(/\p{L}/gu) ?? []).length;
  return digits >= 3 || digits * 2 > letters;
};

type Card = {Unique_ID: string; Name: string; Set_Num: number | null; Card_Num: number | null};
type Ocr = {mainName: string; subtype: string | null; cardNumber: string | null; setNumber: number | null};
type Outcome = 'top1' | 'listed' | 'wrong' | 'none';

// one deterministic OCR misread: swap a middle letter for a look-alike
const LOOKALIKE: Record<string, string> = {O: '0', I: 'L', E: 'F', A: 'R', S: '5', B: '8', N: 'M', M: 'N', U: 'V', C: 'G'};
const misread = (s: string) => {
  for (let i = Math.floor(s.length / 2); i < s.length; i++) {
    const ch = s[i].toUpperCase();
    if (LOOKALIKE[ch]) {
      return s.slice(0, i) + (s[i] === ch ? LOOKALIKE[ch] : LOOKALIKE[ch].toLowerCase()) + s.slice(i + 1);
    }
  }
  return s;
};

const nativeFields = (c: Card) => {
  const [base, ...rest] = c.Name.split(' - ');
  const version = rest.join(' - ');
  const upper = base.toUpperCase();
  return {
    name: upper,
    nameCapturable: NATIVE_NAME.test(upper) && !NATIVE_KEYWORDS.test(upper) && !tooManyDigitsForName(upper),
    version: version && NATIVE_VERSION.test(version) && !NATIVE_KEYWORDS.test(version) ? version : null,
    collector: c.Card_Num ? String(c.Card_Num) : null,
  };
};

export const SCENARIOS: Record<string, (c: Card) => Ocr | null> = {
  'all fields read': c => {
    const f = nativeFields(c);
    return f.nameCapturable ? {mainName: f.name, subtype: f.version, cardNumber: f.collector, setNumber: c.Set_Num} : null;
  },
  'collector line unreadable': c => {
    const f = nativeFields(c);
    return f.nameCapturable ? {mainName: f.name, subtype: f.version, cardNumber: null, setNumber: null} : null;
  },
  'subtitle unreadable': c => {
    const f = nativeFields(c);
    return f.nameCapturable ? {mainName: f.name, subtype: null, cardNumber: f.collector, setNumber: c.Set_Num} : null;
  },
  'name misread, collector ok': c => {
    const f = nativeFields(c);
    return {mainName: misread(f.name), subtype: f.version ? misread(f.version) : null, cardNumber: f.collector, setNumber: c.Set_Num};
  },
  'name misread, no collector': c => {
    const f = nativeFields(c);
    return f.nameCapturable ? {mainName: misread(f.name), subtype: f.version, cardNumber: null, setNumber: null} : null;
  },
};

let findLorcanaCard: (...a: unknown[]) => Promise<any>;
let sample: Card[] = [];

beforeAll(async () => {
  mockDb = openTestDb();
  // keep LorcanaService init from scheduling the background per-card price refresh
  mockDb.all("INSERT OR REPLACE INTO lorcana_app_settings (key, value) VALUES ('last_price_update', ?) RETURNING key", [
    new Date().toISOString(),
  ]);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'info').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  ({findLorcanaCard} = require('../src/services/CardSearchService').CardSearchService);
  sample = mockDb.all(
    'SELECT Unique_ID, Name, Set_Num, Card_Num FROM (SELECT *, ROW_NUMBER() OVER (ORDER BY Unique_ID) rn FROM lorcana_cards) WHERE rn % 10 = 0',
  ) as Card[];
});
afterAll(() => mockDb.close());

const classify = (want: string, found: any): Outcome => {
  if (!found) return 'none';
  if (found.kind === 'single') return found.card.Unique_ID === want ? 'top1' : 'wrong';
  return found.cards.some((c: Card) => c.Unique_ID === want) ? 'listed' : 'wrong';
};

export const measure = async () => {
  const report: Record<string, Record<Outcome | 'n', number>> = {};
  const failures: string[] = [];
  for (const [label, make] of Object.entries(SCENARIOS)) {
    const r = {n: 0, top1: 0, listed: 0, wrong: 0, none: 0};
    for (const card of sample) {
      const ocr = make(card);
      if (!ocr) continue;
      r.n++;
      const outcome = classify(
        card.Unique_ID,
        await findLorcanaCard(ocr.mainName, ocr.subtype, null, ocr.cardNumber, ocr.setNumber),
      );
      r[outcome]++;
      if (outcome === 'wrong' || outcome === 'none') {
        failures.push(`${label} | ${card.Unique_ID} "${card.Name}" -> ${outcome} | ${JSON.stringify(ocr)}`);
      }
    }
    report[label] = r;
  }
  return {report, failures};
};

/** Caps-lock ability names from card text: the native filter emits these too; they must not match a card. */
const abilityNames = (): string[] => {
  const baseNames = new Set(
    (mockDb.all('SELECT DISTINCT Name FROM lorcana_cards') as Array<{Name: string}>).map(r =>
      r.Name.split(' - ')[0].toUpperCase(),
    ),
  );
  const out = new Set<string>();
  for (const {Body_Text} of mockDb.all(
    'SELECT Body_Text FROM (SELECT *, ROW_NUMBER() OVER (ORDER BY Unique_ID) rn FROM lorcana_cards) WHERE rn % 10 = 0 AND Body_Text IS NOT NULL',
  ) as Array<{Body_Text: string}>) {
    for (const line of Body_Text.split('\n')) {
      const m = line.match(/^((?:[A-Z][A-Z',-]*\s?)+?)(?=\s+[A-Z]?[a-z{]|$)/);
      const phrase = m?.[1]?.trim();
      if (phrase && phrase.length >= 5 && NATIVE_NAME.test(phrase) && !NATIVE_KEYWORDS.test(phrase) && !baseNames.has(phrase)) {
        out.add(phrase);
      }
    }
  }
  return [...out].sort();
};

describe('identify accuracy (matching stage)', () => {
  it('does not match ability names (negative control)', async () => {
    const phrases = abilityNames();
    const matched: string[] = [];
    for (const phrase of phrases) {
      const found = await findLorcanaCard(phrase, null, null, null, null);
      if (found) {
        matched.push(`${phrase} -> ${found.kind === 'single' ? found.card.Name : found.cards.length + ' cards'}`);
      }
    }
    process.stdout.write(
      `\n[identify] ability-name control: ${matched.length}/${phrases.length} matched a card\n` +
        (process.env.IDENTIFY_FAILURES ? matched.join('\n') + '\n' : ''),
    );
    // 8 of 230 matched before fuzzy matching existed (substring hits such as GUARD DOG -> "Pluto - Guard Dog").
    // 9 of 232 since the native filter only rejects keyword-only lines: NUMBER ONE (a list of 2, not one wrong card).
    expect(matched.length).toBeLessThanOrEqual(9);
  });

  it('reports accuracy per read condition', async () => {
    const {report, failures} = await measure();
    const lines = Object.entries(report).map(
      ([k, r]) =>
        `${k.padEnd(28)} n=${String(r.n).padStart(3)}  top1=${((100 * r.top1) / r.n).toFixed(1).padStart(5)}%  ` +
        `listed=${String(r.listed).padStart(3)}  wrong=${String(r.wrong).padStart(3)}  none=${String(r.none).padStart(3)}`,
    );
    const nativeMissed = sample.filter(c => !nativeFields(c).nameCapturable).length;
    process.stdout.write(
      `\n[identify] sample=${sample.length} cards; native name filter can't emit ${nativeMissed}\n` +
        lines.join('\n') + '\n' +
        (process.env.IDENTIFY_FAILURES ? failures.join('\n') + '\n' : ''),
    );
    // Regression floors (measured value minus ~1 point). Before fuzzy matching:
    // "name misread, collector ok" 91.7%, "name misread, no collector" 1.5% with 322 not found.
    const TOP1_FLOOR: Record<string, number> = {
      'all fields read': 0.98,
      'collector line unreadable': 0.52,
      'subtitle unreadable': 0.98,
      'name misread, collector ok': 0.98,
      'name misread, no collector': 0.5,
    };
    // Names under 4 letters get no typo tolerance (one wrong letter is as likely another card), so a
    // misread 3-letter name with no collector line finds nothing: FAB-130 "I2I" read as "I2L".
    const NONE_ALLOWED: Record<string, number> = {'name misread, no collector': 1};
    for (const [k, r] of Object.entries(report)) {
      expect({scenario: k, top1: r.top1 / r.n >= TOP1_FLOOR[k], wrong: r.wrong, none: r.none <= (NONE_ALLOWED[k] ?? 0)}).toEqual({
        scenario: k,
        top1: true,
        wrong: 0,
        none: true,
      });
    }
  });
});

// Real reads from the phone (2026-12-02) where the name and the collector number disagree.
describe('name and collector number disagree', () => {
  const ids = (found: any) => (!found ? [] : found.kind === 'single' ? [found.card.Unique_ID] : found.cards.map((c: any) => c.Unique_ID));

  it('trusts a real card name over a misread number (MERLIN #227 read as #221, which is Toulouse)', async () => {
    const found = await findLorcanaCard('MERLIN', '', null, '221', 14);
    expect(ids(found)).not.toContain('14-221');
    // Of the Merlins in set 14, the one whose number is one digit off the read number.
    expect(found).toMatchObject({kind: 'single', card: {Unique_ID: '14-227'}});
  });

  it('still trusts the number when the name read is not a real name (AXT80 #241)', async () => {
    const found = await findLorcanaCard('AXT80', 'ES Dreomborn Hero', null, '241', 14);
    expect(found).toMatchObject({kind: 'single', card: {Unique_ID: '14-241'}});
  });

  it('still matches when name and number agree (CINDERELA #242)', async () => {
    const found = await findLorcanaCard('CINDERELA', 'Unintentional lcon', null, '242', 14);
    expect(found).toMatchObject({kind: 'single', card: {Unique_ID: '14-242'}});
  });
});

describe('native line filter (mirror of LiveOcr.kt)', () => {
  const asName = (s: string) => NATIVE_NAME.test(s) && !NATIVE_KEYWORDS.test(s) && !tooManyDigitsForName(s);
  const asSubtitle = (s: string) => NATIVE_VERSION.test(s) && !NATIVE_KEYWORDS.test(s);

  it.each(['2411204- EN 14', '24V204-EN- 14', '241204-EN- 14', '2421204 -EN.4', '236204-EN- 14', 'AXT80', 'O4'])(
    'rejects %s as a card name (phone reads)',
    line => expect(asName(line)).toBe(false),
  );
  it.each(['ES Dreomborn Hero', 'S Dreomborn Mentor Sorcerer'])('rejects %s as a subtitle', line =>
    expect(asSubtitle(line)).toBe(false),
  );
  it('still accepts every real name and subtitle in the catalog that it did before', () => {
    const rows = mockDb.all('SELECT DISTINCT Name FROM lorcana_cards') as Array<{Name: string}>;
    const lostNames = new Set<string>();
    const lostSubtitles = new Set<string>();
    for (const {Name} of rows) {
      const [base, ...rest] = Name.split(' - ');
      const upper = base.toUpperCase();
      if (NATIVE_NAME.test(upper) && !KEYWORD_LINE.test(upper) && !FOOTER_MARKS.test(upper) && !asName(upper)) {
        lostNames.add(upper);
      }
      const sub = rest.join(' - ');
      if (sub && NATIVE_VERSION.test(sub) && !KEYWORD_LINE.test(sub) && !FOOTER_MARKS.test(sub) && !asSubtitle(sub)) {
        lostSubtitles.add(sub);
      }
    }
    expect({names: [...lostNames], subtitles: [...lostSubtitles]}).toEqual({names: [], subtitles: []});
  });
});
