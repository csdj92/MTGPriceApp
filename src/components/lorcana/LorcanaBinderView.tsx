import React, { useCallback, useMemo, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    FlatList,
    Image,
    TouchableOpacity,
    useWindowDimensions,
} from 'react-native';
import FastImage from '@d11/react-native-fast-image';
import LinearGradient from 'react-native-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LorcanaCardWithPrice } from '../../types/lorcana';
import { getImageSource } from '../../utils/imageUtils';
import { Icon } from '../../utils/icons';
import FoilShimmer, { shouldShimmer } from './FoilShimmer';

const CARDS_PER_PAGE = 9; // 3 x 3, like a physical binder page

interface LorcanaBinderViewProps {
    cards: LorcanaCardWithPrice[];
    onCardPress: (card: LorcanaCardWithPrice) => void;
    onCardLongPress?: (card: LorcanaCardWithPrice) => void;
    onQuickAdd?: (card: LorcanaCardWithPrice) => void;
    isSelectionMode?: boolean;
    selectedCardIds?: Set<string>;
}

const cardNum = (card: LorcanaCardWithPrice): number => {
    const n = Number(card.Card_Num);
    return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
};

const cardPrice = (card: LorcanaCardWithPrice): number => {
    const usd = card.prices?.usd ?? card.price_usd;
    const usdFoil = card.prices?.usd_foil ?? card.price_usd_foil;
    return parseFloat((usd ?? usdFoil ?? '0') as string) || 0;
};

interface PocketProps {
    card: LorcanaCardWithPrice;
    size: { width: number; height: number };
    onPress: (card: LorcanaCardWithPrice) => void;
    onLongPress?: (card: LorcanaCardWithPrice) => void;
    onQuickAdd?: (card: LorcanaCardWithPrice) => void;
    isSelected?: boolean;
    showSelectionIndicator?: boolean;
}

const Pocket: React.FC<PocketProps> = React.memo(({
    card, size, onPress, onLongPress, onQuickAdd, isSelected, showSelectionIndicator,
}) => {
    const collected = card.collected || false;
    const imageSource = getImageSource(card.Image);
    const totalQty = (card.quantity_normal ?? 0) + (card.quantity_foil ?? 0);

    return (
        <TouchableOpacity
            style={[styles.pocket, size, !collected && styles.pocketMissing]}
            onPress={() => onPress(card)}
            onLongPress={() => onLongPress?.(card)}
            activeOpacity={0.8}
        >
            {imageSource ? (
                <FastImage
                    source={imageSource}
                    style={[styles.pocketImage, !collected && styles.pocketImageGhost]}
                    resizeMode={FastImage.resizeMode.contain}
                />
            ) : (
                <View style={styles.pocketEmpty} />
            )}

            {collected && shouldShimmer(card) && <FoilShimmer borderRadius={6} />}

            {!collected && (
                <View style={styles.missingLabel} pointerEvents="none">
                    <Text style={styles.missingNum}>#{card.Card_Num ?? '?'}</Text>
                </View>
            )}

            {!collected && onQuickAdd && !showSelectionIndicator && (
                <TouchableOpacity
                    style={styles.quickAddBtn}
                    onPress={() => onQuickAdd(card)}
                    activeOpacity={0.8}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                    <Icon name="plus" size={16} color="#fff" />
                </TouchableOpacity>
            )}

            {showSelectionIndicator && (
                <View
                    style={[styles.selectOverlay, isSelected && styles.selectOverlayActive]}
                    pointerEvents="none"
                >
                    <View style={[styles.selectCheck, isSelected && styles.selectCheckActive]}>
                        {isSelected && <Icon name="check" size={14} color="#fff" />}
                    </View>
                </View>
            )}

            {collected && totalQty > 1 && (
                <View style={styles.qtyBadge}>
                    <Text style={styles.qtyText}>{totalQty}</Text>
                </View>
            )}
        </TouchableOpacity>
    );
});

/**
 * Binder view — the whole set in card-number order, 9 pockets per page,
 * swiped horizontally like flipping binder pages. Missing cards show as
 * ghost slots. The page background is the set's most valuable card art,
 * blurred — the closest thing to pack art the local database holds.
 */
