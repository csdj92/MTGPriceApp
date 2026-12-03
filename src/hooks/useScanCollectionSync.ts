import { useCallback, useEffect, useRef } from 'react';
import type { LorcanaScannedCard } from '../types/card';
import { applyCopyChange, planCollectionSync, SyncedCopies } from '../services/scanCollectionSync';

/**
 * Keeps the collection in step with the scan list for cards the scanner added:
 * removing one from the list, +/-, or the foil toggle changes the collection
 * too. Call track() right after the scanner adds a copy, and forget() before
 * clearing the list (clearing only hides the list; it is not an undo).
 */
export const useScanCollectionSync = (
    scanned: LorcanaScannedCard[],
    onRemoved?: (copies: number) => void,
) => {
    const synced = useRef(new Map<string, SyncedCopies>());
    const queue = useRef<Promise<void>>(Promise.resolve());
    const onRemovedRef = useRef(onRemoved);
    onRemovedRef.current = onRemoved;

    const track = useCallback((cardId: string, collectionId: string, isFoil: boolean) => {
        const prev = synced.current.get(cardId) ?? { collectionId, normal: 0, foil: 0 };
        synced.current.set(cardId, {
            ...prev,
            normal: prev.normal + (isFoil ? 0 : 1),
            foil: prev.foil + (isFoil ? 1 : 0),
        });
    }, []);

    const forget = useCallback(() => {
        synced.current.clear();
    }, []);

    useEffect(() => {
        const list = new Map(scanned.map(c => [c.id, { normal: c.normalCount, foil: c.foilCount }]));
        const changes = planCollectionSync(synced.current, list);
        if (changes.length === 0) {
            return;
        }
        for (const change of changes) {
            const now = list.get(change.cardId);
            if (!now || now.normal + now.foil === 0) {
                synced.current.delete(change.cardId);
            } else {
                synced.current.set(change.cardId, { collectionId: change.collectionId, ...now });
            }
        }
        const removed = changes.reduce((sum, c) => sum + Math.max(0, -c.normal) + Math.max(0, -c.foil), 0)
            - changes.reduce((sum, c) => sum + Math.max(0, c.normal) + Math.max(0, c.foil), 0);
        queue.current = queue.current
            .then(async () => {
                for (const change of changes) {
                    await applyCopyChange(change);
                }
                if (removed > 0) {
                    onRemovedRef.current?.(removed);
                }
            })
            .catch(error => console.error('[ScanCollectionSync] Could not update the collection:', error));
    }, [scanned]);

    return { track, forget };
};
