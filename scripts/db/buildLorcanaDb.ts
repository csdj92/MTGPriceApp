/**
 * Builds prebuilt/lorcana.db, the card catalog bundled into the APK.
 *
 *   npm run build:db                      # refresh from the current prebuilt/lorcana.db
 *   LORCANA_DB_SOURCE=path npm run build:db
 *
 * Runs the app's own code, not a reimplementation: initializeLorcanaDatabase()
 * (the same first-launch sync a phone runs: set metadata plus any missing or
 * incomplete sets), then cardImportService.importSet() for every set to refresh
 * prices. Then it strips user data and refuses to write the output unless every
 * check in bundledDbRules passes.
 *
 * Runs under Jest (scripts/db/jest.config.js) only because Jest already knows how to
 * load the app's TypeScript and React Native modules in Node.
 */
import * as fs from 'fs';
import * as path from 'path';
import {expect, jest, test} from '@jest/globals';
import {openTestDb, PREBUILT_DB, TestDb} from '../../testing/sqliteTestDb';
import {runBundledDbChecks, SANITIZE_SQL} from './bundledDbRules';

const SOURCE = process.env.LORCANA_DB_SOURCE || PREBUILT_DB;
const OUTPUT = process.env.LORCANA_DB_OUTPUT || PREBUILT_DB;

let mockDb: TestDb;
jest.mock('../../src/services/DatabaseAccess', () => ({
  getLorcanaDatabase: async () => mockDb,
}));
jest.mock('../../src/services/DatabaseInitializer', () => ({
  __esModule: true,
  default: {
    initializeAllDatabases: async () => {},
    getDatabase: async () => mockDb,
  },
}));
jest.mock('react-native-fs', () => ({}));
jest.mock('@d11/react-native-fast-image', () => ({preload: () => {}, clearMemoryCache: async () => {}, clearDiskCache: async () => {}}));
jest.mock('../../src/services/ImageCacheService', () => ({imageCacheService: new Proxy({}, {get: () => async () => {}})}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: async () => null,
  setItem: async () => {},
  removeItem: async () => {},
}));
jest.mock('@react-native-community/netinfo', () => ({
  fetch: async () => ({isConnected: true}),
  addEventListener: () => () => {},
}));

jest.setTimeout(60 * 60 * 1000);

test('build prebuilt/lorcana.db', async () => {
  const quiet = jest.spyOn(console, 'log').mockImplementation(() => {});
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  const report = (...a: unknown[]) => process.stdout.write(a.join(' ') + '\n');

  mockDb = openTestDb(SOURCE);
  report(`[build:db] source ${SOURCE} -> working copy ${mockDb.file}`);
  for (const sql of SANITIZE_SQL) {
    await mockDb.executeSql(sql);
  }

  const {initializeLorcanaDatabase} = require('../../src/services/LorcanaService');
  const {cardImportService} = require('../../src/services/CardImportService');
  const {lorcastAPI} = require('../../src/services/LorcastAPIService');

  // Prevent the fire-and-forget per-card "daily price update" that init schedules;
  // the per-set import below refreshes every price in a few dozen requests instead.
  await mockDb.executeSql(
    "INSERT OR REPLACE INTO lorcana_app_settings (key, value) VALUES ('last_price_update', ?)",
    [new Date().toISOString()],
  );

  const init = await initializeLorcanaDatabase((s: {message: string}) => report(`[build:db] ${s.message}`));
  expect(init.success).toBe(true);

  // Refresh every set so all prices come from today's Lorcast data.
  const sets: Array<{code: string; name: string}> = await lorcastAPI.fetchAllSets();
  for (const set of sets) {
    const r = await cardImportService.importSet(set.code);
    report(`[build:db] ${set.name}: +${r.added} ~${r.updated} skipped ${r.skipped}`);
  }

  // initialize may create per-set collections or timestamps; strip again, then stamp the build.
  for (const sql of SANITIZE_SQL) {
    await mockDb.executeSql(sql);
  }
  const now = new Date().toISOString();
  await mockDb.executeSql(
    "INSERT OR REPLACE INTO lorcana_app_settings (key, value) VALUES ('last_price_update', ?)",
    [now],
  );
  await mockDb.executeSql('VACUUM');

  const checks = runBundledDbChecks(mockDb);
  report('[build:db] checks: ' + JSON.stringify(checks));
  const failed = Object.entries(checks).filter(([, n]) => n !== 0);
  expect(failed).toEqual([]);

  const counts = mockDb.all(
    'SELECT (SELECT COUNT(*) FROM lorcana_cards) AS cards, (SELECT COUNT(*) FROM lorcana_sets) AS sets, ' +
      '(SELECT MIN(last_updated) FROM lorcana_card_prices) AS oldest_price',
  )[0];
  await mockDb.close();
  fs.mkdirSync(path.dirname(OUTPUT), {recursive: true});
  fs.copyFileSync(mockDb.file, OUTPUT);
  report(`[build:db] wrote ${OUTPUT}: ${JSON.stringify(counts)}`);
  quiet.mockRestore();
  info.mockRestore();
});
