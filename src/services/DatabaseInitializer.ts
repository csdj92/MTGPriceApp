import SQLite from 'react-native-sqlite-storage';
import RNFS from 'react-native-fs';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { Logger } from '../utils/logger';

// Enable SQLite debugging in development
SQLite.DEBUG(__DEV__);
SQLite.enablePromise(true);

export interface DatabaseConfig {
  name: string;
  location?: string;
  createFromLocation?: number | string;
}

const BUNDLED_DB_VERSION_KEY = 'lorcana_bundled_db_version';
const BUNDLED_DB_VERSION_ASSET = 'www/lorcana.db.version';

class DatabaseInitializer {
  private static initPromise: Promise<void> | null = null;
  private static databases: {
    [key: string]: {
      db: SQLite.SQLiteDatabase | null;
      lastAccess: number;
      schemaInitialized?: boolean; // Track if schema is already created
    };
  } = {};
  private static openPromises: {
    [key: string]: Promise<SQLite.SQLiteDatabase>;
  } = {};

  // Configuration for each database
  private static configs = {
    lorcana: {
      name: 'lorcana.db',
      location: 'default',
      createFromLocation: 1,
    },
  };

  constructor() {
    // This constructor intentionally left empty
  }

  /**
   * Initialize all databases on app start.
   * Concurrent callers share the same in-flight promise so DDL never runs twice.
   */
  public static async initializeAllDatabases(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.initializeLorcanaDatabase().catch(error => {
        // Allow a retry on the next call instead of caching the failure forever
        this.initPromise = null;
        throw error;
      });
    }
    return this.initPromise;
  }

  /**
   * Get a database connection.
   * Concurrent first-time callers share one open attempt so we never leak a
   * second SQLite connection.
   */
  public static async getDatabase(dbType: 'lorcana'): Promise<SQLite.SQLiteDatabase> {
    const cached = this.databases[dbType]?.db;
    if (cached) {
      this.databases[dbType].lastAccess = Date.now();
      return cached;
    }

    if (!this.openPromises[dbType]) {
      const config = this.configs[dbType];
      this.openPromises[dbType] = this.openDatabaseWithFallback(config)
        .then(db => {
          this.databases[dbType] = {
            db,
            lastAccess: Date.now(),
          };
          return db;
        })
        .catch(error => {
          Logger.error(`[DatabaseInitializer] Error getting ${dbType} database`, error);
          throw error;
        })
        .finally(() => {
          delete this.openPromises[dbType];
        });
    }

    return this.openPromises[dbType];
  }

  private static getWritableDatabaseConfig(config: DatabaseConfig): DatabaseConfig {
    return {
      name: config.name,
      location: config.location,
    };
  }

  private static getBundledAssetPath(config: DatabaseConfig): string | null {
    if (config.createFromLocation === 1) {
      return `www/${config.name}`;
    }

    if (
      typeof config.createFromLocation === 'string' &&
      !config.createFromLocation.startsWith('/') &&
      !config.createFromLocation.startsWith('~')
    ) {
      return config.createFromLocation;
    }

    return null;
  }

  private static async hasBundledAsset(config: DatabaseConfig): Promise<boolean> {
    if (Platform.OS !== 'android') {
      return true;
    }

    const assetPath = this.getBundledAssetPath(config);
    if (!assetPath) {
      return true;
    }

    try {
      return await RNFS.existsAssets(assetPath);
    } catch (error) {
      Logger.warn(
        `[DatabaseInitializer] Unable to verify bundled Lorcana asset at ${assetPath}. Falling back to SQLite open attempt.`,
        error
      );
      return true;
    }
  }

  private static async openDatabaseWithFallback(
    config: DatabaseConfig
  ): Promise<SQLite.SQLiteDatabase> {
    if (config.createFromLocation === undefined) {
      return SQLite.openDatabase(config);
    }

    const bundledAssetPath = this.getBundledAssetPath(config);
    const hasBundledAsset = await this.hasBundledAsset(config);
    if (!hasBundledAsset) {
      Logger.warn(
        `[DatabaseInitializer] Bundled Lorcana database asset ${bundledAssetPath ?? config.name} was not packaged. Falling back to writable database.`,
      );
      return SQLite.openDatabase(this.getWritableDatabaseConfig(config));
    }

    if (bundledAssetPath) {
      Logger.info(`[DatabaseInitializer] Found bundled Lorcana database asset at ${bundledAssetPath}`);
    }

    try {
      Logger.info('[DatabaseInitializer] Attempting to open Lorcana database from bundled app asset');
      return await SQLite.openDatabase(config);
    } catch (error) {
      Logger.warn(
        '[DatabaseInitializer] Bundled Lorcana database was not available. Falling back to writable empty database.',
        error
      );
      return SQLite.openDatabase(this.getWritableDatabaseConfig(config));
    }
  }

  /**
   * sqlite-storage's createFromLocation only copies the bundled asset when no
   * database exists on the device, so app updates would otherwise never refresh
   * bundled card data. Compare the packaged asset version (written by the
   * Gradle staging task) against the version we last copied and re-copy when
   * the user has no collection data of their own.
   */
  private static async maybeRefreshBundledDatabase(): Promise<void> {
    if (Platform.OS !== 'android') {
      return;
    }

    let bundledVersion: string;
    try {
      bundledVersion = (await RNFS.readFileAssets(BUNDLED_DB_VERSION_ASSET, 'utf8')).trim();
    } catch {
      // No bundled database packaged in this build
      return;
    }
    if (!bundledVersion) {
      return;
    }

    try {
      const installedVersion = await AsyncStorage.getItem(BUNDLED_DB_VERSION_KEY);
      if (installedVersion === bundledVersion) {
        return;
      }

      if (!installedVersion) {
        // First launch with version tracking: the device DB either was just
        // copied from this exact asset or predates tracking. Record and move on.
        await AsyncStorage.setItem(BUNDLED_DB_VERSION_KEY, bundledVersion);
        return;
      }

      const db = await this.getDatabase('lorcana');
      let hasUserData = false;
      try {
        const [result] = await db.executeSql(
          'SELECT COUNT(*) AS count FROM lorcana_collection_cards'
        );
        hasUserData = result.rows.item(0).count > 0;
      } catch {
        hasUserData = false;
      }

      if (hasUserData) {
        // The user's collection lives in this file — never throw it away.
        Logger.info(
          '[DatabaseInitializer] Newer bundled Lorcana database available; keeping device copy because it contains collection data'
        );
        await AsyncStorage.setItem(BUNDLED_DB_VERSION_KEY, bundledVersion);
        return;
      }

      Logger.info('[DatabaseInitializer] Replacing device Lorcana database with newer bundled copy');
      await db.close();
      delete this.databases['lorcana'];
      await SQLite.deleteDatabase({
        name: this.configs.lorcana.name,
        location: this.configs.lorcana.location,
      } as SQLite.DatabaseParams);
      await this.getDatabase('lorcana');
      await AsyncStorage.setItem(BUNDLED_DB_VERSION_KEY, bundledVersion);
    } catch (error) {
      Logger.warn('[DatabaseInitializer] Failed to refresh bundled Lorcana database', error);
    }
  }

  /**
   * Initialize Lorcana database
   */
  private static async initializeLorcanaDatabase(): Promise<void> {
    try {
      Logger.info('[DatabaseInitializer] Initializing Lorcana database');
      await this.maybeRefreshBundledDatabase();
      const db = await this.getDatabase('lorcana');

      // Enable foreign keys
      await db.executeSql('PRAGMA foreign_keys = ON;');

      // Check if schema is already initialized
      if (this.databases['lorcana']?.schemaInitialized) {
        Logger.info('[DatabaseInitializer] Lorcana schema already initialized, skipping table creation');
        return;
      }

      // Create/heal all tables for Lorcana database (idempotent)
      await this.createLorcanaTables(db);
      this.databases['lorcana'].schemaInitialized = true;
      Logger.info('[DatabaseInitializer] Lorcana database initialized');
    } catch (error) {
      Logger.error('[DatabaseInitializer] Error initializing Lorcana database', error);
      throw error;
    }
  }

  /**
   * Create all tables for Lorcana database
   */
  private static async createLorcanaTables(db: SQLite.SQLiteDatabase): Promise<void> {
    try {
      // Lorcana cards table
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_cards (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          Artist TEXT, Body_Text TEXT, Card_Num INTEGER, Classifications TEXT,
          Color TEXT, Cost INTEGER, Date_Added TEXT, Date_Modified TEXT,
          Flavor_Text TEXT, Franchise TEXT, Image TEXT, Inkable INTEGER,
          Lore INTEGER, Name TEXT, Rarity TEXT, Set_ID TEXT, Set_Name TEXT,
          Set_Num INTEGER, Strength INTEGER, Type TEXT, Unique_ID TEXT UNIQUE,
          Willpower INTEGER, price_usd TEXT, price_usd_foil TEXT,
          last_updated TEXT, collected INTEGER DEFAULT 0
        );`);

      // Lorcana collections table
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_collections (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          total_value REAL DEFAULT 0,
          card_count INTEGER DEFAULT 0,
          set_code TEXT,
          set_number INTEGER
        );`);

      // Lorcana collection cards table — this is the single authoritative
      // definition of this schema; do not add CREATE TABLE variants elsewhere.
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_collection_cards (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          collection_id TEXT NOT NULL,
          card_id TEXT NOT NULL,
          quantity INTEGER DEFAULT 1,
          quantity_normal INTEGER DEFAULT 0,
          quantity_foil INTEGER DEFAULT 0,
          added_at TEXT NOT NULL,
          FOREIGN KEY (collection_id) REFERENCES lorcana_collections(id) ON DELETE CASCADE
        );`);

      // Backfill schema for existing databases where columns might be missing
      const [collectionColumns] = await db.executeSql('PRAGMA table_info(lorcana_collections)');
      const collectionColumnNames = new Set<string>();
      for (let i = 0; i < collectionColumns.rows.length; i++) {
        collectionColumnNames.add(collectionColumns.rows.item(i).name);
      }
      if (!collectionColumnNames.has('set_code')) {
        await db.executeSql('ALTER TABLE lorcana_collections ADD COLUMN set_code TEXT');
      }
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_collections_set_code ON lorcana_collections(set_code);');
      if (!collectionColumnNames.has('set_number')) {
        await db.executeSql('ALTER TABLE lorcana_collections ADD COLUMN set_number INTEGER');
      }

      const [collectionCardColumns] = await db.executeSql('PRAGMA table_info(lorcana_collection_cards)');
      const collectionCardColumnNames = new Set<string>();
      for (let i = 0; i < collectionCardColumns.rows.length; i++) {
        collectionCardColumnNames.add(collectionCardColumns.rows.item(i).name);
      }
      if (!collectionCardColumnNames.has('quantity')) {
        await db.executeSql('ALTER TABLE lorcana_collection_cards ADD COLUMN quantity INTEGER DEFAULT 1');
      }
      if (!collectionCardColumnNames.has('quantity_normal')) {
        await db.executeSql('ALTER TABLE lorcana_collection_cards ADD COLUMN quantity_normal INTEGER DEFAULT 0');
      }
      if (!collectionCardColumnNames.has('quantity_foil')) {
        await db.executeSql('ALTER TABLE lorcana_collection_cards ADD COLUMN quantity_foil INTEGER DEFAULT 0');
      }
      if (!collectionCardColumnNames.has('added_at')) {
        await db.executeSql("ALTER TABLE lorcana_collection_cards ADD COLUMN added_at TEXT DEFAULT ''");
      }

      // Lorcana sets table (set metadata from Lorcast API)
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_sets (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          set_number INTEGER,
          released_at TEXT,
          card_count INTEGER,
          total_cards_in_db INTEGER DEFAULT 0,
          last_imported_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );`);
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_sets_code ON lorcana_sets(code);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_sets_number ON lorcana_sets(set_number);');

      // Lorcana card prices table
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_card_prices (
          card_id TEXT PRIMARY KEY NOT NULL,
          usd REAL,
          usd_foil REAL,
          tcgplayer_id INTEGER,
          last_updated TEXT NOT NULL,
          FOREIGN KEY (card_id) REFERENCES lorcana_cards(Unique_ID) ON DELETE CASCADE
        );`);

      // Lorcana price history table (price-over-time records per card)
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_price_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          card_id TEXT NOT NULL,
          usd TEXT,
          usd_foil TEXT,
          tcgplayer_id TEXT,
          recorded_at TEXT NOT NULL,
          first_scan INTEGER DEFAULT 0,
          FOREIGN KEY (card_id) REFERENCES lorcana_cards(Unique_ID) ON DELETE CASCADE
        );`);
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_price_history_card_id ON lorcana_price_history(card_id);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_price_history_recorded_at ON lorcana_price_history(recorded_at);');

      // Lorcana import history table (audit trail for card imports)
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_import_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          import_type TEXT NOT NULL,
          set_code TEXT,
          started_at TEXT NOT NULL,
          completed_at TEXT,
          status TEXT NOT NULL,
          cards_added INTEGER DEFAULT 0,
          cards_updated INTEGER DEFAULT 0,
          cards_skipped INTEGER DEFAULT 0,
          total_cards INTEGER DEFAULT 0,
          error_message TEXT,
          created_at TEXT NOT NULL
        );`);
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_import_history_started ON lorcana_import_history(started_at DESC);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_import_history_set ON lorcana_import_history(set_code);');

      // API fetch timestamp cache
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_card_api_timestamps (
          card_id TEXT PRIMARY KEY NOT NULL,
          last_fetched_timestamp INTEGER NOT NULL
        );`);

      // Decks
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_decks (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          card_count INTEGER DEFAULT 0,
          total_value REAL DEFAULT 0
        );`);
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_deck_cards (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          deck_id TEXT NOT NULL,
          card_id TEXT NOT NULL,
          quantity INTEGER DEFAULT 1,
          added_at TEXT NOT NULL,
          FOREIGN KEY (deck_id) REFERENCES lorcana_decks(id) ON DELETE CASCADE,
          FOREIGN KEY (card_id) REFERENCES lorcana_cards(Unique_ID) ON DELETE CASCADE
        );`);
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_deck_cards_deck_id ON lorcana_deck_cards(deck_id);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_deck_cards_card_id ON lorcana_deck_cards(card_id);');

      // Price watchlist
      await db.executeSql(`CREATE TABLE IF NOT EXISTS lorcana_price_watchlist (
          card_id TEXT PRIMARY KEY NOT NULL,
          target_buy REAL,
          target_sell REAL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (card_id) REFERENCES lorcana_cards(Unique_ID) ON DELETE CASCADE
        );`);
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_watchlist_card_id ON lorcana_price_watchlist(card_id);');

      // Create indices for better performance
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_name ON lorcana_cards(Name);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_set_id ON lorcana_cards(Set_ID);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_unique_id ON lorcana_cards(Unique_ID);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_collection_cards_collection_id ON lorcana_collection_cards(collection_id);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_collection_cards_card_id ON lorcana_collection_cards(card_id);');
      await db.executeSql('CREATE INDEX IF NOT EXISTS idx_lorcana_card_prices_card_id ON lorcana_card_prices(card_id);');

      Logger.info('[DatabaseInitializer] Lorcana tables created successfully');
    } catch (error) {
      Logger.error('[DatabaseInitializer] Error creating Lorcana tables', error);
      throw error;
    }
  }

  /**
   * Close all database connections
   */
  public static async closeAllDatabases(): Promise<void> {
    try {
      for (const dbType in this.databases) {
        const db = this.databases[dbType]?.db;
        if (db) {
          await db.close();
          Logger.info(`[DatabaseInitializer] ${dbType} database closed`);
        }
      }

      this.databases = {};
      this.initPromise = null;
    } catch (error) {
      Logger.error('[DatabaseInitializer] Error closing databases', error);
      throw error;
    }
  }
}

export default DatabaseInitializer;
