/**
 * Gate: the database bundled into the APK must be a clean catalog.
 * If this fails, rebuild it with `npm run build:db` instead of copying a device DB.
 */
import {afterAll, describe, expect, it} from '@jest/globals';
import {openTestDb} from '../testing/sqliteTestDb';
import {BUNDLED_DB_CHECKS, runBundledDbChecks} from '../scripts/db/bundledDbRules';

const db = openTestDb();
afterAll(() => db.close());

describe('prebuilt/lorcana.db', () => {
  const results = runBundledDbChecks(db);
  it.each(Object.keys(BUNDLED_DB_CHECKS))('has no %s', label => {
    expect(results[label]).toBe(0);
  });

  it('passes SQLite integrity_check', () => {
    expect(db.all('PRAGMA integrity_check')[0].integrity_check).toBe('ok');
  });
});
