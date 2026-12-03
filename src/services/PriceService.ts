import { getLorcanaDatabase } from './DatabaseAccess';
import { LorcastCard, lorcastAPI } from './LorcastAPIService';
import { getPreferredLorcastImageUrl } from '../utils/lorcastImage';
import { toStoredLorcanaPrices } from '../utils/effectivePrice';
import { buildLorcanaUniqueId } from '../utils/lorcanaSetMapping';
import { FallbackPrices, getFallbackPrices, hasPrice, withFallback } from './fallbackPrices';

export type PriceLookupCard = {
    Name: string;
    Set_Num?: number;
    Rarity?: string;
    Card_Num?: number;
    Unique_ID?: string;
};

export type LorcanaPrice = {
    usd: string | null;
    usd_foil: string | null;
    tcgplayer_id: string | null;
};

const DEFAULT_CACHE_HOURS = 24;
const HISTORY_DEDUPE_WINDOW_MS = 60 * 60 * 1000;

const toIsoCutoff = (hours: number): string => {
    return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
};

const normalizeText = (value?: string | null): string => {
    return (value || '').trim().toLowerCase();
};

const normalizeRarity = (value?: string | null): string => {
    return normalizeText(value).replace(/[\s-]+/g, '_');
};

const normalizePriceValue = (value: unknown): string | null => {
    if (value === null || value === undefined || value === '') {
        return null;
    }
    return String(value);
};

const toPositiveInt = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
        return null;
    }

    return Math.trunc(parsed);
};

const splitCardName = (name: string): { baseName: string; version: string } => {
    const parts = name.split(' - ');
    return {
        baseName: parts[0]?.trim() || name.trim(),
        version: parts.length > 1 ? parts.slice(1).join(' - ').trim() : '',
    };
};

