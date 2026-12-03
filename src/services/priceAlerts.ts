import { Alert, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { getLorcanaDatabase } from './DatabaseAccess';

/**
 * Price alerts: after prices refresh, notify once when a watched card crosses
 * its buy target (price at or below) or sell target (at or above). Each
 * watchlist row remembers whether its buy/sell alert was already sent; the flag
 * clears when the price moves back, so a later crossing notifies again. Saving
 * new targets records the current state, so a target that is already met
 * shows in the app at once instead of as a notification the next day.
 */
export const PRICE_ALERTS_KEY = 'price_alerts_enabled';
export const MAX_NOTIFICATIONS = 5;

type NativeNotifier = {
    show: (key: string, title: string, body: string) => Promise<boolean>;
    areEnabled: () => Promise<boolean>;
};
const notifier = (): NativeNotifier | undefined => NativeModules.PriceAlertNotifier;

export type AlertRow = {
    card_id: string;
    name: string;
    price: number | null;
    target_buy: number | null;
    target_sell: number | null;
    buy_alerted: number;
    sell_alerted: number;
};
export type PriceAlert = { key: string; cardId: string; kind: 'buy' | 'sell'; title: string; body: string };
export type AlertPlan = {
    alerts: PriceAlert[];
    flags: { cardId: string; buy: number; sell: number }[];
};

const money = (n: number) => `$${n.toFixed(2)}`;

export const buyHit = (r: Pick<AlertRow, 'price' | 'target_buy'>) =>
    r.target_buy !== null && r.price !== null && r.price > 0 && r.price <= r.target_buy;
export const sellHit = (r: Pick<AlertRow, 'price' | 'target_sell'>) =>
    r.target_sell !== null && r.price !== null && r.price >= r.target_sell;

/** Which alerts to send and how each row's sent flags should end up. */
export const planPriceAlerts = (rows: AlertRow[]): AlertPlan => {
    const alerts: PriceAlert[] = [];
    const flags: AlertPlan['flags'] = [];
    for (const r of rows) {
        const buy = buyHit(r) ? 1 : 0;
        const sell = sellHit(r) ? 1 : 0;
        if (buy && !r.buy_alerted) {
            alerts.push({
                key: `buy:${r.card_id}`,
                cardId: r.card_id,
                kind: 'buy',
                title: `Buy price reached: ${r.name}`,
                body: `Now ${money(r.price!)}, at or below your target of ${money(r.target_buy!)}.`,
            });
        }
        if (sell && !r.sell_alerted) {
            alerts.push({
                key: `sell:${r.card_id}`,
                cardId: r.card_id,
                kind: 'sell',
                title: `Sell price reached: ${r.name}`,
                body: `Now ${money(r.price!)}, at or above your target of ${money(r.target_sell!)}.`,
            });
        }
        if (buy !== (r.buy_alerted ? 1 : 0) || sell !== (r.sell_alerted ? 1 : 0)) {
            flags.push({ cardId: r.card_id, buy, sell });
        }
    }
    return { alerts, flags };
};

const checkedDbs = new WeakSet<object>();
/** Adds the sent-flag columns to older databases (also safe from the background task). */
export const ensureAlertColumns = async (): Promise<void> => {
    const db = await getLorcanaDatabase();
    if (checkedDbs.has(db)) return;
    const [info] = await db.executeSql('PRAGMA table_info(lorcana_price_watchlist)');
    const names = new Set<string>();
    for (let i = 0; i < info.rows.length; i++) names.add(info.rows.item(i).name);
    if (!names.has('buy_alerted')) {
        await db.executeSql('ALTER TABLE lorcana_price_watchlist ADD COLUMN buy_alerted INTEGER NOT NULL DEFAULT 0');
    }
    if (!names.has('sell_alerted')) {
        await db.executeSql('ALTER TABLE lorcana_price_watchlist ADD COLUMN sell_alerted INTEGER NOT NULL DEFAULT 0');
    }
    checkedDbs.add(db);
};

const loadRows = async (cardId?: string): Promise<AlertRow[]> => {
    await ensureAlertColumns();
    const db = await getLorcanaDatabase();
    const [result] = await db.executeSql(
        `SELECT w.card_id, lc.Name AS name, w.target_buy, w.target_sell, w.buy_alerted, w.sell_alerted,
                CAST(COALESCE(lcp.usd, lc.price_usd) AS REAL) AS price
         FROM lorcana_price_watchlist w
         JOIN lorcana_cards lc ON lc.Unique_ID = w.card_id
         LEFT JOIN lorcana_card_prices lcp ON lcp.card_id = w.card_id
         WHERE (w.target_buy IS NOT NULL OR w.target_sell IS NOT NULL) ${cardId ? 'AND w.card_id = ?' : ''}`,
        cardId ? [cardId] : [],
    );
    return result.rows.raw() as AlertRow[];
};

const saveFlags = async (flags: AlertPlan['flags']) => {
    const db = await getLorcanaDatabase();
    for (const f of flags) {
        await db.executeSql('UPDATE lorcana_price_watchlist SET buy_alerted = ?, sell_alerted = ? WHERE card_id = ?', [
            f.buy,
            f.sell,
            f.cardId,
        ]);
    }
};

export const arePriceAlertsEnabled = async (): Promise<boolean> => {
    const db = await getLorcanaDatabase();
    const [r] = await db.executeSql('SELECT value FROM lorcana_app_settings WHERE key = ?', [PRICE_ALERTS_KEY]);
    return r.rows.length === 0 || r.rows.item(0).value !== '0';
};

export const setPriceAlertsEnabled = async (enabled: boolean): Promise<void> => {
    const db = await getLorcanaDatabase();
    await db.executeSql('INSERT OR REPLACE INTO lorcana_app_settings (key, value) VALUES (?, ?)', [
        PRICE_ALERTS_KEY,
        enabled ? '1' : '0',
    ]);
};

/** Shows a notification; false when notifications are off or unavailable. */
export const showNotification = async (key: string, title: string, body: string): Promise<boolean> => {
    const native = notifier();
    if (!native) return false;
    try {
        return await native.show(key, title, body);
    } catch (error) {
        console.error('[PriceAlerts] Could not show notification:', error);
        return false;
    }
};

/**
 * Sends notifications for targets newly reached. Called after the daily price
 * refresh (in the app or the background job). Returns the alerts sent.
 */
export const checkPriceAlerts = async (): Promise<PriceAlert[]> => {
    if (!(await arePriceAlertsEnabled())) return [];
    const { alerts, flags } = planPriceAlerts(await loadRows());
    const shown = alerts.slice(0, MAX_NOTIFICATIONS);
    for (const a of shown) {
        await showNotification(a.key, a.title, a.body);
    }
    if (alerts.length > shown.length) {
        const more = alerts.length - shown.length;
        await showNotification('more', `${more} more watchlist ${more === 1 ? 'price' : 'prices'} reached`, 'Open your watchlist to see them.');
    }
    await saveFlags(flags);
    console.log('[PriceAlerts] checked:', alerts.length, 'new alert(s)');
    return alerts;
};

/** After targets are saved: record what is already met, so only later crossings notify. */
export const syncAlertFlags = async (cardId: string): Promise<{ buy: boolean; sell: boolean }> => {
    const rows = await loadRows(cardId);
    const db = await getLorcanaDatabase();
    const row = rows[0];
    const buy = row ? buyHit(row) : false;
    const sell = row ? sellHit(row) : false;
    await db.executeSql('UPDATE lorcana_price_watchlist SET buy_alerted = ?, sell_alerted = ? WHERE card_id = ?', [
        buy ? 1 : 0,
        sell ? 1 : 0,
        cardId,
    ]);
    return { buy, sell };
};

/** Asks for notification permission (Android 13+). True if notifications can be shown. */
export const ensureNotificationPermission = async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return false;
    if (Number(Platform.Version) >= 33) {
        const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (result !== PermissionsAndroid.RESULTS.GRANTED) return false;
    }
    return (await notifier()?.areEnabled()) ?? false;
};

/**
 * After the user saves price targets: ask for notification permission (first
 * time only), and say so when a target is already met, since that one will
 * not notify until the price moves away and comes back.
 */
export const afterTargetsSaved = async (
    cardName: string,
    hasTarget: boolean,
    met: { buy: boolean; sell: boolean },
): Promise<void> => {
    if (hasTarget && (await arePriceAlertsEnabled())) {
        await ensureNotificationPermission().catch(() => false);
    }
    if (met.buy || met.sell) {
        Alert.alert(
            'Already at your target',
            `${cardName} is already ${met.buy ? 'at or below your buy price' : 'at or above your sell price'}. ` +
                "You'll get an alert the next time it crosses it.",
        );
    }
};
