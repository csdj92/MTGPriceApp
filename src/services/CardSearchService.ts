import { Logger } from '../utils/logger';
import {
  searchLorcanaCards,
  searchLorcanaCardsByCollector,
  getLorcanaCardWithPrice,
  getLorcanaBaseNames,
  searchLorcanaCardsBySubtype,
} from './LorcanaService';
import { closestNames, editDistance, ocrNormalizeName } from '../utils/fuzzyName';
import type { LorcanaCard } from '../types/lorcana';

export type CardSearchResult =
  | { kind: 'single'; card: LorcanaCard }
  | { kind: 'multiple'; cards: LorcanaCard[] };

const toPositiveInt = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.trunc(parsed);
};

const normalizeBaseName = (name: string): string => {
  return name.trim().toUpperCase();
};

const normalizeSubtype = (subtype?: string | null): string => {
  return subtype?.trim().toUpperCase() ?? '';
};

const getCardBaseName = (cardName?: string | null): string => {
  if (!cardName) return '';
  const [base] = cardName.split(' - ');
  return normalizeBaseName(base);
};

const getCardSubtype = (cardName?: string | null): string => {
  if (!cardName) return '';
  const parts = cardName.split(' - ');
  if (parts.length < 2) return '';
  return parts.slice(1).join(' - ').trim().toUpperCase();
};

const matchesSubtype = (card: LorcanaCard, normalizedSubtype: string): boolean => {
  const cardSubtype = getCardSubtype(card.Name);
  if (!cardSubtype || !normalizedSubtype) return false;
  return (
    cardSubtype === normalizedSubtype ||
    cardSubtype.includes(normalizedSubtype) ||
    normalizedSubtype.includes(cardSubtype)
  );
};

/**
 * Service responsible for searching the local database for a card by name.
 * Handles both exact and fuzzy matches, and fetches price data for single results.
 */
/** True if the read name is, or is one OCR slip from, a real card name. */
const isRealCardName = async (mainName: string): Promise<boolean> => {
  const read = normalizeBaseName(mainName);
  if (read.length < 3) {
    return false;
  }
  const names = await getLorcanaBaseNames();
  return names.some(name => normalizeBaseName(name) === read) || closestNames(mainName, names).length > 0;
};

