import { useEffect, useState } from 'react';
import { priceService } from '../services/PriceService';
import type { LorcanaPrice } from '../services/PriceService';
import type { LorcanaCardWithPrice } from '../types/lorcana';

interface UseLorcanaPricesProps {
    cards: LorcanaCardWithPrice[];
    onCardsUpdate?: (updatedCards: LorcanaCardWithPrice[]) => void;
}

const samePrices = (a: LorcanaCardWithPrice['prices'], b: LorcanaPrice): boolean =>
    (a?.usd ?? null) === b.usd &&
    (a?.usd_foil ?? null) === b.usd_foil &&
    String(a?.tcgplayer_id ?? '') === String(b.tcgplayer_id ?? '');

/**
 * Fills in the grid's prices from the database, whatever their age. It never
 * calls Lorcast: the daily per-set refresh (PriceService.updateAllPrices)
 * downloads prices for every card at once, and this re-reads them when it
 * finishes. It used to request each stale card separately, which on a set of
 * 240 cards meant 240 requests every time the grid opened on a new day.
 */
export const useLorcanaPrices = ({ cards, onCardsUpdate }: UseLorcanaPricesProps): void => {
    const [refreshCount, setRefreshCount] = useState(0);

    useEffect(() => priceService.onPricesRefreshed(() => setRefreshCount(n => n + 1)), []);

    useEffect(() => {
        if (!onCardsUpdate || cards.length === 0) {
            return;
        }
        let cancelled = false;

        priceService.getRecentPricesForCards(cards, null)
            .then(stored => {
                if (cancelled) {
                    return;
                }
                let changed = false;
                const next = cards.map(card => {
                    const price = stored[card.Unique_ID || card.Name];
                    if (!price || samePrices(card.prices, price)) {
                        return card;
                    }
                    changed = true;
                    return { ...card, prices: price };
                });
                // Only report real changes, so the parent's re-render does not loop.
                if (changed) {
                    onCardsUpdate(next);
                }
            })
            .catch(error => {
                console.warn('[useLorcanaPrices] Could not read stored prices', error);
            });

        return () => {
            cancelled = true;
        };
    }, [cards, onCardsUpdate, refreshCount]);
};

export default useLorcanaPrices;
