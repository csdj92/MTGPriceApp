import {LEGACY_BUNDLED_COLLECTION_ROWS, LEGACY_BUNDLED_PRICE_HISTORY} from '../../data/legacyBundledRows';

export const LEGACY_CLEANUP_SETTING = 'legacy_bundled_rows_removed_at';

type Db = {
  executeSql: (sql: string, params?: unknown[]) => Promise<[{rows: {length: number; item: (i: number) => any}}]>;
};

/**
 * One-time cleanup for installs of builds whose bundled database (copied off a
 * dev device) contained 92 collected cards. Deletes a collection row only if
 * every field still matches what shipped, including the millisecond added_at;
 * a row the user has since changed (e.g. scanned the card again) is kept. Then
 * clears `collected` on those cards unless another collection row still holds
 * them. Records completion so it never runs twice.
 */
export const removeLegacyBundledRows = async (db: Db): Promise<{skipped: boolean; removedRows: number}> => {
  const [done] = await db.executeSql('SELECT value FROM lorcana_app_settings WHERE key = ?', [LEGACY_CLEANUP_SETTING]);
  if (done.rows.length > 0) {
    return {skipped: true, removedRows: 0};
  }

  let removedRows = 0;
  const affectedCards = new Set<string>();
  await db.executeSql('BEGIN TRANSACTION');
  try {
    for (const [collectionId, cardId, qty, qtyNormal, qtyFoil, addedAt] of LEGACY_BUNDLED_COLLECTION_ROWS) {
      const [match] = await db.executeSql(
        `SELECT id FROM lorcana_collection_cards
         WHERE collection_id = ? AND card_id = ? AND quantity = ? AND quantity_normal = ?
           AND quantity_foil = ? AND added_at = ?`,
        [collectionId, cardId, qty, qtyNormal, qtyFoil, addedAt],
      );
      for (let i = 0; i < match.rows.length; i++) {
        await db.executeSql('DELETE FROM lorcana_collection_cards WHERE id = ?', [match.rows.item(i).id]);
        removedRows++;
        affectedCards.add(cardId);
      }
    }

    for (const cardId of affectedCards) {
      await db.executeSql(
        `UPDATE lorcana_cards SET collected = 0
         WHERE Unique_ID = ? AND NOT EXISTS (SELECT 1 FROM lorcana_collection_cards WHERE card_id = ?)`,
        [cardId, cardId],
      );
    }

    for (const [cardId, recordedAt] of LEGACY_BUNDLED_PRICE_HISTORY) {
      await db.executeSql('DELETE FROM lorcana_price_history WHERE card_id = ? AND recorded_at = ?', [cardId, recordedAt]);
    }

    await db.executeSql('INSERT OR REPLACE INTO lorcana_app_settings (key, value) VALUES (?, ?)', [
      LEGACY_CLEANUP_SETTING,
      new Date().toISOString(),
    ]);
    await db.executeSql('COMMIT');
  } catch (error) {
    try {
      await db.executeSql('ROLLBACK');
    } catch {
      // ignore rollback failure; the original error matters more
    }
    throw error;
  }

  return {skipped: false, removedRows};
};
