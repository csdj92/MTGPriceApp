import React, { useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { LorcanaMoversAndShakers } from '../../components/lorcana/LorcanaMoversAndShakers';
import LorcanaCardModal from '../../components/lorcana/LorcanaCardModal';
import { getLorcanaCardWithPrice } from '../../services/LorcanaService';
import type { LorcanaCard, LorcanaCardWithPrice } from '../../types/lorcana';
import { useTheme } from '../../context/ThemeContext';

/**
 * "Movers" tab — biggest price gainers and losers, with the standard
 * card detail modal on tap.
 */
const MoversScreen: React.FC = () => {
    const { theme } = useTheme();
    const [selectedCard, setSelectedCard] = useState<LorcanaCardWithPrice | null>(null);

    const handleCardPress = useCallback(async (card: LorcanaCard) => {
        setSelectedCard(card as LorcanaCardWithPrice);
        if (!card.Unique_ID) return;
        try {
            const hydrated = await getLorcanaCardWithPrice(card.Unique_ID);
            if (!hydrated) return;
            setSelectedCard(current =>
                current && current.Unique_ID === card.Unique_ID ? hydrated : current
            );
        } catch (error) {
            console.log('[MoversScreen] Failed to hydrate card detail:', error);
        }
    }, []);

    const closeModal = useCallback(() => setSelectedCard(null), []);

    return (
        <View style={[styles.container, { backgroundColor: theme.background }]}>
            <LorcanaMoversAndShakers onCardPress={handleCardPress} />
            <LorcanaCardModal
                card={selectedCard}
                visible={!!selectedCard}
                onClose={closeModal}
                onDelete={closeModal}
                priceData={selectedCard?.prices}
            />
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
});

export default MoversScreen;
