#!/usr/bin/env node
/**
 * Builds price-data/tcgplayer-fallback.json: TCGplayer prices (from TCGCSV's
 * daily copy) for cards Lorcast lists without a price, e.g. D23 Collection #7-16.
 * Run once a day by .github/workflows/price-fallback.yml; the app downloads the
 * file with its daily price refresh. The app never calls TCGCSV itself, as
 * TCGCSV's usage guidelines ask (https://tcgcsv.com/docs#usage-guidelines).
 *
 * A card is matched only when its name and collector number both agree with
 * exactly one TCGplayer product, and the match is checked against the cards
 * Lorcast does link to TCGplayer: the run fails if that check drops below 97%.
 *
 * Usage: node scripts/price-sync/tcgcsvFallback.js [output.json]
 */
const fs = require('fs');
const path = require('path');

const USER_AGENT = 'LorcanaCollector-PriceSync/1.0 (+https://github.com/csdj92/MTGPriceApp)';
const LORCAST = 'https://api.lorcast.com/v0';
const TCGCSV = 'https://tcgcsv.com';
const LORCANA_CATEGORY = 71;
const DELAY_MS = 150;
const MIN_AGREEMENT = 0.97;

const sleep = ms => new Promise(r => setTimeout(r, ms));

const getJson = async url => {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    if (res.ok) {
      await sleep(DELAY_MS);
      return res.json();
    }
    if (attempt >= 3) throw new Error(`${res.status} ${res.statusText} for ${url}`);
    await sleep(2000 * attempt);
  }
};

/** Lowercase letters and digits only, without accents, quotes or "(Foil)"-style suffixes. */
const normalizeName = s =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\([^)]*\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const lorcastName = card => (card.version ? `${card.name} - ${card.version}` : card.name);

/** "14/37" -> "14", "007" -> "7". */
const normalizeNumber = n => {
  const m = String(n ?? '').trim().match(/^0*(\d+)/);
  return m ? m[1] : null;
};

const toAmount = v => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Normal and foil prices of one product: market price, else mid. */
const pricesFor = rows => {
  const pick = names => {
    for (const name of names) {
      const r = rows.find(x => x.subTypeName === name);
      const amount = r && (toAmount(r.marketPrice) ?? toAmount(r.midPrice));
      if (amount) return amount;
    }
    return null;
  };
  return { usd: pick(['Normal']), usd_foil: pick(['Holofoil', 'Cold Foil', 'Foil']) };
};

/**
 * Index of TCGplayer products by group: { abbreviation -> [product] }, each with
 * normalized name/number and prices. Sealed products (no Number) are skipped.
 */
const indexProducts = groups => {
  const byGroup = new Map();
  for (const g of groups) {
    const priceRows = new Map();
    for (const p of g.prices) {
      if (!priceRows.has(p.productId)) priceRows.set(p.productId, []);
      priceRows.get(p.productId).push(p);
    }
    const products = [];
    for (const p of g.products) {
      const ext = Object.fromEntries((p.extendedData || []).map(e => [e.name, e.value]));
      const number = normalizeNumber(ext.Number);
      if (!number) continue;
      products.push({
        productId: p.productId,
        name: p.name,
        key: normalizeName(p.name),
        number,
        prices: pricesFor(priceRows.get(p.productId) || []),
      });
    }
    byGroup.set(String(g.abbreviation || '').toUpperCase(), { name: g.name, products });
  }
  return byGroup;
};

// Lorcast sets whose cards TCGplayer files under the shared promo group.
const PROMO_GROUP = 'DLPC';

/** The TCGplayer product for a Lorcast card, or null when there is no single sure match. */
const matchCard = (card, byGroup) => {
  const setCode = String(card.set?.code || '').toUpperCase();
  const number = normalizeNumber(card.collector_number);
  const key = normalizeName(lorcastName(card));
  if (!number || !key) return null;
  const groups = byGroup.has(setCode) ? [byGroup.get(setCode)] : [byGroup.get(PROMO_GROUP)].filter(Boolean);
  const hits = [];
  for (const g of groups) {
    for (const p of g.products) {
      if (p.number === number && p.key === key) hits.push(p);
    }
  }
  return hits.length === 1 ? hits[0] : null;
};

