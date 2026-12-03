import { getLorcanaDatabase } from './DatabaseAccess';
import { closestNames } from '../utils/fuzzyName';
import { getEffectivePrices } from '../utils/effectivePrice';

/**
 * Search for the Search tab and the deck builder: one query over the local
 * catalog with stored prices and owned counts, so results show at once and no
 * per-card price requests are made.
 *
 * - Each word must appear in the card's name, franchise, classifications or
 *   type ("elsa ice", "merlins shop", "princess"). Apostrophes and dots are ignored.
 * - A bare number matches the card number or a number in the name ("221", "99").
 * - "14-221", "14/221" or "TFC-40" match that set and card number.
 * - Results are ranked: exact name, name starts with the query, every word starts
 *   a word in the name, then the rest.
 */
export type BrowseSort = 'relevance' | 'price' | 'number';
export type BrowseFilters = {
    inks: string[];
    setId: string | null;
    ownedOnly: boolean;
    sort: BrowseSort;
};
export const EMPTY_FILTERS: BrowseFilters = { inks: [], setId: null, ownedOnly: false, sort: 'relevance' };
export const MIN_QUERY_LENGTH = 2;
export const MAX_RESULTS = 200;

export type BrowseCard = {
    Unique_ID: string;
    Name: string;
    Set_ID: string | null;
    Set_Name: string | null;
    Set_Num: number | null;
    Card_Num: number | null;
    Rarity: string | null;
    Color: string | null;
    Image: string | null;
    Type: string | null;
    Cost: number | null;
    price_usd: string | null;
    price_usd_foil: string | null;
    owned: number;
};
export type BrowseResult = { cards: BrowseCard[]; total: number };

type NumberToken = { set: string | null; num: number; text: string };
type ParsedQuery = { words: string[]; numbers: NumberToken[] };

