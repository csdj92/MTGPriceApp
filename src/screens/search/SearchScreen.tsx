import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { LorcanaCard, LorcanaCardWithPrice } from '../../types/lorcana';
import CardSearch from '../../components/CardSearch';
import LorcanaCardModal from '../../components/lorcana/LorcanaCardModal';
import BuyListFAB from '../../components/lorcana/BuyListFAB';
import { CollectionService } from '../../services/CollectionService';
import { collectionEventEmitter } from '../../services/ExportService';
import { getLorcanaCardWithPrice } from '../../services/LorcanaService';
import { BrowseCard, getOwnedCopies } from '../../services/cardBrowseSearch';
import { removeCopiesFromCollection } from '../../services/scanCollectionSync';
import { useTheme } from '../../context/ThemeContext';

const UNDO_MS = 5000;

type LastAdd = { card: BrowseCard; collectionId: string };

const SearchScreen = () => {
    const { theme } = useTheme();
    const [refreshKey, setRefreshKey] = useState(0);
    const [selected, setSelected] = useState<LorcanaCardWithPrice | null>(null);
    const [selectedCollectionId, setSelectedCollectionId] = useState<string | undefined>();
    const [lastAdd, setLastAdd] = useState<LastAdd | null>(null);
    const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const refresh = useCallback(() => setRefreshKey(k => k + 1), []);
    const collectionChanged = useCallback(() => {
        refresh();
        collectionEventEmitter.emit('collectionsUpdated', { type: 'search', timestamp: new Date().toISOString() });
    }, [refresh]);

    // Owned counts may have changed on another tab.
    const focused = useRef(false);
    useFocusEffect(useCallback(() => {
        if (focused.current) refresh();
        focused.current = true;
    }, [refresh]));

    useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current); }, []);

    /** Loads the full card plus the collection copies the detail sheet's +/- edit. */
    const loadDetails = useCallback(async (cardId: string) => {
        const [card, copies] = await Promise.all([getLorcanaCardWithPrice(cardId), getOwnedCopies(cardId)]);
        if (!card) return;
        setSelected(current => (current && current.Unique_ID !== cardId ? current : {
            ...card,
            collected: Boolean(copies),
            quantity_normal: copies?.normal ?? 0,
            quantity_foil: copies?.foil ?? 0,
        }));
        setSelectedCollectionId(copies?.collectionId);
    }, []);

    const openCard = useCallback((card: BrowseCard) => {
        setSelected({ ...(card as unknown as LorcanaCardWithPrice), collected: card.owned > 0 });
        setSelectedCollectionId(undefined);
        loadDetails(card.Unique_ID).catch(error => console.error('[SearchScreen] Could not load card:', error));
    }, [loadDetails]);

    const showUndo = (add: LastAdd) => {
        if (undoTimer.current) clearTimeout(undoTimer.current);
        setLastAdd(add);
        undoTimer.current = setTimeout(() => setLastAdd(null), UNDO_MS);
    };

    const quickAdd = useCallback(async (card: BrowseCard) => {
        try {
            const collectionId = await CollectionService.addLorcanaCard(card as unknown as LorcanaCard);
            if (!collectionId) return;
            collectionChanged();
            showUndo({ card, collectionId });
        } catch (error) {
            console.error('[SearchScreen] Could not add card:', error);
        }
    }, [collectionChanged]);

    const undo = async () => {
        if (!lastAdd) return;
        const { card, collectionId } = lastAdd;
        setLastAdd(null);
        try {
            await removeCopiesFromCollection(card.Unique_ID, collectionId, 1, 0);
            collectionChanged();
        } catch (error) {
            console.error('[SearchScreen] Could not undo add:', error);
        }
    };

    const addFromDetails = async () => {
        if (!selected) return;
        await quickAdd(selected as unknown as BrowseCard);
        await loadDetails(selected.Unique_ID);
    };

    const quantityChanged = async () => {
        if (selected) await loadDetails(selected.Unique_ID);
        collectionChanged();
    };

    return (
        <View style={[styles.root, { backgroundColor: theme.background }]}>
            <CardSearch
                onCardPress={openCard}
                onQuickAdd={quickAdd}
                refreshKey={refreshKey}
                placeholder="Search by name or number"
            />

            <LorcanaCardModal
                card={selected}
                visible={!!selected}
                onClose={() => setSelected(null)}
                onDelete={() => setSelected(null)}
                onAddToCollection={addFromDetails}
                collectionId={selectedCollectionId}
                onQuantityChange={quantityChanged}
                priceData={selected?.prices}
            />

            {lastAdd ? (
                <View style={[styles.snackbar, { backgroundColor: theme.text }]}>
                    <Text style={[styles.snackText, { color: theme.background }]} numberOfLines={2}>
                        Added {lastAdd.card.Name} to {lastAdd.card.Set_Name ?? 'your collection'}
                    </Text>
                    <TouchableOpacity onPress={undo} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                        <Text style={[styles.undo, { color: theme.primary }]}>UNDO</Text>
                    </TouchableOpacity>
                </View>
            ) : (
                <BuyListFAB />
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    root: { flex: 1 },
    snackbar: {
        position: 'absolute',
        left: 12,
        right: 12,
        bottom: 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 10,
        elevation: 6,
    },
    snackText: { flex: 1, fontSize: 14 },
    undo: { fontSize: 14, fontWeight: '800' },
});

export default SearchScreen;
