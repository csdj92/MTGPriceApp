/**
 * Turns the live scanner's stream of per-frame identifications (about two a
 * second, some of them misreads) into actions on the collection:
 *
 * - a card is accepted only when two reads within AGREE_WINDOW_MS name it;
 * - an accepted card is not accepted again while it stays in view, so holding
 *   the camera on it or reading its number differently adds it once. "In view"
 *   comes from the scanner's ~8/s frame signal (frame()), not from reads: the
 *   native side skips repeated text for 2 s, so reads pause while a card is held
 *   still. After GONE_MS with no card seen it can be added again (a second copy);
 * - the "which card?" picker opens only when the same short list is read twice.
 */
type CardLike = { Unique_ID: string };
export type Identification<C extends CardLike> =
    | { kind: 'single'; card: C }
    | { kind: 'multiple'; cards: C[] }
    | null;
export type ScanAction<C extends CardLike> =
    | { action: 'wait' }
    | { action: 'accept'; card: C }
    | { action: 'pick'; cards: C[] };

export const AGREE_WINDOW_MS = 4000;
export const GONE_MS = 1500;
export const MAX_PICKER_CARDS = 12;

export class ScanConfirmer<C extends CardLike = CardLike> {
    private lastKey: string | null = null;
    private lastAt = 0;
    private inView: { ids: Set<string>; seenAt: number } | null = null;

    reset(): void {
        this.lastKey = null;
        this.inView = null;
    }

    /** The scanner's frame signal: whether it currently sees a card at all. */
    frame(cardVisible: boolean, now: number = Date.now()): void {
        this.forgetIfGone(now);
        if (cardVisible && this.inView) {
            this.inView.seenAt = now;
        }
    }

    private forgetIfGone(now: number): void {
        if (this.inView && now - this.inView.seenAt > GONE_MS) {
            this.inView = null;
        }
    }

    observe(found: Identification<C>, now: number = Date.now()): ScanAction<C> {
        this.forgetIfGone(now);
        if (!found) {
            return { action: 'wait' };
        }

        const ids = found.kind === 'single' ? [found.card.Unique_ID] : found.cards.map(c => c.Unique_ID);
        if (this.inView && ids.some(id => this.inView!.ids.has(id))) {
            // Still looking at the card already handled.
            this.inView.seenAt = now;
            return { action: 'wait' };
        }
        if (found.kind === 'multiple' && found.cards.length > MAX_PICKER_CARDS) {
            return { action: 'wait' };
        }

        const key = `${found.kind}:${[...ids].sort().join(',')}`;
        const agrees = key === this.lastKey && now - this.lastAt <= AGREE_WINDOW_MS;
        this.lastKey = key;
        this.lastAt = now;
        if (!agrees) {
            return { action: 'wait' };
        }

        this.lastKey = null;
        this.inView = { ids: new Set(ids), seenAt: now };
        return found.kind === 'single'
            ? { action: 'accept', card: found.card }
            : { action: 'pick', cards: found.cards };
    }
}