/** Lowercase, without the punctuation people leave out when typing names. */
export const normalizeText = (s: string): string =>
    s.toLowerCase().replace(/[’'.,!?%_]/g, '');

const SQL_NORMALIZED = (column: string) =>
    `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LOWER(${column}), '''', ''), '’', ''), '.', ''), ',', ''), '!', '')`;
const HAYSTACK = `(${SQL_NORMALIZED('c.Name')} || ' ' || LOWER(COALESCE(c.Franchise, '')) || ' ' || LOWER(COALESCE(c.Classifications, '')) || ' ' || LOWER(COALESCE(c.Type, '')))`;

export const parseQuery = (query: string): ParsedQuery => {
    const words: string[] = [];
    const numbers: NumberToken[] = [];
    for (const token of query.trim().split(/\s+/).filter(Boolean)) {
        const bare = token.match(/^#?(\d{1,4})$/);
        const withSet = token.match(/^([a-z0-9]{1,4})[-/](\d{1,4})$/i);
        if (bare) {
            numbers.push({ set: null, num: Number(bare[1]), text: bare[1] });
        } else if (withSet) {
            numbers.push({ set: withSet[1].toLowerCase(), num: Number(withSet[2]), text: token });
        } else {
            const word = normalizeText(token).replace(/^-+|-+$/g, '');
            if (word) {
                words.push(word);
            }
        }
    }
    return { words, numbers };
};

export const hasActiveFilters = (f: BrowseFilters): boolean => f.inks.length > 0 || f.setId !== null || f.ownedOnly;

/** Whether there is enough to search on: a query of 2+ characters, or any filter. */
export const canSearch = (query: string, filters: BrowseFilters): boolean =>
    normalizeText(query.trim()).length >= MIN_QUERY_LENGTH || parseQuery(query).numbers.length > 0 || hasActiveFilters(filters);

const relevance = (card: BrowseCard, words: string[]): number => {
    if (words.length === 0) {
        return 0;
    }
    const name = normalizeText(card.Name);
    const base = name.split(' - ')[0];
    const q = words.join(' ');
    if (base === q || name === q) {
        return 0;
    }
    if (name.startsWith(q)) {
        return 1;
    }
    const nameWords = name.split(/[\s-]+/);
    if (words.every(w => nameWords.some(nw => nw.startsWith(w)))) {
        return 2;
    }
    if (words.every(w => name.includes(w))) {
        return 3;
    }
    return 4; // matched on franchise, classifications or type
};

const setOrder = (card: BrowseCard) => card.Set_Num ?? 999; // promos after the main sets
const priceOf = (card: BrowseCard) => getEffectivePrices(card).normal;

const compare = (sort: BrowseSort, words: string[]) => {
    const byNumber = (a: BrowseCard, b: BrowseCard) =>
        setOrder(a) - setOrder(b) || (a.Card_Num ?? 0) - (b.Card_Num ?? 0);
    if (sort === 'price') {
        return (a: BrowseCard, b: BrowseCard) => priceOf(b) - priceOf(a) || byNumber(a, b);
    }
    if (sort === 'number') {
        return byNumber;
    }
    return (a: BrowseCard, b: BrowseCard) =>
        relevance(a, words) - relevance(b, words) || a.Name.localeCompare(b.Name) || byNumber(a, b);
};

export const searchCatalog = async (query: string, filters: BrowseFilters = EMPTY_FILTERS): Promise<BrowseResult> => {
    if (!canSearch(query, filters)) {
        return { cards: [], total: 0 };
    }
    const { words, numbers } = parseQuery(query);
    const where: string[] = ['c.Name IS NOT NULL', 'c.Unique_ID IS NOT NULL'];
    const params: unknown[] = [];

    for (const word of words) {
        where.push(`${HAYSTACK} LIKE ?`);
        params.push(`%${word}%`);
    }
    for (const n of numbers) {
        if (n.set) {
            where.push('(c.Card_Num = ? AND (CAST(c.Set_Num AS TEXT) = ? OR LOWER(c.Set_ID) = ?))');
            params.push(n.num, n.set, n.set);
        } else {
            where.push(`(c.Card_Num = ? OR ${SQL_NORMALIZED('c.Name')} LIKE ?)`);
            params.push(n.num, `%${n.text}%`);
        }
    }
    if (filters.inks.length > 0) {
        where.push(`(${filters.inks.map(() => 'c.Color LIKE ?').join(' OR ')})`);
        params.push(...filters.inks.map(ink => `%${ink}%`));
    }
    if (filters.setId) {
        where.push('c.Set_ID = ?');
        params.push(filters.setId);
    }
    if (filters.ownedOnly) {
        where.push('COALESCE(o.owned, 0) > 0');
    }

    const db = await getLorcanaDatabase();
    const [results] = await db.executeSql(
        `SELECT c.Unique_ID, c.Name, c.Set_ID, c.Set_Name, c.Set_Num, c.Card_Num, c.Rarity, c.Color, c.Image,
                c.Type, c.Cost, c.price_usd, c.price_usd_foil, COALESCE(o.owned, 0) AS owned
         FROM lorcana_cards c
         LEFT JOIN (
             SELECT card_id,
                    SUM(MAX(COALESCE(quantity, 0), COALESCE(quantity_normal, 0) + COALESCE(quantity_foil, 0))) AS owned
             FROM lorcana_collection_cards GROUP BY card_id
         ) o ON o.card_id = c.Unique_ID
         WHERE ${where.join(' AND ')}`,
        params,
    );
    const all = results.rows.raw() as BrowseCard[];
    all.sort(compare(filters.sort, words));
    return { cards: all.slice(0, MAX_RESULTS), total: all.length };
};

/** For a query with no results: card names one or two typos away ("cinderela" → "Cinderella"). */
export const suggestNames = (query: string, baseNames: readonly string[]): string[] => {
    const q = query.trim();
    if (q.length < 4 || /\d/.test(q)) {
        return [];
    }
    return [...new Set(closestNames(q, baseNames))].slice(0, 3);
};

/** Sets for the set filter, newest first, promos last. */
export const listSets = async (): Promise<{ setId: string; name: string; setNum: number | null }[]> => {
    const db = await getLorcanaDatabase();
    const [results] = await db.executeSql(
        `SELECT Set_ID AS setId, MAX(Set_Name) AS name, MAX(Set_Num) AS setNum FROM lorcana_cards
         WHERE Set_ID IS NOT NULL GROUP BY Set_ID ORDER BY setNum IS NULL, setNum DESC, Set_ID`,
    );
    return results.rows.raw();
};

/** The collection holding the most copies of a card, with its counts (for the detail sheet's +/-). */
export const getOwnedCopies = async (
    cardId: string,
): Promise<{ collectionId: string; normal: number; foil: number } | null> => {
    const db = await getLorcanaDatabase();
    const [results] = await db.executeSql(
        `SELECT collection_id, COALESCE(quantity_normal, 0) AS normal, COALESCE(quantity_foil, 0) AS foil
         FROM lorcana_collection_cards WHERE card_id = ?
         ORDER BY COALESCE(quantity_normal, 0) + COALESCE(quantity_foil, 0) DESC LIMIT 1`,
        [cardId],
    );
    if (results.rows.length === 0) {
        return null;
    }
    const row = results.rows.item(0);
    return { collectionId: row.collection_id, normal: Number(row.normal), foil: Number(row.foil) };
};