const LorcanaBinderView: React.FC<LorcanaBinderViewProps> = ({
    cards, onCardPress, onCardLongPress, onQuickAdd, isSelectionMode, selectedCardIds,
}) => {
    const { width: screenWidth } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const [pageIndex, setPageIndex] = useState(0);

    const sortedCards = useMemo(
        () => [...cards].sort((a, b) => cardNum(a) - cardNum(b)),
        [cards]
    );

    const pages = useMemo(() => {
        const result: LorcanaCardWithPrice[][] = [];
        for (let i = 0; i < sortedCards.length; i += CARDS_PER_PAGE) {
            result.push(sortedCards.slice(i, i + CARDS_PER_PAGE));
        }
        return result;
    }, [sortedCards]);

    // "Pack art": the most valuable card in the set that has an image —
    // sets feature their chase cards on the packs, so this gets close.
    const backdropUri = useMemo(() => {
        let best: LorcanaCardWithPrice | null = null;
        let bestPrice = -1;
        for (const card of sortedCards) {
            if (!card.Image) continue;
            const price = cardPrice(card);
            if (price > bestPrice) {
                bestPrice = price;
                best = card;
            }
        }
        if (!best) return null;
        const source = getImageSource(best.Image);
        return source?.uri ?? best.Image ?? null;
    }, [sortedCards]);

    const collectedCount = useMemo(
        () => sortedCards.filter(c => c.collected).length,
        [sortedCards]
    );

    const [gridHeight, setGridHeight] = useState(0);

    // Size pockets so a full 3x3 page fits BOTH the width and the available
    // height (footer reserved below), whichever is tighter.
    const pagePadding = 8;
    const pocketGap = 6;
    const FOOTER_RESERVE = 40 + insets.bottom;
    const maxPocketWidth = Math.floor((screenWidth - pagePadding * 2 - pocketGap * 2) / 3) - 1;
    const availableHeight = gridHeight - FOOTER_RESERVE - pagePadding * 2;
    const maxPocketHeight = Math.floor((availableHeight - pocketGap * 2) / 3);
    const pocketSize = useMemo(() => {
        let width = maxPocketWidth;
        let height = width / 0.72;
        if (maxPocketHeight > 0 && height > maxPocketHeight) {
            height = maxPocketHeight;
            width = Math.floor(height * 0.72);
        }
        return { width, height };
    }, [maxPocketWidth, maxPocketHeight]);

    const renderPage = useCallback(
        ({ item: page }: { item: LorcanaCardWithPrice[] }) => {
            // Explicit rows of 3 — no flex-wrap rounding surprises
            const rows: LorcanaCardWithPrice[][] = [];
            for (let i = 0; i < page.length; i += 3) {
                rows.push(page.slice(i, i + 3));
            }
            return (
                <View style={[styles.page, { width: screenWidth, padding: pagePadding, paddingBottom: pagePadding + FOOTER_RESERVE }]}>
                    {rows.map((row, rowIdx) => (
                        <View key={rowIdx} style={styles.pageRow}>
                            {row.map((card, colIdx) => (
                                <View
                                    key={card.Unique_ID || String(card.Card_Num)}
                                    style={colIdx > 0 ? { marginLeft: pocketGap } : null}
                                >
                                    <Pocket
                                        card={card}
                                        size={pocketSize}
                                        onPress={onCardPress}
                                        onLongPress={onCardLongPress}
                                        onQuickAdd={onQuickAdd}
                                        isSelected={selectedCardIds?.has(card.Unique_ID)}
                                        showSelectionIndicator={isSelectionMode}
                                    />
                                </View>
                            ))}
                        </View>
                    ))}
                </View>
            );
        },
        [screenWidth, pocketSize, onCardPress, onCardLongPress, onQuickAdd, isSelectionMode, selectedCardIds, FOOTER_RESERVE]
    );

    if (sortedCards.length === 0) return null;

    return (
        <View
            style={styles.container}
            onLayout={e => setGridHeight(e.nativeEvent.layout.height)}
        >
            {backdropUri && (
                <Image
                    source={{ uri: backdropUri }}
                    style={StyleSheet.absoluteFillObject}
                    resizeMode="cover"
                    blurRadius={22}
                />
            )}
            <LinearGradient
                colors={['rgba(8,8,14,0.55)', 'rgba(8,8,14,0.3)', 'rgba(8,8,14,0.68)']}
                locations={[0, 0.5, 1]}
                style={StyleSheet.absoluteFillObject}
            />

            {gridHeight > 0 && <FlatList
                data={pages}
                renderItem={renderPage}
                keyExtractor={(_, i) => `page-${i}`}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={e => {
                    const page = Math.round(e.nativeEvent.contentOffset.x / screenWidth);
                    setPageIndex(Math.min(Math.max(page, 0), pages.length - 1));
                }}
                getItemLayout={(_, index) => ({
                    length: screenWidth,
                    offset: screenWidth * index,
                    index,
                })}
                initialNumToRender={2}
                maxToRenderPerBatch={2}
                windowSize={5}
                extraData={[isSelectionMode, selectedCardIds]}
            />}

            <View style={[styles.footer, { bottom: 8 + insets.bottom }]} pointerEvents="none">
                <Text style={styles.footerPage}>
                    Page {pageIndex + 1} of {pages.length}
                </Text>
                <Text style={styles.footerStats}>
                    {collectedCount} / {sortedCards.length} collected · hold a card for actions
                </Text>
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#08080E',
    },
    page: {
        // Distribute leftover height between the rows instead of pooling it
        // above and below the grid
        justifyContent: 'space-evenly',
        alignItems: 'center',
    },
    pageRow: {
        flexDirection: 'row',
        justifyContent: 'center',
    },
    pocket: {
        borderRadius: 6,
        overflow: 'hidden',
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.14)',
    },
    pocketMissing: {
        borderStyle: 'dashed',
        borderColor: 'rgba(255,255,255,0.4)',
        backgroundColor: 'rgba(0,0,0,0.55)',
    },
    pocketImage: {
        width: '100%',
        height: '100%',
    },
    pocketImageGhost: {
        opacity: 0.38,
    },
    pocketEmpty: {
        width: '100%',
        height: '100%',
    },
    missingLabel: {
        ...StyleSheet.absoluteFillObject,
        justifyContent: 'center',
        alignItems: 'center',
    },
    missingNum: {
        color: 'rgba(255,255,255,0.85)',
        fontSize: 15,
        fontWeight: '800',
        letterSpacing: 0.5,
        backgroundColor: 'rgba(0,0,0,0.55)',
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 8,
        overflow: 'hidden',
    },
    qtyBadge: {
        position: 'absolute',
        top: 5,
        right: 5,
        minWidth: 18,
        height: 18,
        borderRadius: 9,
        paddingHorizontal: 4,
        backgroundColor: 'rgba(0,0,0,0.65)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    qtyText: {
        color: '#fff',
        fontSize: 10,
        fontWeight: '700',
    },
    quickAddBtn: {
        position: 'absolute',
        bottom: 6,
        alignSelf: 'center',
        width: 26,
        height: 26,
        borderRadius: 13,
        backgroundColor: 'rgba(76, 175, 80, 0.85)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    selectOverlay: {
        ...StyleSheet.absoluteFillObject,
        borderRadius: 6,
        padding: 5,
        alignItems: 'flex-end',
    },
    selectOverlayActive: {
        backgroundColor: 'rgba(33, 150, 243, 0.3)',
        borderWidth: 2,
        borderColor: '#2196F3',
    },
    selectCheck: {
        width: 22,
        height: 22,
        borderRadius: 11,
        borderWidth: 2,
        borderColor: 'rgba(255,255,255,0.9)',
        backgroundColor: 'rgba(0,0,0,0.35)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    selectCheckActive: {
        backgroundColor: '#2196F3',
        borderColor: '#2196F3',
    },
    footer: {
        position: 'absolute',
        left: 0,
        right: 0,
        alignItems: 'center',
    },
    footerPage: {
        color: 'rgba(255,255,255,0.85)',
        fontSize: 13,
        fontWeight: '700',
        letterSpacing: 0.5,
    },
    footerStats: {
        color: 'rgba(255,255,255,0.45)',
        fontSize: 11,
        marginTop: 2,
    },
});

export default LorcanaBinderView;