export const CardSearchService = {
  /**
   * Search for a Lorcana card by name, optional subtype, and optional set filter.
   * Returns a single card with price, multiple candidates for user selection, or null if not found.
   */
  async findLorcanaCard(
    mainName: string,
    subtype?: string | null,
    selectedSet?: string | null,
    cardNumber?: string | null,
    setNumber?: number | null,
  ): Promise<CardSearchResult | null> {
    Logger.debug(
      `[CardSearchService] Searching: "${mainName}" (subtype: ${subtype ?? 'none'}, card: ${cardNumber ?? 'n/a'}, setNum: ${setNumber ?? 'n/a'})`
    );

    const parsedCardNumber = toPositiveInt(cardNumber);
    const parsedSetNumber = toPositiveInt(setNumber);

    if (parsedCardNumber !== null) {
      let collectorResults: LorcanaCard[] = [];

      if (parsedSetNumber !== null) {
        collectorResults = await searchLorcanaCardsByCollector(parsedCardNumber, parsedSetNumber, null);
      }

      if (collectorResults.length === 0 && selectedSet) {
        collectorResults = await searchLorcanaCardsByCollector(parsedCardNumber, null, selectedSet);
      }

      if (collectorResults.length === 0) {
        collectorResults = await searchLorcanaCardsByCollector(parsedCardNumber);
      }

      if (collectorResults.length > 0) {
        const normalizedMainName = normalizeBaseName(mainName);
        const normalizedSubtype = normalizeSubtype(subtype);
        let narrowedByName = collectorResults.filter(card => getCardBaseName(card.Name) === normalizedMainName);
        if (narrowedByName.length === 0) {
          // Name misread: pick the collector-number candidate whose name is closest to what OCR saw.
          const close = new Set(
            closestNames(mainName, collectorResults.map(card => getCardBaseName(card.Name))).map(normalizeBaseName)
          );
          narrowedByName = collectorResults.filter(card => close.has(getCardBaseName(card.Name)));
        }
        // The number's card has a different name from the one read. If the read name is a real
        // card name, the number was misread (227 -> 221): search by name instead, below.
        const nameContradictsNumber =
          narrowedByName.length === 0 && (await isRealCardName(mainName));
        let resolvedResults = narrowedByName.length > 0 ? narrowedByName : collectorResults;

        if (resolvedResults.length > 1 && normalizedSubtype.length >= 3) {
          const narrowedBySubtype = resolvedResults.filter(card => matchesSubtype(card, normalizedSubtype));
          if (narrowedBySubtype.length > 0) {
            resolvedResults = narrowedBySubtype;
          }
        }

        if (nameContradictsNumber) {
          Logger.debug(`[CardSearchService] "${mainName}" is not card #${parsedCardNumber}; searching by name`);
        } else if (resolvedResults.length === 1) {
          const cardWithPrice = await getLorcanaCardWithPrice(resolvedResults[0].Unique_ID);
          if (cardWithPrice) {
            return { kind: 'single', card: cardWithPrice };
          }
          return { kind: 'single', card: resolvedResults[0] };
        }

        if (!nameContradictsNumber) {
          Logger.debug(
            `[CardSearchService] Multiple collector matches (${resolvedResults.length}) for card #${parsedCardNumber}`
          );
          return { kind: 'multiple', cards: resolvedResults };
        }
      }
    }

    let results = await searchLorcanaCards(mainName, subtype, selectedSet ?? undefined);
    const readSubtype = normalizeSubtype(subtype);
    const subtypeContradicts =
      readSubtype.length >= 3 && results.length > 0 && !results.some(card => matchesSubtype(card, readSubtype));
    if (results.length === 0 || subtypeContradicts) {
      // No match, or only substring matches whose subtitle disagrees with the one OCR read
      // ("NAMA" -> "Namaari"): OCR likely misread a letter. Try the closest real name(s).
      const candidates = closestNames(mainName, await getLorcanaBaseNames());
      if (candidates.length > 0) {
        Logger.debug(`[CardSearchService] Fuzzy name match "${mainName}" -> ${candidates.join(', ')}`);
        const perName = await Promise.all(
          candidates.map(name => searchLorcanaCards(name, subtype, selectedSet ?? undefined))
        );
        const fuzzyResults = perName.flat();
        if (results.length === 0 || fuzzyResults.some(card => matchesSubtype(card, readSubtype))) {
          results = fuzzyResults;
        }
      }
      // Short names ("RAY" read as "RRY") get no fuzzy tolerance, but a long subtitle read
      // exactly is nearly unique: accept a card with that subtitle and a name one letter off.
      const stillUnresolved = results.length === 0 || !results.some(card => matchesSubtype(card, readSubtype));
      if (stillUnresolved && readSubtype.length >= 6) {
        const readName = ocrNormalizeName(mainName);
        const bySubtype = (await searchLorcanaCardsBySubtype(subtype as string)).filter(
          (card: LorcanaCard) => editDistance(readName, ocrNormalizeName(getCardBaseName(card.Name)), 1) <= 1
        );
        if (bySubtype.length > 0) {
          results = bySubtype;
        }
      }
    }
    const narrowedBySetNumber =
      parsedSetNumber !== null
        ? results.filter(card => toPositiveInt(card.Set_Num) === parsedSetNumber)
        : results;
    let resolvedNameResults =
      narrowedBySetNumber.length > 0 ? narrowedBySetNumber : results;
    if (parsedCardNumber !== null && resolvedNameResults.length > 1) {
      // A number was read but matched no card of this name: prefer the one a digit away (227 read as 221).
      const read = String(parsedCardNumber);
      const nearNumber = resolvedNameResults.filter(card => {
        const num = toPositiveInt(card.Card_Num);
        return num !== null && String(num).length === read.length && editDistance(String(num), read, 1) <= 1;
      });
      if (nearNumber.length > 0) {
        resolvedNameResults = nearNumber;
      }
    }
    if (!resolvedNameResults || resolvedNameResults.length === 0) {
      Logger.debug(`[CardSearchService] No results for: "${mainName}"`);
      return null;
    }

    if (resolvedNameResults.length > 1) {
      Logger.debug(`[CardSearchService] Multiple results (${resolvedNameResults.length}) for: "${mainName}"`);
      return { kind: 'multiple', cards: resolvedNameResults };
    }

    const cardWithPrice = await getLorcanaCardWithPrice(resolvedNameResults[0].Unique_ID);
    if (!cardWithPrice) {
      Logger.debug(`[CardSearchService] No price data for: "${mainName}"`);
      return null;
    }

    return { kind: 'single', card: cardWithPrice };
  },
};
