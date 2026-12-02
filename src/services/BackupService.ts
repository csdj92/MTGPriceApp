import { getLorcanaDatabase } from './DatabaseAccess';

/**
 * Backup and restore of the user's own data: collections and their cards,
 * decks, the price watchlist, price history, and which cards are marked
 * collected. The card catalog and current prices are not included; they come
 * with the app and the daily refresh.
 */
export const BACKUP_FORMAT = 'lorcana-collector-backup';
export const BACKUP_VERSION = 1;

// Parents before children: restored in this order, cleared in reverse.
export const BACKUP_TABLES = [
    'lorcana_collections',
    'lorcana_collection_cards',
    'lorcana_decks',
    'lorcana_deck_cards',
    'lorcana_price_watchlist',
    'lorcana_price_history',
] as const;
type BackupTable = (typeof BACKUP_TABLES)[number];
type Row = Record<string, unknown>;

export type Backup = {
    format: typeof BACKUP_FORMAT;
    version: number;
    createdAt: string;
    tables: Record<BackupTable, Row[]>;
    collectedCardIds: string[];
};

export type BackupSummary = {
    createdAt: string;
    collections: number;
    collectionCards: number;
    cardCopies: number;
    decks: number;
    watchlist: number;
    priceHistory: number;
};

export class BackupError extends Error {}

type Db = Awaited<ReturnType<typeof getLorcanaDatabase>>;

const allRows = async (db: Db, sql: string, params: unknown[] = []): Promise<Row[]> => {
    const [result] = await db.executeSql(sql, params);
    const rows: Row[] = [];
    for (let i = 0; i < result.rows.length; i++) {
        rows.push(result.rows.item(i));
    }
    return rows;
};

export const createBackup = async (): Promise<Backup> => {
    const db = await getLorcanaDatabase();
    const tables = {} as Record<BackupTable, Row[]>;
    for (const table of BACKUP_TABLES) {
        tables[table] = await allRows(db, `SELECT * FROM ${table}`);
    }
    const collected = await allRows(db, 'SELECT Unique_ID FROM lorcana_cards WHERE collected = 1');
    return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        createdAt: new Date().toISOString(),
        tables,
        collectedCardIds: collected.map(r => String(r.Unique_ID)),
    };
};

export const summarizeBackup = (backup: Backup): BackupSummary => {
    const cards = backup.tables.lorcana_collection_cards;
    return {
        createdAt: backup.createdAt,
        collections: backup.tables.lorcana_collections.length,
        collectionCards: cards.length,
        cardCopies: cards.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0),
        decks: backup.tables.lorcana_decks.length,
        watchlist: backup.tables.lorcana_price_watchlist.length,
        priceHistory: backup.tables.lorcana_price_history.length,
    };
};

const NOT_A_BACKUP = 'This file is not a Lorcana Collector backup.';

export const parseBackup = (text: string): Backup => {
    let data: any;
    try {
        data = JSON.parse(text);
    } catch {
        throw new BackupError(NOT_A_BACKUP);
    }
    if (!data || data.format !== BACKUP_FORMAT || typeof data.version !== 'number') {
        throw new BackupError(NOT_A_BACKUP);
    }
    if (data.version > BACKUP_VERSION) {
        throw new BackupError('This backup was made by a newer version of the app. Update the app, then restore it.');
    }
    const tables = data.tables ?? {};
    for (const table of BACKUP_TABLES) {
        tables[table] = tables[table] ?? [];
        if (!Array.isArray(tables[table]) || tables[table].some((r: unknown) => !r || typeof r !== 'object')) {
            throw new BackupError('This backup file is damaged and cannot be restored.');
        }
    }
    const collected = Array.isArray(data.collectedCardIds) ? data.collectedCardIds.map(String) : [];
    return {
        format: BACKUP_FORMAT,
        version: data.version,
        createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
        tables,
        collectedCardIds: collected,
    };
};

const columnsOf = async (db: Db, table: string): Promise<Set<string>> =>
    new Set((await allRows(db, `PRAGMA table_info(${table})`)).map(r => String(r.name)));

const toSqlValue = (value: unknown): unknown =>
    value === undefined ? null : typeof value === 'boolean' ? (value ? 1 : 0) : value;

/**
 * Replaces the user's data with the backup's, in one transaction: if any row
 * fails, nothing changes. Columns the current schema lacks are ignored and
 * missing ones take their defaults, so older and newer backups both restore.
 */
export const restoreBackup = async (backup: Backup): Promise<BackupSummary> => {
    const db = await getLorcanaDatabase();
    const columns: Record<string, Set<string>> = {};
    for (const table of BACKUP_TABLES) {
        columns[table] = await columnsOf(db, table);
    }

    await db.executeSql('BEGIN TRANSACTION');
    try {
        for (const table of [...BACKUP_TABLES].reverse()) {
            await db.executeSql(`DELETE FROM ${table}`);
        }
        for (const table of BACKUP_TABLES) {
            for (const row of backup.tables[table]) {
                const keys = Object.keys(row).filter(k => columns[table].has(k));
                if (keys.length === 0) {
                    continue;
                }
                await db.executeSql(
                    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
                    keys.map(k => toSqlValue(row[k])),
                );
            }
        }

        await db.executeSql('UPDATE lorcana_cards SET collected = 0 WHERE collected <> 0');
        const ids = backup.collectedCardIds;
        for (let i = 0; i < ids.length; i += 500) {
            const chunk = ids.slice(i, i + 500);
            await db.executeSql(
                `UPDATE lorcana_cards SET collected = 1 WHERE Unique_ID IN (${chunk.map(() => '?').join(', ')})`,
                chunk,
            );
        }
        // Anything in a collection counts as collected, even if the backup's list missed it.
        await db.executeSql(
            'UPDATE lorcana_cards SET collected = 1 WHERE Unique_ID IN (SELECT card_id FROM lorcana_collection_cards)',
        );
        await db.executeSql('COMMIT');
    } catch (error) {
        try {
            await db.executeSql('ROLLBACK');
        } catch {
            // ignore rollback failure; the original error matters more
        }
        throw error;
    }
    return summarizeBackup(backup);
};
