import { Logger } from '../utils/logger';
import {
  getOrCreateLorcanaSetCollection,
  addCardToLorcanaCollection,
  markCardAsCollected,
} from './LorcanaService';
import type { LorcanaCard } from '../types/lorcana';

/**
 * Service responsible for persisting cards into the user's collection.
 * Each method has a single responsibility: write to the DB and nothing else.
 */
export const CollectionService = {
  /**
   * Add one copy (normal or foil) of a Lorcana card to its set collection and mark it
   * as collected. Returns the collection id, or null if the card has no set info.
   */
  async addLorcanaCard(card: LorcanaCard, isFoil: boolean = false): Promise<string | null> {
    const { Set_ID, Set_Name, Unique_ID } = card;
    if (!Set_ID || !Set_Name) {
      Logger.debug('[CollectionService] Skipping card without set info:', Unique_ID);
      return null;
    }

    Logger.debug('[CollectionService] Adding card to collection:', Unique_ID, isFoil ? '(foil)' : '');
    const setCollectionId = await getOrCreateLorcanaSetCollection(Set_ID, Set_Name);
    if (!setCollectionId) {
      return null;
    }
    await addCardToLorcanaCollection(Unique_ID, setCollectionId, isFoil);
    await markCardAsCollected(Unique_ID);
    Logger.debug('[CollectionService] Card added successfully:', Unique_ID);
    return setCollectionId;
  },
};
