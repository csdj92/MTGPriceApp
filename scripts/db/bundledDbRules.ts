/**
 * What prebuilt/lorcana.db (shipped inside the APK) must and must not contain.
 * Shared by the build script (scripts/db/buildLorcanaDb.ts) and the gate test
 * (__tests__/prebuiltDb.test.ts) so a hand-copied device database can't ship.
 */

/** Statements that remove everything user-specific. Order matters (children first). */
export const SANITIZE_SQL = [
  'DELETE FROM lorcana_collection_cards',
  'DELETE FROM lorcana_collections',
  'DELETE FROM lorcana_deck_cards',
  'DELETE FROM lorcana_decks',
  'DELETE FROM lorcana_price_watchlist',
  'DELETE FROM lorcana_price_history',
  'DELETE FROM lorcana_card_api_timestamps',
  'DELETE FROM lorcana_import_history',
  'UPDATE lorcana_cards SET collected = 0 WHERE collected != 0',
  // legacy MTG-era tables
  'DELETE FROM collection_cards',
  'DELETE FROM collections',
  'DELETE FROM app_settings',
];

/** Each query returns a single count that must be 0. */
export const BUNDLED_DB_CHECKS: Record<string, string> = {
  'user collection rows': 'SELECT COUNT(*) AS n FROM lorcana_collection_cards',
  'user collections': 'SELECT COUNT(*) AS n FROM lorcana_collections',
  'cards marked collected': 'SELECT COUNT(*) AS n FROM lorcana_cards WHERE collected != 0',
  'deck rows': 'SELECT (SELECT COUNT(*) FROM lorcana_decks) + (SELECT COUNT(*) FROM lorcana_deck_cards) AS n',
  'watchlist rows': 'SELECT COUNT(*) AS n FROM lorcana_price_watchlist',
  'price history rows': 'SELECT COUNT(*) AS n FROM lorcana_price_history',
  'per-card API timestamps': 'SELECT COUNT(*) AS n FROM lorcana_card_api_timestamps',
  'foil-only prices with usd NULL':
    'SELECT COUNT(*) AS n FROM lorcana_card_prices WHERE usd IS NULL AND usd_foil IS NOT NULL',
  'cards.price_usd disagrees with lorcana_card_prices.usd':
    `SELECT COUNT(*) AS n FROM lorcana_cards c JOIN lorcana_card_prices p ON p.card_id = c.Unique_ID
     WHERE ABS(COALESCE(CAST(c.price_usd AS REAL), -1) - COALESCE(p.usd, -1)) > 0.001`,
  'prices for unknown cards':
    `SELECT COUNT(*) AS n FROM lorcana_card_prices p LEFT JOIN lorcana_cards c ON c.Unique_ID = p.card_id
     WHERE c.id IS NULL`,
  'duplicate Unique_ID':
    'SELECT COUNT(*) AS n FROM (SELECT Unique_ID FROM lorcana_cards GROUP BY Unique_ID HAVING COUNT(*) > 1)',
  'cards in a set missing from lorcana_sets':
    `SELECT COUNT(*) AS n FROM lorcana_cards c LEFT JOIN lorcana_sets s ON UPPER(s.code) = UPPER(c.Set_ID)
     WHERE s.code IS NULL`,
};

type Queryable = { all: (sql: string) => Array<Record<string, unknown>> };

export const runBundledDbChecks = (db: Queryable): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [label, sql] of Object.entries(BUNDLED_DB_CHECKS)) {
    out[label] = Number(db.all(sql)[0].n);
  }
  return out;
};
