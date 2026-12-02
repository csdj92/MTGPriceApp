/**
 * Minimal react-native-sqlite-storage stand-in backed by Node's built-in SQLite
 * (Node >= 22.5). Lets Jest run the real service SQL against a copy of
 * prebuilt/lorcana.db instead of hand-written mocks.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DatabaseSync } = require('node:sqlite');

export const PREBUILT_DB = path.resolve(__dirname, '..', 'prebuilt', 'lorcana.db');

type Row = Record<string, unknown>;

const toResultSet = (rows: Row[], changes = 0, insertId?: number) => ({
  rows: {
    length: rows.length,
    item: (i: number) => rows[i],
    raw: () => rows.slice(),
  },
  rowsAffected: changes,
  insertId,
});

const toParam = (v: unknown) => {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
};

export type TestDb = {
  executeSql: (sql: string, params?: unknown[]) => Promise<[ReturnType<typeof toResultSet>]>;
  transaction: (fn: (tx: unknown) => void) => Promise<void>;
  close: () => Promise<void>;
  /** synchronous helper for test assertions */
  all: (sql: string, params?: unknown[]) => Row[];
  file: string;
};

/**
 * Pins a card's stored price in both price locations so tests don't depend on
 * whatever prices the bundled catalog happened to be built with.
 */
export const seedPrice = (
  db: TestDb,
  cardId: string,
  p: { usd: number | null; usd_foil: number | null; last_updated?: string }
) => {
  const ts = p.last_updated ?? '2026-01-01T00:00:00.000Z';
  db.all(
    'INSERT OR REPLACE INTO lorcana_card_prices (card_id, usd, usd_foil, tcgplayer_id, last_updated) VALUES (?, ?, ?, NULL, ?) RETURNING card_id',
    [cardId, p.usd, p.usd_foil, ts],
  );
  db.all(
    'UPDATE lorcana_cards SET price_usd = ?, price_usd_foil = ?, last_updated = ? WHERE Unique_ID = ? RETURNING id',
    [p.usd === null ? null : String(p.usd), p.usd_foil === null ? null : String(p.usd_foil), ts, cardId],
  );
};

/** Opens a throwaway copy of `source` (defaults to the bundled database). */
export const openTestDb = (source: string = PREBUILT_DB): TestDb => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lorcana-test-')), 'lorcana.db');
  fs.copyFileSync(source, file);
  const db = new DatabaseSync(file);

  const run = (sql: string, params: unknown[] = []) => {
    const stmt = db.prepare(sql);
    const args = params.map(toParam);
    if (stmt.columns().length > 0) {
      return toResultSet(stmt.all(...args) as Row[]);
    }
    const info = stmt.run(...args);
    return toResultSet([], Number(info.changes), Number(info.lastInsertRowid));
  };

  return {
    executeSql: async (sql, params) => [run(sql, params)],
    transaction: async () => {
      throw new Error('transaction() not supported by the test adapter');
    },
    close: async () => db.close(),
    all: (sql, params = []) => db.prepare(sql).all(...params.map(toParam)) as Row[],
    file,
  };
};
