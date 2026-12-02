import React, { useCallback, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    FlatList,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import FastImage from '@d11/react-native-fast-image';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../../context/ThemeContext';
import type { Theme } from '../../context/ThemeContext';
import {
    getLorcanaCardWithPrice,
    getLorcanaCollectionValueHistory,
    getTopExpensiveOwnedCards,
} from '../../services/LorcanaService';
import type { CollectionValuePoint } from '../../services/LorcanaService';
import PortfolioValueChart from '../../components/lorcana/PortfolioValueChart';
import { priceService } from '../../services/PriceService';
import type { PriceLookupCard } from '../../services/PriceService';
import LorcanaCardModal from '../../components/lorcana/LorcanaCardModal';
import type { LorcanaCardWithPrice, PartialLorcanaCardWithPrice } from '../../types/lorcana';
import { getImageSource } from '../../utils/imageUtils';

const INK_COLOR_MAP: Record<string, string> = {
    amber: '#FFA500',
    amethyst: '#9966CC',
    emerald: '#50C878',
    ruby: '#E0115F',
    sapphire: '#0F52BA',
    steel: '#71797E',
};

const inkColor = (color: string | undefined): string =>
    INK_COLOR_MAP[(color ?? '').toLowerCase().split(/[/,|& ]+/)[0]?.trim()] ?? '#999';

const RANK_COLORS = ['#FFD700', '#C0C0C0', '#CD7F32'];

const getPrice = (card: PartialLorcanaCardWithPrice): number => {
    const usd = card.prices?.usd ?? card.price_usd;
    const usdFoil = card.prices?.usd_foil ?? card.price_usd_foil;
    return parseFloat((usd ?? usdFoil ?? '0') as string) || 0;
};

const toPriceLookup = (card: PartialLorcanaCardWithPrice): PriceLookupCard => ({
    Name: card.Name ?? card.name ?? '',
    Unique_ID: card.Unique_ID,
    Set_Num: card.Set_Num,
    Card_Num: card.Card_Num,
    Rarity: card.Rarity,
});

const TopCardsScreen: React.FC = () => {
    const { theme } = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const [cards, setCards] = useState<PartialLorcanaCardWithPrice[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshingPrices, setRefreshingPrices] = useState(false);
    const [selectedCard, setSelectedCard] = useState<LorcanaCardWithPrice | null>(null);
    const [valueHistory, setValueHistory] = useState<CollectionValuePoint[]>([]);
    const [historyLoading, setHistoryLoading] = useState(true);

    useFocusEffect(
        useCallback(() => {
            let active = true;

            const load = async () => {
                setLoading(true);
                setHistoryLoading(true);
                const [data, history] = await Promise.all([
                    getTopExpensiveOwnedCards(10),
                    getLorcanaCollectionValueHistory(30),
                ]);
                if (!active) return;
                setCards(data);
                setValueHistory(history);
                setLoading(false);
                setHistoryLoading(false);

                if (data.length === 0) return;

                // Refresh prices in the background (cached lookups resolve
                // locally; stale ones hit the API and persist to the db).
                setRefreshingPrices(true);
                const refreshed = await Promise.all(
                    data.map(async card => {
                        try {
                            const price = await priceService.getCardPrice(toPriceLookup(card));
                            return {
                                ...card,
                                prices: {
                                    usd: price.usd ?? card.prices?.usd ?? null,
                                    usd_foil: price.usd_foil ?? card.prices?.usd_foil ?? null,
                                    tcgplayer_id: price.tcgplayer_id ?? null,
                                },
                            };
                        } catch {
                            return card;
                        }
                    })
                );
                if (!active) return;
                refreshed.sort((a, b) => getPrice(b) - getPrice(a));
                setCards(refreshed);
                setRefreshingPrices(false);

                // Fresh prices were persisted to the history table — rebuild the chart
                const updatedHistory = await getLorcanaCollectionValueHistory(30);
                if (active) setValueHistory(updatedHistory);
            };

            load();
            return () => { active = false; };
        }, [])
    );

    const handleCardPress = useCallback(async (card: PartialLorcanaCardWithPrice) => {
        // Show what we have immediately, then hydrate full card details from
        // the db (same flow the set grid uses for its detail modal).
        setSelectedCard({ ...(card as LorcanaCardWithPrice), collected: true });

        if (!card.Unique_ID) return;
        try {
            const hydrated = await getLorcanaCardWithPrice(card.Unique_ID);
            if (!hydrated) return;
            setSelectedCard(current => {
                if (!current || current.Unique_ID !== card.Unique_ID) return current;
                return {
                    ...hydrated,
                    collected: true,
                    quantity_normal: card.quantity_normal ?? hydrated.quantity_normal,
                    quantity_foil: card.quantity_foil ?? hydrated.quantity_foil,
                    prices: card.prices ?? hydrated.prices,
                };
            });
        } catch (error) {
            console.log('[TopCardsScreen] Failed to hydrate card detail:', error);
        }
    }, []);

    const closeModal = useCallback(() => setSelectedCard(null), []);

    const renderItem = ({ item, index }: { item: PartialLorcanaCardWithPrice; index: number }) => {
        const price = getPrice(item);
        const rankColor = RANK_COLORS[index] ?? theme.textSecondary;
        const imageSource = getImageSource(item.Image ?? item.image);

        return (
            <TouchableOpacity
                style={styles.row}
                onPress={() => handleCardPress(item)}
                activeOpacity={0.7}
            >
                <Text style={[styles.rank, { color: rankColor }]}>#{index + 1}</Text>
                {imageSource ? (
                    <FastImage
                        source={imageSource}
                        style={styles.thumbnail}
                        resizeMode={FastImage.resizeMode.cover}
                    />
                ) : (
                    <View style={[styles.thumbnail, styles.noImage]} />
                )}
                <View style={styles.info}>
                    <Text style={styles.name} numberOfLines={1}>
                        {item.Name ?? item.name ?? 'Unknown'}
                    </Text>
                    <Text style={styles.set} numberOfLines={1}>
                        {item.Set_Name ?? item.set_name ?? ''}
                    </Text>
                    <View style={styles.meta}>
                        <View style={[styles.colorDot, { backgroundColor: inkColor(item.Color) }]} />
                        <Text style={styles.rarity}>{item.Rarity ?? item.rarity ?? ''}</Text>
                        {(item.quantity_normal ?? 0) + (item.quantity_foil ?? 0) > 1 && (
                            <Text style={styles.qty}>
                                ×{(item.quantity_normal ?? 0) + (item.quantity_foil ?? 0)}
                            </Text>
                        )}
                    </View>
                </View>
                <Text style={styles.price}>${price.toFixed(2)}</Text>
            </TouchableOpacity>
        );
    };

    if (loading) {
        return (
            <View style={styles.center}>
                <ActivityIndicator size="large" color={theme.primary} />
            </View>
        );
    }

    if (cards.length === 0) {
        return (
            <View style={styles.center}>
                <Text style={styles.emptyText}>No cards in your collection yet.</Text>
                <Text style={styles.emptySubtext}>Add cards to see your most valuable ones here.</Text>
            </View>
        );
    }

    return (
        <>
            <FlatList
                data={cards}
                keyExtractor={(item, i) => item.Unique_ID ?? String(i)}
                renderItem={renderItem}
                contentContainerStyle={styles.list}
                ListHeaderComponent={
                    <>
                        <PortfolioValueChart points={valueHistory} loading={historyLoading} />
                        <View style={styles.headerRow}>
                            <Text style={styles.header}>Top 10 Most Valuable Cards</Text>
                            {refreshingPrices && (
                                <View style={styles.refreshIndicator}>
                                    <ActivityIndicator size="small" color={theme.primary} />
                                    <Text style={styles.refreshText}>Updating prices…</Text>
                                </View>
                            )}
                        </View>
                    </>
                }
            />
            <LorcanaCardModal
                card={selectedCard}
                visible={!!selectedCard}
                onClose={closeModal}
                onDelete={closeModal}
                priceData={selectedCard?.prices}
            />
        </>
    );
};

const createStyles = (theme: Theme) =>
    StyleSheet.create({
        list: {
            padding: 12,
            backgroundColor: theme.background,
            flexGrow: 1,
        },
        headerRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 12,
        },
        header: {
            fontSize: 16,
            fontWeight: '700',
            color: theme.textSecondary,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
        },
        refreshIndicator: {
            flexDirection: 'row',
            alignItems: 'center',
        },
        refreshText: {
            fontSize: 12,
            color: theme.textSecondary,
            marginLeft: 6,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: theme.surface,
            borderRadius: 12,
            padding: 12,
            marginBottom: 10,
            elevation: 2,
            shadowColor: theme.border,
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.12,
            shadowRadius: 3,
        },
        rank: {
            width: 32,
            fontSize: 15,
            fontWeight: '800',
            textAlign: 'center',
        },
        thumbnail: {
            width: 44,
            height: 60,
            borderRadius: 4,
            marginHorizontal: 10,
            backgroundColor: theme.background,
        },
        noImage: {
            opacity: 0.3,
        },
        info: {
            flex: 1,
            marginRight: 8,
        },
        name: {
            fontSize: 15,
            fontWeight: '600',
            color: theme.text,
        },
        set: {
            fontSize: 12,
            color: theme.textSecondary,
            marginTop: 2,
        },
        meta: {
            flexDirection: 'row',
            alignItems: 'center',
            marginTop: 4,
        },
        colorDot: {
            width: 10,
            height: 10,
            borderRadius: 5,
            marginRight: 5,
        },
        rarity: {
            fontSize: 12,
            color: theme.textSecondary,
        },
        qty: {
            fontSize: 12,
            color: theme.textSecondary,
            marginLeft: 8,
        },
        price: {
            fontSize: 18,
            fontWeight: '700',
            color: theme.primary,
            minWidth: 64,
            textAlign: 'right',
        },
        center: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: theme.background,
            padding: 24,
        },
        emptyText: {
            fontSize: 18,
            fontWeight: '600',
            color: theme.text,
            marginBottom: 8,
        },
        emptySubtext: {
            fontSize: 14,
            color: theme.textSecondary,
            textAlign: 'center',
        },
    });

export default TopCardsScreen;
