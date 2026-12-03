import { getLorcanaDatabase } from './DatabaseAccess';
import { priceService } from './PriceService';
import { checkPriceAlerts } from './priceAlerts';
import { downloadFallbackPrices, getFallbackPrices, isFallbackDue } from './fallbackPrices';

export const LAST_PRICE_UPDATE_KEY = 'last_price_update';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/** ran: the Lorcast refresh ran. filled: cards that got a TCGplayer fallback price. */
export type DailyRefreshResult = { ran: boolean; updated: number; skipped: number; filled: number };

let inFlight: Promise<DailyRefreshResult> | null = null;

/** True when prices have never been refreshed or the last refresh was over a day ago. */
export const isDailyPriceRefreshDue = async (): Promise<boolean> => {
    const db = await getLorcanaDatabase();
    const [row] = await db.executeSql('SELECT value FROM lorcana_app_settings WHERE key = ?', [LAST_PRICE_UPDATE_KEY]);
    const last = row.rows.length > 0 ? Date.parse(row.rows.item(0).value) : NaN;
    return Number.isNaN(last) || Date.now() - last >= ONE_DAY_MS;
};

/** The Lorcast refresh or the fallback-price download is due. */
export const isAnyPriceRefreshDue = async (): Promise<boolean> =>
    (await isDailyPriceRefreshDue()) || (await isFallbackDue());

const run = async (): Promise<DailyRefreshResult> => {
    const due = await isDailyPriceRefreshDue();
    const fallbackDue = await isFallbackDue();
    if (!due && !fallbackDue) {
        return { ran: false, updated: 0, skipped: 0, filled: 0 };
    }

    // TCGplayer prices for cards Lorcast has none for (see fallbackPrices.ts).
    const fallback = fallbackDue ? await downloadFallbackPrices() : await getFallbackPrices();

    let updated = 0;
    let skipped = 0;
    if (due) {
        const db = await getLorcanaDatabase();
        ({ updated, skipped } = await priceService.updateAllPrices(1, fallback));

        // Record the run only if something was refreshed or nothing needed it. When
        // offline every stale card is skipped, and the next run should try again.
        if (updated > 0 || skipped === 0) {
            await db.executeSql('INSERT OR REPLACE INTO lorcana_app_settings (key, value) VALUES (?, ?)', [
                LAST_PRICE_UPDATE_KEY,
                new Date().toISOString(),
            ]);
        }
    }
    const filled = await priceService.fillUnpricedFromFallback(fallback);

    if (updated > 0 || filled > 0) {
        try {
            await checkPriceAlerts();
        } catch (error) {
            console.error('[PriceRefresh] Price alert check failed:', error);
        }
    }
    return { ran: due, updated, skipped, filled };
};

/**
 * Refreshes every price by set (PriceService.updateAllPrices) if the last
 * refresh was over a day ago, and once a day downloads the TCGplayer fallback
 * prices for cards Lorcast has none for. Called a few seconds after app startup and by the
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