/**
 * Matches every Lorcast card. Returns the fallback entries (cards Lorcast has no
 * price for) and agreement stats against cards Lorcast already links.
 */
const buildFallback = (lorcastCards, byGroup) => {
  const entries = [];
  let checked = 0;
  let agreed = 0;
  const disagreements = [];
  for (const card of lorcastCards) {
    const match = matchCard(card, byGroup);
    const hasLorcastPrice = toAmount(card.prices?.usd) !== null || toAmount(card.prices?.usd_foil) !== null;
    if (card.tcgplayer_id && match) {
      checked++;
      if (Number(card.tcgplayer_id) === match.productId) agreed++;
      else disagreements.push(`${card.set?.code}-${card.collector_number} ${lorcastName(card)}: Lorcast ${card.tcgplayer_id}, matched ${match.productId}`);
    }
    if (hasLorcastPrice || !match || (!match.prices.usd && !match.prices.usd_foil)) continue;
    entries.push({
      set: card.set?.code,
      number: String(card.collector_number),
      name: lorcastName(card),
      rarity: card.rarity ?? null,
      usd: match.prices.usd !== null ? match.prices.usd.toFixed(2) : null,
      usd_foil: match.prices.usd_foil !== null ? match.prices.usd_foil.toFixed(2) : null,
      tcgplayer_id: match.productId,
    });
  }
  return { entries, checked, agreed, disagreements };
};

const main = async () => {
  const out = process.argv[2] || path.join('price-data', 'tcgplayer-fallback.json');
  const tcgcsvUpdated = (await (await fetch(`${TCGCSV}/last-updated.txt`, { headers: { 'User-Agent': USER_AGENT } })).text()).trim();

  const sets = (await getJson(`${LORCAST}/sets`)).results;
  const lorcastCards = [];
  for (const set of sets) {
    const cards = await getJson(`${LORCAST}/sets/${encodeURIComponent(set.code)}/cards`);
    lorcastCards.push(...(Array.isArray(cards) ? cards : cards.results || []));
  }

  const groups = [];
  for (const g of (await getJson(`${TCGCSV}/tcgplayer/${LORCANA_CATEGORY}/groups`)).results) {
    const products = (await getJson(`${TCGCSV}/tcgplayer/${LORCANA_CATEGORY}/${g.groupId}/products`)).results;
    const prices = (await getJson(`${TCGCSV}/tcgplayer/${LORCANA_CATEGORY}/${g.groupId}/prices`)).results;
    groups.push({ ...g, products, prices });
  }

  const { entries, checked, agreed, disagreements } = buildFallback(lorcastCards, indexProducts(groups));
  const agreement = checked ? agreed / checked : 0;
  console.log(`Lorcast cards: ${lorcastCards.length}; TCGplayer groups: ${groups.length}`);
  console.log(`Match check against Lorcast's TCGplayer links: ${agreed}/${checked} (${(agreement * 100).toFixed(1)}%)`);
  disagreements.slice(0, 20).forEach(d => console.log(`  differs: ${d}`));
  console.log(`Fallback prices for cards Lorcast has no price for: ${entries.length}`);
  if (agreement < MIN_AGREEMENT) {
    throw new Error(`Match check ${(agreement * 100).toFixed(1)}% is below ${MIN_AGREEMENT * 100}%; not publishing`);
  }

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(
    out,
    JSON.stringify({ version: 1, source: 'TCGplayer via tcgcsv.com', tcgcsvUpdated, generatedAt: new Date().toISOString(), cards: entries }, null, 1) + '\n',
  );
  console.log(`Wrote ${out}`);
};

module.exports = { normalizeName, normalizeNumber, pricesFor, indexProducts, matchCard, buildFallback };

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
