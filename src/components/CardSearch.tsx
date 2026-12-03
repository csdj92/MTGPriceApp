import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    FlatList,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    useWindowDimensions,
    View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import FastImage from '@d11/react-native-fast-image';
import { Icon } from '../utils/icons';
import { useTheme } from '../context/ThemeContext';
import type { Theme } from '../context/ThemeContext';
import {
    BrowseCard,
    BrowseFilters,
    BrowseSort,
    canSearch,
    EMPTY_FILTERS,
    hasActiveFilters,
    listSets,
    MAX_RESULTS,
    searchCatalog,
    suggestNames,
} from '../services/cardBrowseSearch';
import { getLorcanaBaseNames } from '../services/LorcanaService';
import { getImageSource } from '../utils/imageUtils';
import { getEffectivePrices } from '../utils/effectivePrice';
import { getLorcanaRarityColor, getLorcanaRarityShortLabel, INK_COLOR_MAP, tokenizeColorString } from '../utils/formatters';

const INKS = ['Amber', 'Amethyst', 'Emerald', 'Ruby', 'Sapphire', 'Steel'];
const SORT_LABELS: Record<BrowseSort, string> = { relevance: 'Best match', price: 'Price', number: 'Set & number' };
const NEXT_SORT: Record<BrowseSort, BrowseSort> = { relevance: 'price', price: 'number', number: 'relevance' };
const EXAMPLES = ['elsa', 'merlins shop', 'princess', '14-221'];
const DEBOUNCE_MS = 200;
const CARD_ASPECT = 63 / 88; // Lorcana card width / height
const GRID_GAP = 10;
const LIST_PADDING = 12;
const LAYOUT_KEY = 'cardSearch.layout';
type Layout = 'grid' | 'list';

interface CardSearchProps {
    /** Tapping a result. */
    onCardPress: (card: BrowseCard) => void;
    /** Shows a button on each row (add to collection, add to deck). */
    onQuickAdd?: (card: BrowseCard) => void;
    quickAddIcon?: string;
    placeholder?: string;
    autoFocus?: boolean;
    /** Change it to re-run the current search (e.g. after the collection changed). */
    refreshKey?: number;
}

const splitName = (name: string) => {
    const i = name.indexOf(' - ');
    return i < 0 ? { base: name, subtitle: '' } : { base: name.slice(0, i), subtitle: name.slice(i + 3) };
};

const ResultRow = React.memo(({ card, theme, styles, onPress, onQuickAdd, quickAddIcon }: {
    card: BrowseCard;
    theme: Theme;
    styles: ReturnType<typeof createStyles>;
    onPress: (card: BrowseCard) => void;
    onQuickAdd?: (card: BrowseCard) => void;
    quickAddIcon: string;
}) => {
    const { base, subtitle } = splitName(card.Name);
    const image = getImageSource(card.Image);
    const price = getEffectivePrices(card).normal;
    const inks = tokenizeColorString(card.Color ?? undefined);
    const number = card.Card_Num ? `${card.Set_ID ?? ''} · #${card.Card_Num}` : card.Set_ID ?? '';

    return (
        <TouchableOpacity style={styles.row} onPress={() => onPress(card)} activeOpacity={0.7}>
            {image ? (
                <FastImage source={image} style={styles.thumb} resizeMode={FastImage.resizeMode.cover} />
            ) : (
                <View style={[styles.thumb, styles.thumbEmpty]}>
                    <Icon name="image-off-outline" size={18} color={theme.textSecondary} />
                </View>
            )}
            <View style={styles.info}>
                <Text style={styles.name} numberOfLines={1}>{base}</Text>
                {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
                <View style={styles.meta}>
                    {inks.map(ink => (
                        <View key={ink} style={[styles.inkDot, { backgroundColor: INK_COLOR_MAP[ink] ?? '#999' }]} />
                    ))}
                    <Text style={styles.metaText} numberOfLines={1}>{number}</Text>
                    {card.Rarity ? (
                        <Text style={[styles.rarity, { color: getLorcanaRarityColor(card.Rarity, theme.textSecondary) }]}>
                            {getLorcanaRarityShortLabel(card.Rarity)}
                        </Text>
                    ) : null}
                </View>
            </View>
            <View style={styles.right}>
                <Text style={[styles.price, !price && styles.noPrice]}>{price ? `$${price.toFixed(2)}` : '—'}</Text>
                {card.owned > 0 ? (
                    <View style={styles.ownedBadge}>
                        <Icon name="check" size={11} color="#fff" />
                        <Text style={styles.ownedText}>{card.owned}</Text>
                    </View>
                ) : null}
            </View>
            {onQuickAdd ? (
                <TouchableOpacity
                    style={styles.addButton}
                    onPress={() => onQuickAdd(card)}
                    hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }}
                    accessibilityLabel={`Add ${card.Name}`}
                >
                    <Icon name={quickAddIcon} size={26} color={theme.primary} />
                </TouchableOpacity>
            ) : null}
        </TouchableOpacity>
    );
});

