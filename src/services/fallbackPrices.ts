import { getLorcanaDatabase } from './DatabaseAccess';
import { toStoredLorcanaPrices } from '../utils/effectivePrice';
import { buildLorcanaUniqueId } from '../utils/lorcanaSetMapping';

/**
 * TCGplayer prices for cards Lorcast lists without one (e.g. D23 Collection
 * #7-16). scripts/price-sync/tcgcsvFallback.js builds the file once a day from
 * TCGCSV's copy of TCGplayer prices and publishes it on this repo's price-data
 * branch; the app downloads it with the daily price refresh and keeps the last
 * good copy. Lorcast stays the main source: these prices are used only when
 * Lorcast has none.
 */
export const FALLBACK_URL =
    'https://raw.githubusercontent.com/csdj92/MTGPriceApp/price-data/tcgplayer-fallback.json';
const STORE_KEY = 'tcgplayer_fallback_prices';
const UPDATED_KEY = 'tcgplayer_fallback_checked';
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 15000;

export type StoredPrice = { usd: string | null; usd_foil: string | null; tcgplayer_id: string | null };
export type FallbackPrices = Map<string, StoredPrice>;

type FileEntry = {
    set: string;
    number: string;
    rarity?: string | null;
    usd: string | null;
    usd_foil: string | null;
    tcgplayer_id: number | string | null;
};

const amount = (v: unknown) => {
    const n = Number(v);
    return v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n > 0;
};

export const hasPrice = (p: { usd?: unknown; usd_foil?: unknown } | null | undefined): boolean =>
    !!p && (amount(p.usd) || amount(p.usd_foil));

/** Card id -> stored price, from the published file. Throws on a file it does not understand. */
export const parseFallbackFile = (data: unknown): FallbackPrices => {
    const file = data as { version?: number; cards?: FileEntry[] };
    if (!file || file.version !== 1 || !Array.isArray(file.cards)) {
        throw new Error('Unrecognized fallback price file');
    }
    const prices: FallbackPrices = new Map();
    for (const entry of file.cards) {
        const id = buildLorcanaUniqueId(entry.set, entry.number);
        if (!id || !(amount(entry.usd) || amount(entry.usd_foil))) continue;
        prices.set(id, {
            ...toStoredLorcanaPrices(entry.rarity, entry.usd, entry.usd_foil),
            tcgplayer_id: entry.tcgplayer_id === null || entry.tcgplayer_id === undefined ? null : String(entry.tcgplayer_id),
        });
    }
    return prices;
};

/** The Lorcast price, or the fallback price when Lorcast has none. */
export const withFallback = (cardId: string | undefined, price: StoredPrice, fallback: FallbackPrices): StoredPrice => {
    if (hasPrice(price) || !cardId) return price;
    return fallback.get(cardId) ?? price;
};

let cache: FallbackPrices | null = null;

const readSetting = async (key: string): Promise<string | null> => {
    const db = await getLorcanaDatabase();
    const [r] = await db.executeSql('SELECT value FROM lorcana_app_settings WHERE key = ?', [key]);
    return r.rows.length > 0 ? r.rows.item(0).value : null;
};
const writeSetting = async (key: string, value: string) => {
    const db = await getLorcanaDatabase();
    await db.executeSql('INSERT OR REPLACE INTO lorcana_app_settings (key, value) VALUES (?, ?)', [key, value]);
};

/** The last downloaded fallback prices (empty if never downloaded). */
export const getFallbackPrices = async (): Promise<FallbackPrices> => {
    if (cache) return cache;
    try {
        const saved = await readSetting(STORE_KEY);
        cache = saved ? new Map(Object.entries(JSON.parse(saved) as Record<string, StoredPrice>)) : new Map();
    } catch (error) {
        console.warn('[FallbackPrices] Saved copy unreadable:', error);
        cache = new Map();
    }
    return cache;
};

/** True when the file has not been checked in the last day. */
export const isFallbackDue = async (): Promise<boolean> => {
    const last = Date.parse((await readSetting(UPDATED_KEY)) ?? '');
    return Number.isNaN(last) || Date.now() - last >= ONE_DAY_MS;
};

/**
 * Downloads the published file and keeps it. On any failure (offline, file
 * missing) the previous copy stays in use and the next refresh tries again.
 */
export const downloadFallbackPrices = async (): Promise<FallbackPrices> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(FALLBACK_URL, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const prices = parseFallbackFile(await res.json());
        await writeSetting(STORE_KEY, JSON.stringify(Object.fromEntries(prices)));
        await writeSetting(UPDATED_KEY, new Date().toISOString());
        cache = prices;
        console.log('[FallbackPrices] Downloaded', prices.size, 'TCGplayer prices');
        return prices;
    } catch (error) {
        console.warn('[FallbackPrices] Download failed, keeping the last copy:', error);
        return getFallbackPrices();
    } finally {
        clearTimeout(timer);
    }
};

/** For tests. */
export const resetFallbackCache = () => {
    cache = null;
};