const escapeQueryText = (value: string): string => value.replace(/"/g, '\\"');

/**
 * Maps a lorcana_card_prices row to a LorcanaPrice. Foil-only printings
 * (Enchanted, Iconic, most Epics) have no non-foil market price, so usd falls
 * back to usd_foil — the same rule toPricePayload applies to fresh Lorcast data.
 */
const toStoredPrice = (row: { usd?: unknown; usd_foil?: unknown; tcgplayer_id?: unknown }): LorcanaPrice => {
    const usd = normalizePriceValue(row.usd);
    const usdFoil = normalizePriceValue(row.usd_foil);
    return {
        usd: usd ?? usdFoil,
        usd_foil: usdFoil,
        tcgplayer_id: row.tcgplayer_id !== null && row.tcgplayer_id !== undefined
            ? String(row.tcgplayer_id)
            : null,
    };
};

class PriceService {
    /**
     * Reads the stored price for a card. `maxAgeHours: null` returns the last
     * known price regardless of age (used when Lorcast can't be reached).
     */
    private async getCachedPriceByCardId(cardId: string, maxAgeHours: number | null = DEFAULT_CACHE_HOURS): Promise<LorcanaPrice | null> {
        const db = await getLorcanaDatabase();
        const [result] = maxAgeHours === null
            ? await db.executeSql(
                `SELECT usd, usd_foil, tcgplayer_id, last_updated
                 FROM lorcana_card_prices
                 WHERE card_id = ?`,
                [cardId]
            )
            : await db.executeSql(
                `SELECT usd, usd_foil, tcgplayer_id, last_updated
                 FROM lorcana_card_prices
                 WHERE card_id = ? AND last_updated IS NOT NULL AND last_updated >= ?`,
                [cardId, toIsoCutoff(maxAgeHours)]
            );

        if (result.rows.length === 0) {
            return null;
        }

        return toStoredPrice(result.rows.item(0));
    }

    /** Stored prices keyed by Unique_ID (or Name). maxAgeHours null = any age (no network). */
    async getRecentPricesForCards(
        cards: Array<Pick<PriceLookupCard, 'Unique_ID' | 'Name'>>,
        maxAgeHours: number | null = DEFAULT_CACHE_HOURS
    ): Promise<Record<string, LorcanaPrice>> {
        const uniqueCardIds = Array.from(
            new Set(
                cards
                    .map((card) => card.Unique_ID)
                    .filter((cardId): cardId is string => Boolean(cardId))
            )
        );

        if (uniqueCardIds.length === 0) {
            return {};
        }

        const db = await getLorcanaDatabase();
        const placeholders = uniqueCardIds.map(() => '?').join(', ');
        const ageFilter = maxAgeHours === null ? '' : 'AND last_updated IS NOT NULL AND last_updated >= ?';
        const params = maxAgeHours === null ? uniqueCardIds : [...uniqueCardIds, toIsoCutoff(maxAgeHours)];

        const [result] = await db.executeSql(
            `SELECT card_id, usd, usd_foil, tcgplayer_id
             FROM lorcana_card_prices
             WHERE card_id IN (${placeholders}) ${ageFilter}`,
            params
        );

        const byUniqueId: Record<string, LorcanaPrice> = {};
        for (let i = 0; i < result.rows.length; i++) {
            const row = result.rows.item(i);
            byUniqueId[row.card_id] = toStoredPrice(row);
        }

        const response: Record<string, LorcanaPrice> = {};
        for (const card of cards) {
            const cacheKey = card.Unique_ID || card.Name;
            if (!cacheKey) {
                continue;
            }

            const cached = card.Unique_ID ? byUniqueId[card.Unique_ID] : null;
            if (cached) {
                response[cacheKey] = cached;
            }
        }

        return response;
    }

    private scoreSearchResult(card: PriceLookupCard, candidate: LorcastCard): number {
        const { baseName, version } = splitCardName(card.Name);
        const candidateName = candidate?.name || '';
        const candidateVersion = candidate?.version || '';
        const candidateCollectorNumber = candidate?.collector_number || '';
        const normalizedCardNumber = toPositiveInt(card.Card_Num);
        const normalizedSetNumber = toPositiveInt(card.Set_Num);
        const targetCollectorNumber = normalizedCardNumber !== null ? String(normalizedCardNumber) : '';

        let score = 0;

        if (normalizeText(candidateName) === normalizeText(card.Name)) {
            score += 90;
        } else if (normalizeText(candidateName) === normalizeText(baseName)) {
            score += 65;
        } else if (
            normalizeText(candidateName).includes(normalizeText(baseName)) ||
            normalizeText(baseName).includes(normalizeText(candidateName))
        ) {
            score += 35;
        }

        if (version) {
            if (normalizeText(candidateVersion) === normalizeText(version)) {
                score += 25;
            } else if (
                normalizeText(candidateVersion).includes(normalizeText(version)) ||
                normalizeText(version).includes(normalizeText(candidateVersion))
            ) {
                score += 12;
            }
        }

        if (targetCollectorNumber && candidateCollectorNumber === targetCollectorNumber) {
            score += 20;
        }

        if (normalizedSetNumber !== null) {
            const setAsString = String(normalizedSetNumber);
            if (
                candidate?.set?.id === setAsString ||
                candidate?.set?.code?.toUpperCase() === setAsString.toUpperCase()
            ) {
                score += 20;
            }
        }

        if (normalizeRarity(card.Rarity) && normalizeRarity(card.Rarity) === normalizeRarity(candidate?.rarity)) {
            score += 10;
        }

        return score;
    }

    private pickBestSearchResult(card: PriceLookupCard, candidates: LorcastCard[]): LorcastCard | null {
        if (!Array.isArray(candidates) || candidates.length === 0) {
            return null;
        }

        let best: { score: number; card: LorcastCard } | null = null;
        for (const candidate of candidates) {
            const score = this.scoreSearchResult(card, candidate);
            if (!best || score > best.score) {
                best = { score, card: candidate };
            }
        }

        return best?.card || candidates[0];
    }

    private async findCardFromLorcast(card: PriceLookupCard): Promise<LorcastCard | null> {
        const normalizedSetNumber = toPositiveInt(card.Set_Num);
        const normalizedCardNumber = toPositiveInt(card.Card_Num);

        if (normalizedSetNumber !== null && normalizedCardNumber !== null) {
            const direct = await lorcastAPI.fetchCard(normalizedSetNumber, normalizedCardNumber);
            if (direct) {
                return direct;
            }
        }

        const { baseName, version } = splitCardName(card.Name);
        const queryParts = [
            `name:"${escapeQueryText(baseName)}"`,
            version ? `version:"${escapeQueryText(version)}"` : '',
            normalizedSetNumber !== null ? `set:${normalizedSetNumber}` : '',
            card.Rarity ? `rarity:${normalizeRarity(card.Rarity)}` : '',
        ].filter(Boolean);

        try {
            const strictResults = await lorcastAPI.searchCards(queryParts.join(' '), 'prints');
            const strictMatch = this.pickBestSearchResult(card, strictResults);
            if (strictMatch) {
                return strictMatch;
            }
        } catch (error) {
            console.warn('[PriceService] Strict Lorcast search failed, falling back to lenient query', error);
        }

        try {
            const lenientResults = await lorcastAPI.searchCards(`name:"${escapeQueryText(baseName)}"`, 'prints');
            return this.pickBestSearchResult(card, lenientResults);
        } catch (error) {
            console.warn('[PriceService] Lenient Lorcast search failed', error);
            return null;
        }
    }

    private toPricePayload(card: PriceLookupCard, lorcastCard: LorcastCard): LorcanaPrice {
        return {
            ...toStoredLorcanaPrices(card.Rarity, lorcastCard?.prices?.usd, lorcastCard?.prices?.usd_foil),
            tcgplayer_id: lorcastCard?.tcgplayer_id !== null && lorcastCard?.tcgplayer_id !== undefined
                ? String(lorcastCard.tcgplayer_id)
                : null,
        };
    }

    // Serializes DB writes so concurrent price lookups (updateAllPrices runs
    // batches of 10 via Promise.all) can't interleave their BEGIN/COMMIT pairs
    // on the shared connection.
    private writeQueue: Promise<unknown> = Promise.resolve();

    private refreshListeners = new Set<() => void>();

    /** Called after the background refresh writes new prices. Returns an unsubscribe function. */
    onPricesRefreshed(listener: () => void): () => void {
        this.refreshListeners.add(listener);
        return () => {
            this.refreshListeners.delete(listener);
        };
    }

    private notifyPricesRefreshed(): void {
        for (const listener of Array.from(this.refreshListeners)) {
            try {
                listener();
            } catch (error) {
                console.warn('[PriceService] Price refresh listener failed', error);
            }
        }
    }

    private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
        const result = this.writeQueue.then(fn, fn);
        this.writeQueue = result.catch(() => undefined);
        return result;
    }

    private async isFirstScan(cardId: string): Promise<boolean> {
        const db = await getLorcanaDatabase();
        const [result] = await db.executeSql(
            'SELECT COUNT(*) as count FROM lorcana_price_history WHERE card_id = ?',
            [cardId]
        );
        return result.rows.item(0).count === 0;
    }

    private async savePriceHistory(
        cardId: string,
        price: LorcanaPrice,
        isFirstScan: boolean
    ): Promise<void> {
        const db = await getLorcanaDatabase();
        const [lastRecord] = await db.executeSql(
            `SELECT usd, usd_foil, recorded_at
             FROM lorcana_price_history
             WHERE card_id = ?
             ORDER BY recorded_at DESC
             LIMIT 1`,
            [cardId]
        );

        if (lastRecord.rows.length > 0) {
            const latest = lastRecord.rows.item(0);
            const lastRecordedAt = new Date(latest.recorded_at).getTime();
            const pricesUnchanged = latest.usd === price.usd && latest.usd_foil === price.usd_foil;
            const tooRecent = Date.now() - lastRecordedAt < HISTORY_DEDUPE_WINDOW_MS;
            if (pricesUnchanged && tooRecent) {
                return;
            }
        }

        await db.executeSql(
            `INSERT INTO lorcana_price_history (card_id, usd, usd_foil, tcgplayer_id, recorded_at, first_scan)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
                cardId,
                price.usd,
                price.usd_foil,
                price.tcgplayer_id,
                new Date().toISOString(),
                isFirstScan ? 1 : 0,
            ]
        );
    }

    private async persistCurrentPrice(cardId: string, price: LorcanaPrice, imageUrl: string | null): Promise<void> {
        const db = await getLorcanaDatabase();
        const timestamp = new Date().toISOString();

        await db.executeSql(
            `INSERT OR REPLACE INTO lorcana_card_prices (card_id, usd, usd_foil, tcgplayer_id, last_updated)
             VALUES (?, ?, ?, ?, ?)`,
            [cardId, price.usd, price.usd_foil, price.tcgplayer_id, timestamp]
        );

        if (imageUrl) {
            await db.executeSql(
                `UPDATE lorcana_cards
                 SET price_usd = ?, price_usd_foil = ?, last_updated = ?, Image = ?
                 WHERE Unique_ID = ?`,
                [price.usd, price.usd_foil, timestamp, imageUrl, cardId]
            );
            return;
        }

        await db.executeSql(
            `UPDATE lorcana_cards
             SET price_usd = ?, price_usd_foil = ?, last_updated = ?
             WHERE Unique_ID = ?`,
            [price.usd, price.usd_foil, timestamp, cardId]
        );
    }

    async getCardPrice(
        card: PriceLookupCard,
        options: { forceRefresh?: boolean; maxAgeHours?: number; skipRecentCacheLookup?: boolean } = {}
    ): Promise<LorcanaPrice> {
        const {
            forceRefresh = false,
            maxAgeHours = DEFAULT_CACHE_HOURS,
            skipRecentCacheLookup = false,
        } = options;

        if (!card || !card.Name) {
            return { usd: null, usd_foil: null, tcgplayer_id: null };
        }

        if (card.Unique_ID && !forceRefresh && !skipRecentCacheLookup) {
            const cached = await this.getCachedPriceByCardId(card.Unique_ID, maxAgeHours);
            if (cached) {
                return cached;
            }
        }

        const lorcastCard = await this.findCardFromLorcast(card);
        if (!lorcastCard) {
            // Offline, rate-limited, or Lorcast has no match: a stale price beats no price.
            const lastKnown = card.Unique_ID ? await this.getCachedPriceByCardId(card.Unique_ID, null) : null;
            return lastKnown ?? { usd: null, usd_foil: null, tcgplayer_id: null };
        }

        // Lorcast has no TCGplayer link for some promos; use the TCGplayer fallback then.
        const price = withFallback(card.Unique_ID, this.toPricePayload(card, lorcastCard), await getFallbackPrices());
        const imageUrl = getPreferredLorcastImageUrl(lorcastCard);

        if (card.Unique_ID) {
            const cardId = card.Unique_ID;
            // One transaction per card: the current price and its history row
            // are written atomically instead of as separate implicit commits.
            await this.runExclusive(async () => {
                const db = await getLorcanaDatabase();
                await db.executeSql('BEGIN TRANSACTION');
                try {
                    const firstScan = await this.isFirstScan(cardId);
                    await this.persistCurrentPrice(cardId, price, imageUrl);
                    await this.savePriceHistory(cardId, price, firstScan);
                    await db.executeSql('COMMIT');
                } catch (error) {
                    try {
                        await db.executeSql('ROLLBACK');
                    } catch {
                        // ignore rollback failure; the original error matters more
                    }
                    throw error;
                }
            });
        }

        return price;
    }

    async cleanupPriceHistory(daysToKeep: number = 15): Promise<number> {
        const db = await getLorcanaDatabase();
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);
        const cutoff = cutoffDate.toISOString();

        const [before] = await db.executeSql('SELECT COUNT(*) as count FROM lorcana_price_history');
        const beforeCount = before.rows.item(0).count;

        await db.executeSql(
            `DELETE FROM lorcana_price_history
             WHERE recorded_at < ?
               AND first_scan = 0`,
            [cutoff]
        );

        const [after] = await db.executeSql('SELECT COUNT(*) as count FROM lorcana_price_history');
        const afterCount = after.rows.item(0).count;
        return beforeCount - afterCount;
    }

    async updateAllPrices(
        daysThreshold: number = 1,
        fallback: FallbackPrices = new Map(),
    ): Promise<{ updated: number; skipped: number }> {
        const db = await getLorcanaDatabase();
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - daysThreshold);
        const cutoff = cutoffDate.toISOString();

        const [cardsToUpdate] = await db.executeSql(
            `SELECT lc.Unique_ID
             FROM lorcana_cards lc
             LEFT JOIN lorcana_card_prices lcp ON lc.Unique_ID = lcp.card_id
             WHERE lcp.card_id IS NULL OR lcp.last_updated < ?`,
            [cutoff]
        );
        const stale = new Set<string>();
        for (let i = 0; i < cardsToUpdate.rows.length; i++) {
            stale.add(cardsToUpdate.rows.item(i).Unique_ID);
        }
        if (stale.size === 0) {
            return { updated: 0, skipped: 0 };
        }

        // One listing per set (~2 requests) instead of one request per card: a full
        // refresh is ~55 requests rather than ~3,500 spread over ~9 minutes.
        let updated = 0;
        let sets: Array<{ code: string }> = [];
        try {
            sets = await lorcastAPI.fetchAllSets();
        } catch (error) {
            console.warn('[PriceService] Could not list sets for price refresh (offline?)', error);
        }

        for (const set of sets) {
            let listing: LorcastCard[];
            try {
                listing = await lorcastAPI.fetchAllCardsForSet(set.code);
            } catch (error) {
                console.warn(`[PriceService] Price refresh skipped set ${set.code}`, error);
                continue;
            }

            const changes: Array<{ cardId: string; price: LorcanaPrice; imageUrl: string | null }> = [];
            for (const lorcastCard of listing) {
                const cardId = buildLorcanaUniqueId(lorcastCard?.set?.code ?? set.code, lorcastCard?.collector_number);
                if (!cardId || !stale.has(cardId)) {
                    continue;
                }
                stale.delete(cardId);
                changes.push({
                    cardId,
                    price: withFallback(cardId, {
                        ...toStoredLorcanaPrices(lorcastCard.rarity, lorcastCard.prices?.usd, lorcastCard.prices?.usd_foil),
                        tcgplayer_id: lorcastCard.tcgplayer_id !== null && lorcastCard.tcgplayer_id !== undefined
                            ? String(lorcastCard.tcgplayer_id)
                            : null,
                    }, fallback),
                    imageUrl: getPreferredLorcastImageUrl(lorcastCard),
                });
            }
            if (changes.length === 0) {
                continue;
            }

            // One transaction per set, serialized with interactive scan lookups.
            await this.runExclusive(async () => {
                await db.executeSql('BEGIN TRANSACTION');
                try {
                    for (const { cardId, price, imageUrl } of changes) {
                        const firstScan = await this.isFirstScan(cardId);
                        await this.persistCurrentPrice(cardId, price, imageUrl);
                        await this.savePriceHistory(cardId, price, firstScan);
                    }
                    await db.executeSql('COMMIT');
                } catch (error) {
                    try {
                        await db.executeSql('ROLLBACK');
                    } catch {
                        // ignore rollback failure; the original error matters more
                    }
                    throw error;
                }
            });
            updated += changes.length;
        }

        await this.cleanupPriceHistory(15);
        if (updated > 0) {
            this.notifyPricesRefreshed();
        }
        // Stale cards no listing returned (set failed to download, or card not on Lorcast).
        return { updated, skipped: stale.size };
    }

    /**
     * Gives cards that have no stored price their fallback (TCGplayer) price,
     * without waiting for their next Lorcast refresh. Returns how many changed.
     */
    async fillUnpricedFromFallback(fallback: FallbackPrices): Promise<number> {
        if (fallback.size === 0) {
            return 0;
        }
        const db = await getLorcanaDatabase();
        const ids = [...fallback.keys()];
        const [rows] = await db.executeSql(
            `SELECT Unique_ID, price_usd, price_usd_foil FROM lorcana_cards
             WHERE Unique_ID IN (${ids.map(() => '?').join(',')})`,
            ids
        );
        const toFill: string[] = [];
        for (let i = 0; i < rows.rows.length; i++) {
            const row = rows.rows.item(i);
            if (!hasPrice({ usd: row.price_usd, usd_foil: row.price_usd_foil })) {
                toFill.push(row.Unique_ID);
            }
        }
        if (toFill.length === 0) {
            return 0;
        }
        await this.runExclusive(async () => {
            await db.executeSql('BEGIN TRANSACTION');
            try {
                for (const cardId of toFill) {
                    const price = fallback.get(cardId)!;
                    const firstScan = await this.isFirstScan(cardId);
                    await this.persistCurrentPrice(cardId, price, null);
                    await this.savePriceHistory(cardId, price, firstScan);
                }
                await db.executeSql('COMMIT');
            } catch (error) {
                try {
                    await db.executeSql('ROLLBACK');
                } catch {
                    // ignore rollback failure; the original error matters more
                }
                throw error;
            }
        });
        this.notifyPricesRefreshed();
        return toFill.length;
    }
}

export const priceService = new PriceService();
