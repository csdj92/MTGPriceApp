import { getLorcanaDatabase } from './DatabaseAccess';
import { priceService } from './PriceService';
import { checkPriceAlerts } from './priceAlerts';

export const LAST_PRICE_UPDATE_KEY = 'last_price_update';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export type DailyRefreshResult = { ran: boolean; updated: number; skipped: number };

let inFlight: Promise<DailyRefreshResult> | null = null;

/** True when prices have never been refreshed or the last refresh was over a day ago. */
export const isDailyPriceRefreshDue = async (): Promise<boolean> => {
    const db = await getLorcanaDatabase();
    const [row] = await db.executeSql('SELECT value FROM lorcana_app_settings WHERE key = ?', [LAST_PRICE_UPDATE_KEY]);
    const last = row.rows.length > 0 ? Date.parse(row.rows.item(0).value) : NaN;
    return Number.isNaN(last) || Date.now() - last >= ONE_DAY_MS;
};

const run = async (): Promise<DailyRefreshResult> => {
    if (!(await isDailyPriceRefreshDue())) {
        return { ran: false, updated: 0, skipped: 0 };
    }

    const db = await getLorcanaDatabase();
    const { updated, skipped } = await priceService.updateAllPrices(1);

    // Record the run only if something was refreshed or nothing needed it. When
    // offline every stale card is skipped, and the next run should try again.
    if (updated > 0 || skipped === 0) {
        await db.executeSql('INSERT OR REPLACE INTO lorcana_app_settings (key, value) VALUES (?, ?)', [
            LAST_PRICE_UPDATE_KEY,
            new Date().toISOString(),
        ]);
    }
    if (updated > 0) {
        try {
            await checkPriceAlerts();
        } catch (error) {
            console.error('[PriceRefresh] Price alert check failed:', error);
        }
    }
    return { ran: true, updated, skipped };
};

/**
 * Refreshes every price by set (PriceService.updateAllPrices) if the last
 * refresh was over a day ago. Called a few seconds after app startup and by the
 * Android background job (headless JS task 'PriceRefresh'); overlapping calls
 * share one run.
 */
export const runDailyPriceRefreshIfDue = (): Promise<DailyRefreshResult> => {
    if (!inFlight) {
        inFlight = run().finally(() => {
            inFlight = null;
        });
    }
    return inFlight;
};