/** Grid tile: the card image at full tile width, with name, number and price under it. */
const GridTile = React.memo(({ card, width, theme, styles, onPress, onQuickAdd, quickAddIcon }: {
    card: BrowseCard;
    width: number;
    theme: Theme;
    styles: ReturnType<typeof createStyles>;
    onPress: (card: BrowseCard) => void;
    onQuickAdd?: (card: BrowseCard) => void;
    quickAddIcon: string;
}) => {
    const { base, subtitle } = splitName(card.Name);
    const image = getImageSource(card.Image);
    const price = getEffectivePrices(card).normal;
    const inks = tokenizeColorString(card.Color ?? undefined);
    const number = card.Card_Num ? `${card.Set_ID ?? ''} · #${card.Card_Num}` : card.Set_ID ?? '';
    const imageSize = { width, height: width / CARD_ASPECT };

    return (
        <TouchableOpacity style={[styles.tile, { width }]} onPress={() => onPress(card)} activeOpacity={0.8}>
            <View>
                {image ? (
                    <FastImage source={image} style={[styles.tileImage, imageSize]} resizeMode={FastImage.resizeMode.cover} />
                ) : (
                    <View style={[styles.tileImage, styles.thumbEmpty, imageSize]}>
                        <Icon name="image-off-outline" size={32} color={theme.textSecondary} />
                    </View>
                )}
                {card.owned > 0 ? (
                    <View style={[styles.ownedBadge, styles.tileOwned]}>
                        <Icon name="check" size={12} color="#fff" />
                        <Text style={styles.ownedText}>{card.owned}</Text>
                    </View>
                ) : null}
                {onQuickAdd ? (
                    <TouchableOpacity
                        style={styles.tileAdd}
                        onPress={() => onQuickAdd(card)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        accessibilityLabel={`Add ${card.Name}`}
                    >
                        <Icon name={quickAddIcon} size={34} color={theme.primary} />
                    </TouchableOpacity>
                ) : null}
            </View>
            <View style={styles.tileInfo}>
                <Text style={styles.tileName} numberOfLines={1}>{base}</Text>
                <Text style={styles.tileSubtitle} numberOfLines={1}>{subtitle || ' '}</Text>
                <View style={styles.tileMeta}>
                    {inks.map(ink => (
                        <View key={ink} style={[styles.inkDot, { backgroundColor: INK_COLOR_MAP[ink] ?? '#999' }]} />
                    ))}
                    <Text style={[styles.metaText, styles.tileNumber]} numberOfLines={1}>{number}</Text>
                    {card.Rarity ? (
                        <Text style={[styles.rarity, { color: getLorcanaRarityColor(card.Rarity, theme.textSecondary) }]}>
                            {getLorcanaRarityShortLabel(card.Rarity)}
                        </Text>
                    ) : null}
                </View>
                <Text style={[styles.tilePrice, !price && styles.noPrice]}>{price ? `$${price.toFixed(2)}` : 'No price'}</Text>
            </View>
        </TouchableOpacity>
    );
});

const Chip =({ label, icon, active, onPress, styles, theme, color }: {
    label?: string;
    icon?: string;
    active: boolean;
    onPress: () => void;
    styles: ReturnType<typeof createStyles>;
    theme: Theme;
    color?: string;
}) => (
    <TouchableOpacity
        style={[styles.chip, active && { backgroundColor: color ?? theme.primary, borderColor: color ?? theme.primary }]}
        onPress={onPress}
        accessibilityState={{ selected: active }}
        accessibilityLabel={label}
    >
        {icon ? <Icon name={icon} size={15} color={active ? '#fff' : theme.textSecondary} /> : null}
        {color && !label ? <View style={[styles.chipDot, { backgroundColor: color }, active && styles.chipDotActive]} /> : null}
        {label ? <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text> : null}
    </TouchableOpacity>
);

const CardSearch: React.FC<CardSearchProps> = ({
    onCardPress,
    onQuickAdd,
    quickAddIcon = 'plus-circle',
    placeholder = 'Search cards',
    autoFocus = false,
    refreshKey = 0,
}) => {
    const { theme } = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const inputRef = useRef<TextInput>(null);
    const listRef = useRef<FlatList<BrowseCard>>(null);

    const [query, setQuery] = useState('');
    const [filters, setFilters] = useState<BrowseFilters>(EMPTY_FILTERS);
    const [results, setResults] = useState<{ cards: BrowseCard[]; total: number; forQuery: string } | null>(null);
    const [loading, setLoading] = useState(false);
    const [suggestions, setSuggestions] = useState<string[]>([]);
    const [sets, setSets] = useState<{ setId: string; name: string; setNum: number | null }[]>([]);
    const [setPickerOpen, setSetPickerOpen] = useState(false);
    const baseNames = useRef<string[] | null>(null);
    const requestId = useRef(0);

    const [layout, setLayout] = useState<Layout>('grid');
    const { width: screenWidth } = useWindowDimensions();
    const tileWidth = Math.floor((screenWidth - LIST_PADDING * 2 - GRID_GAP) / 2);

    useEffect(() => {
        listSets().then(setSets).catch(error => console.error('[CardSearch] Could not load sets:', error));
        AsyncStorage.getItem(LAYOUT_KEY)
            .then(saved => { if (saved === 'list' || saved === 'grid') setLayout(saved); })
            .catch(() => {});
    }, []);

    const toggleLayout = () => {
        const next: Layout = layout === 'grid' ? 'list' : 'grid';
        setLayout(next);
        AsyncStorage.setItem(LAYOUT_KEY, next).catch(() => {});
    };

    const run = useCallback(async (q: string, f: BrowseFilters, keepScroll = false) => {
        const id = ++requestId.current;
        if (!canSearch(q, f)) {
            setResults(null);
            setSuggestions([]);
            setLoading(false);
            return;
        }
        setLoading(true);
        try {
            const found = await searchCatalog(q, f);
            if (id !== requestId.current) return;
            setResults({ ...found, forQuery: q });
            if (!keepScroll) listRef.current?.scrollToOffset({ offset: 0, animated: false });
            if (found.total === 0) {
                baseNames.current ??= await getLorcanaBaseNames();
                if (id !== requestId.current) return;
                setSuggestions(suggestNames(q, baseNames.current));
            } else {
                setSuggestions([]);
            }
        } catch (error) {
            console.error('[CardSearch] Search failed:', error);
        } finally {
            if (id === requestId.current) setLoading(false);
        }
    }, []);

    // Typing waits briefly; filter changes and refreshes run at once.
    const latest = useRef({ query, filters });
    latest.current = { query, filters };
    useEffect(() => {
        const timer = setTimeout(() => run(latest.current.query, latest.current.filters), DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [query, run]);
    const firstRender = useRef(true);
    useEffect(() => {
        if (firstRender.current) {
            firstRender.current = false;
            return;
        }
        run(latest.current.query, filters);
    }, [filters, run]);
    useEffect(() => {
        if (refreshKey > 0) run(latest.current.query, latest.current.filters, true);
    }, [refreshKey, run]);

    const updateFilters = (patch: Partial<BrowseFilters>) => setFilters(f => ({ ...f, ...patch }));
    const toggleInk = (ink: string) =>
        updateFilters({ inks: filters.inks.includes(ink) ? filters.inks.filter(i => i !== ink) : [...filters.inks, ink] });
    const applyQuery = (q: string) => {
        setQuery(q);
        inputRef.current?.blur();
    };
    const selectedSet = sets.find(s => s.setId === filters.setId);
    const filtersActive = hasActiveFilters(filters) || filters.sort !== 'relevance';

    const renderItem = useCallback(({ item }: { item: BrowseCard }) => (layout === 'grid' ? (
        <GridTile
            card={item}
            width={tileWidth}
            theme={theme}
            styles={styles}
            onPress={onCardPress}
            onQuickAdd={onQuickAdd}
            quickAddIcon={quickAddIcon}
        />
    ) : (
        <ResultRow
            card={item}
            theme={theme}
            styles={styles}
            onPress={onCardPress}
            onQuickAdd={onQuickAdd}
            quickAddIcon={quickAddIcon}
        />
    )), [layout, tileWidth, theme, styles, onCardPress, onQuickAdd, quickAddIcon]);

    const renderEmpty = () => {
        if (!results) {
            return (
                <View style={styles.empty}>
                    <Icon name="card-search-outline" size={48} color={theme.textSecondary} />
                    <Text style={styles.emptyTitle}>Search every Lorcana card</Text>
                    <Text style={styles.emptyText}>
                        By name, subtitle, classification or number. Or pick an ink, set or "Owned" above to browse.
                    </Text>
                    <View style={styles.examples}>
                        {EXAMPLES.map(example => (
                            <TouchableOpacity key={example} style={styles.example} onPress={() => applyQuery(example)}>
                                <Text style={styles.exampleText}>{example}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                </View>
            );
        }
        if (loading) return null;
        return (
            <View style={styles.empty}>
                <Icon name="cards-outline" size={44} color={theme.textSecondary} />
                <Text style={styles.emptyTitle}>
                    {results.forQuery.trim() ? `No cards match "${results.forQuery.trim()}"` : 'No cards match these filters'}
                </Text>
                {suggestions.length > 0 ? (
                    <View style={styles.examples}>
                        <Text style={styles.emptyText}>Did you mean</Text>
                        {suggestions.map(name => (
                            <TouchableOpacity key={name} style={styles.example} onPress={() => applyQuery(name)}>
                                <Text style={styles.exampleText}>{name}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                ) : hasActiveFilters(filters) ? (
                    <TouchableOpacity style={styles.example} onPress={() => setFilters(EMPTY_FILTERS)}>
                        <Text style={styles.exampleText}>Clear filters</Text>
                    </TouchableOpacity>
                ) : null}
            </View>
        );
    };

    return (
        <View style={styles.container}>
            <View style={styles.searchBar}>
                <Icon name="magnify" size={22} color={theme.textSecondary} />
                <TextInput
                    ref={inputRef}
                    style={styles.input}
                    placeholder={placeholder}
                    placeholderTextColor={theme.textSecondary}
                    value={query}
                    onChangeText={setQuery}
                    onSubmitEditing={() => run(query, filters)}
                    autoFocus={autoFocus}
                    autoCorrect={false}
                    autoCapitalize="none"
                    returnKeyType="search"
                />
                {loading ? <ActivityIndicator size="small" color={theme.primary} /> : null}
                {query.length > 0 ? (
                    <TouchableOpacity
                        onPress={() => { setQuery(''); inputRef.current?.focus(); }}
                        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        accessibilityLabel="Clear search"
                    >
                        <Icon name="close-circle" size={20} color={theme.textSecondary} />
                    </TouchableOpacity>
                ) : null}
                <View style={styles.barDivider} />
                <TouchableOpacity
                    onPress={toggleLayout}
                    hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }}
                    accessibilityLabel={layout === 'grid' ? 'Show as list' : 'Show as grid'}
                >
                    <Icon name={layout === 'grid' ? 'view-list' : 'view-grid'} size={24} color={theme.textSecondary} />
                </TouchableOpacity>
            </View>

            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chips}
                keyboardShouldPersistTaps="handled"
                style={styles.chipsScroll}
            >
                <Chip
                    icon="sort"
                    label={SORT_LABELS[filters.sort]}
                    active={filters.sort !== 'relevance'}
                    onPress={() => updateFilters({ sort: NEXT_SORT[filters.sort] })}
                    styles={styles}
                    theme={theme}
                />
                <Chip
                    icon="check-circle-outline"
                    label="Owned"
                    active={filters.ownedOnly}
                    onPress={() => updateFilters({ ownedOnly: !filters.ownedOnly })}
                    styles={styles}
                    theme={theme}
                />
                <Chip
                    icon="cards-outline"
                    label={selectedSet ? selectedSet.name : 'Set'}
                    active={!!selectedSet}
                    onPress={() => setSetPickerOpen(true)}
                    styles={styles}
                    theme={theme}
                />
                {INKS.map(ink => (
                    <Chip
                        key={ink}
                        active={filters.inks.includes(ink)}
                        color={INK_COLOR_MAP[ink.toLowerCase()]}
                        onPress={() => toggleInk(ink)}
                        styles={styles}
                        theme={theme}
                    />
                ))}
                {filtersActive ? (
                    <Chip icon="close" label="Reset" active={false} onPress={() => setFilters(EMPTY_FILTERS)} styles={styles} theme={theme} />
                ) : null}
            </ScrollView>

            {results && results.total > 0 ? (
                <Text style={styles.count}>
                    {results.total > MAX_RESULTS
                        ? `Showing ${MAX_RESULTS} of ${results.total} cards. Add a word or filter to narrow it down.`
                        : `${results.total} ${results.total === 1 ? 'card' : 'cards'}`}
                </Text>
            ) : null}

            <FlatList
                key={layout}
                ref={listRef}
                numColumns={layout === 'grid' ? 2 : 1}
                columnWrapperStyle={layout === 'grid' ? styles.gridRow : undefined}
                data={results?.cards ?? []}
                keyExtractor={item => item.Unique_ID}
                renderItem={renderItem}
                ListEmptyComponent={renderEmpty}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                initialNumToRender={layout === 'grid' ? 6 : 10}
                windowSize={9}
                contentContainerStyle={styles.list}
            />

            <Modal visible={setPickerOpen} transparent animationType="fade" onRequestClose={() => setSetPickerOpen(false)}>
                <Pressable style={styles.sheetBackdrop} onPress={() => setSetPickerOpen(false)}>
                    <Pressable style={styles.sheet} onPress={() => {}}>
                        <Text style={styles.sheetTitle}>Set</Text>
                        <FlatList
                            data={[{ setId: '', name: 'All sets', setNum: null }, ...sets]}
                            keyExtractor={item => item.setId || 'all'}
                            renderItem={({ item }) => {
                                const active = (filters.setId ?? '') === item.setId;
                                return (
                                    <TouchableOpacity
                                        style={styles.sheetRow}
                                        onPress={() => {
                                            updateFilters({ setId: item.setId || null });
                                            setSetPickerOpen(false);
                                        }}
                                    >
                                        <Text style={styles.sheetSetNum}>{item.setNum ?? (item.setId ? item.setId : '')}</Text>
                                        <Text style={[styles.sheetRowText, active && styles.sheetRowActive]}>
                                            {item.name}
                                        </Text>
                                        {active ? <Icon name="check" size={18} color={theme.primary} /> : null}
                                    </TouchableOpacity>
                                );
                            }}
                        />
                    </Pressable>
                </Pressable>
            </Modal>
        </View>
    );
};

const createStyles = (theme: Theme) =>
    StyleSheet.create({
        container: { flex: 1, backgroundColor: theme.background },
        searchBar: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            marginHorizontal: 12,
            marginTop: 10,
            paddingHorizontal: 12,
            borderRadius: 12,
            backgroundColor: theme.surface,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.border,
        },
        input: { flex: 1, fontSize: 16, height: 46, color: theme.text },
        chipsScroll: { flexGrow: 0 },
        chips: { paddingHorizontal: 12, paddingVertical: 10, gap: 8, alignItems: 'center' },
        chip: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            height: 32,
            paddingHorizontal: 11,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: theme.border,
            backgroundColor: theme.surface,
        },
        chipDot: { width: 14, height: 14, borderRadius: 7 },
        chipDotActive: { backgroundColor: '#fff' },
        chipText: { fontSize: 13, color: theme.text, fontWeight: '500' },
        chipTextActive: { color: '#fff', fontWeight: '700' },
        count: { fontSize: 12, color: theme.textSecondary, marginHorizontal: 16, marginBottom: 6 },
        list: { paddingHorizontal: LIST_PADDING, paddingBottom: 96, flexGrow: 1 },
        barDivider: { width: StyleSheet.hairlineWidth, height: 24, backgroundColor: theme.border },
        gridRow: { gap: GRID_GAP },
        tile: { marginBottom: 14 },
        tileImage: { borderRadius: 10, backgroundColor: theme.surface },
        tileOwned: { position: 'absolute', top: 6, left: 6, paddingVertical: 3, paddingHorizontal: 7 },
        tileAdd: {
            position: 'absolute',
            right: 6,
            bottom: 6,
            borderRadius: 20,
            backgroundColor: theme.surface,
            elevation: 4,
        },
        tileInfo: { paddingHorizontal: 2, paddingTop: 6 },
        tileName: { fontSize: 14, fontWeight: '700', color: theme.text },
        tileSubtitle: { fontSize: 12, color: theme.textSecondary, marginTop: 1 },
        tileMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
        tileNumber: { flexShrink: 1 },
        tilePrice: { fontSize: 15, fontWeight: '800', color: theme.text, marginTop: 3 },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: theme.surface,
            borderRadius: 10,
            padding: 8,
            marginBottom: 6,
        },
        thumb: { width: 60, height: 84, borderRadius: 5, backgroundColor: theme.background },
        thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
        info: { flex: 1, marginLeft: 10, marginRight: 6 },
        name: { fontSize: 15, fontWeight: '700', color: theme.text },
        subtitle: { fontSize: 13, color: theme.textSecondary, marginTop: 1 },
        meta: { flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: 4 },
        inkDot: { width: 9, height: 9, borderRadius: 5 },
        metaText: { fontSize: 12, color: theme.textSecondary, marginLeft: 2 },
        rarity: { fontSize: 11, fontWeight: '800', marginLeft: 4 },
        right: { alignItems: 'flex-end', gap: 4, minWidth: 58 },
        price: { fontSize: 15, fontWeight: '700', color: theme.text },
        noPrice: { color: theme.textSecondary, fontWeight: '400' },
        ownedBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingHorizontal: 6,
            paddingVertical: 1,
            borderRadius: 8,
            backgroundColor: theme.success ?? '#27AE60',
        },
        ownedText: { fontSize: 11, fontWeight: '800', color: '#fff' },
        addButton: { paddingLeft: 10, paddingRight: 2, paddingVertical: 8 },
        empty: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 48, gap: 10 },
        emptyTitle: { fontSize: 17, fontWeight: '700', color: theme.text, textAlign: 'center' },
        emptyText: { fontSize: 14, color: theme.textSecondary, textAlign: 'center', lineHeight: 20 },
        examples: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 8, marginTop: 4 },
        example: {
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 14,
            backgroundColor: theme.surface,
            borderWidth: 1,
            borderColor: theme.border,
        },
        exampleText: { fontSize: 14, color: theme.primary, fontWeight: '600' },
        sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
        sheet: {
            maxHeight: '70%',
            backgroundColor: theme.surface,
            borderTopLeftRadius: 18,
            borderTopRightRadius: 18,
            paddingTop: 14,
            paddingBottom: 24,
        },
        sheetTitle: { fontSize: 17, fontWeight: '700', color: theme.text, paddingHorizontal: 20, marginBottom: 6 },
        sheetRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 13, gap: 12 },
        sheetSetNum: { width: 28, fontSize: 13, color: theme.textSecondary, textAlign: 'right' },
        sheetRowText: { flex: 1, fontSize: 15, color: theme.text },
        sheetRowActive: { color: theme.primary, fontWeight: '700' },
    });

export default CardSearch;
