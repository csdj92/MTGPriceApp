/**
 * Single rule for "what is this copy worth", shared by every total in the app.
 *
 * Price data reaches components in several shapes (card.prices from
 * PriceService, card.price_usd/price_usd_foil columns, legacy usdFoil). A
 * foil-only printing (Enchanted, Iconic, most Epics) has no non-foil price, and
 * a non-foil-only card may have no foil price, so each side falls back to the
 * other rather than counting as $0.
 */
export type PriceSource = {
  prices?: { usd?: unknown; usd_foil?: unknown; usdFoil?: unknown } | null;
  price_usd?: unknown;
  price_usd_foil?: unknown;
};

const toAmount = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const firstAmount = (...values: unknown[]): number | null => {
  for (const v of values) {
    const n = toAmount(v);
    if (n !== null) {
      return n;
    }
  }
  return null;
};

export const getEffectivePrices = (card: PriceSource | null | undefined): { normal: number; foil: number } => {
  const usd = firstAmount(card?.prices?.usd, card?.price_usd);
  const usdFoil = firstAmount(card?.prices?.usd_foil, card?.prices?.usdFoil, card?.price_usd_foil);
  return {
    normal: usd ?? usdFoil ?? 0,
    foil: usdFoil ?? usd ?? 0,
  };
};

export const getCopiesValue = (
  card: PriceSource | null | undefined,
  normalCount: number,
  foilCount: number
): number => {
  const { normal, foil } = getEffectivePrices(card);
  return normal * (normalCount || 0) + foil * (foilCount || 0);
};

/**
 * How a Lorcast price pair is stored. `usd` is the price the app shows for a
 * card: Enchanted cards use the foil price first, and any card without a
 * non-foil price (foil-only printings) uses its foil price. Used by both the
 * bulk set import and per-card price refresh so the two can't disagree.
 */
export const toStoredLorcanaPrices = (
  rarity: string | null | undefined,
  usd: string | number | null | undefined,
  usdFoil: string | number | null | undefined
): { usd: string | null; usd_foil: string | null } => {
  const norm = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));
  const u = norm(usd);
  const f = norm(usdFoil);
  const isEnchanted = (rarity || '').trim().toLowerCase() === 'enchanted';
  return {
    usd: isEnchanted ? (f ?? u) : (u ?? f),
    usd_foil: f,
  };
};

/** SQL equivalent for a non-foil copy, for queries over lorcana_cards (alias lc). */
export const SQL_EFFECTIVE_NORMAL_PRICE =
  "CAST(COALESCE(NULLIF(lc.price_usd, ''), NULLIF(lc.price_usd_foil, ''), '0') AS REAL)";
