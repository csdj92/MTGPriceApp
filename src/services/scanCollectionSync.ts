import { getLorcanaDatabase } from './DatabaseAccess';
import { addCardToLorcanaCollection } from './LorcanaService';

/**
 * The scan list shows what this scanning session added to the collection. For
 * cards the scanner added, edits in the list (remove, +/-, foil toggle) are
 * applied to the collection as well, so a wrong scan can be taken back from
 * the list. Cards that only came from a typed search were never added and are
 * left alone.
 */
export type CopyCounts = { normal: number; foil: number };
export type SyncedCopies = CopyCounts & { collectionId: string };
export type CopyChange = { cardId: string; collectionId: string; normal: number; foil: number };

/** Differences between what was added for each tracked card and what the list now shows. */
export const planCollectionSync = (
    synced: Map<string, SyncedCopies>,
    list: Map<string, CopyCounts>,
): CopyChange[] => {
    const changes: CopyChange[] = [];
    for (const [cardId, added] of synced) {
        const now = list.get(cardId) ?? { normal: 0, foil: 0 };
        const normal = now.normal - added.normal;
        const foil = now.foil - added.foil;
        if (normal !== 0 || foil !== 0) {
            changes.push({ cardId, collectionId: added.collectionId, normal, foil });
        }
    }
    return changes;
};

/**
 * Removes up to the given number of normal and foil copies from one collection.
 * Deletes the row when nothing is left, and unmarks the card as collected if
 * no collection has it any more.
 */
export const removeCopiesFromCollection = async (
    cardId: string,
    collectionId: string,
    normal: number,
    foil: number,
): Promise<void> => {
    const db = await getLorcanaDatabase();
    const [current] = await db.executeSql(
        'SELECT quantity_normal, quantity_foil FROM lorcana_collection_cards WHERE card_id = ? AND collection_id = ?',
        [cardId, collectionId],
    );
    if (current.rows.length === 0) {
        return;
    }
    const row = current.rows.item(0);
    const leftNormal = Math.max(0, (Number(row.quantity_normal) || 0) - normal);
    const leftFoil = Math.max(0, (Number(row.quantity_foil) || 0) - foil);
    if (leftNormal + leftFoil === 0) {
        await db.executeSql('DELETE FROM lorcana_collection_cards WHERE card_id = ? AND collection_id = ?', [
            cardId,
            collectionId,
        ]);
        const [elsewhere] = await db.executeSql('SELECT 1 FROM lorcana_collection_cards WHERE card_id = ? LIMIT 1', [
            cardId,
        ]);
        if (elsewhere.rows.length === 0) {
            await db.executeSql('UPDATE lorcana_cards SET collected = 0 WHERE Unique_ID = ?', [cardId]);
        }
    } else {
        await db.executeSql(
            `UPDATE lorcana_collection_cards SET quantity_normal = ?, quantity_foil = ?, quantity = ?
             WHERE card_id = ? AND collection_id = ?`,
            [leftNormal, leftFoil, leftNormal + leftFoil, cardId, collectionId],
        );
    }
    await db.executeSql('UPDATE lorcana_collections SET updated_at = ? WHERE id = ?', [
        new Date().toISOString(),
        collectionId,
    ]);
};

export const applyCopyChange = async ({ cardId, collectionId, normal, foil }: CopyChange): Promise<void> => {
    if (normal > 0) {
        await addCardToLorcanaCollection(cardId, collectionId, false, normal);
    }
    if (foil > 0) {
        await addCardToLorcanaCollection(cardId, collectionId, true, foil);
    }
    if (normal < 0 || foil < 0) {
        await removeCopiesFromCollection(cardId, collectionId, Math.max(0, -normal), Math.max(0, -foil));
    }
};
