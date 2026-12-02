import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, LayoutChangeEvent, PanResponder } from 'react-native';
import Svg, {
    Path,
    Line,
    Circle,
    Defs,
    LinearGradient as SvgLinearGradient,
    Stop,
} from 'react-native-svg';
import type { CollectionValuePoint } from '../../services/LorcanaService';
import { useTheme } from '../../context/ThemeContext';
import type { Theme } from '../../context/ThemeContext';

interface PortfolioValueChartProps {
    points: CollectionValuePoint[];
    loading?: boolean;
}

const CHART_HEIGHT = 140;
const PAD_TOP = 10;
const PAD_BOTTOM = 4;

const formatMoney = (v: number): string =>
    `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const formatDay = (iso: string): string => {
    const [, m, d] = iso.split('-');
    return `${Number(m)}/${Number(d)}`;
};

/**
 * Collection value over time — hero number + area line chart.
 * Touch and drag across the chart to scrub; the hero readout follows.
 */
const PortfolioValueChart: React.FC<PortfolioValueChartProps> = ({ points, loading }) => {
    const { theme } = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const [width, setWidth] = useState(0);
    const [scrubIndex, setScrubIndex] = useState<number | null>(null);

    const geometry = useMemo(() => {
        if (points.length < 2 || width === 0) return null;
        const values = points.map(p => p.value);
        const min = Math.min(...values);
        const max = Math.max(...values);
        const span = max - min || Math.max(max, 1) * 0.05;
        const innerH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
        const x = (i: number) => (i / (points.length - 1)) * width;
        const y = (v: number) => PAD_TOP + innerH - ((v - min) / span) * innerH;
        const coords = points.map((p, i) => ({ x: x(i), y: y(p.value) }));
        const line = coords
            .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
            .join(' ');
        const area = `${line} L${width},${CHART_HEIGHT} L0,${CHART_HEIGHT} Z`;
        return { coords, line, area, min, max, y };
    }, [points, width]);

    const panResponder = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: () => points.length >= 2,
                onMoveShouldSetPanResponder: () => points.length >= 2,
                onPanResponderGrant: (evt) => {
                    if (width === 0) return;
                    const i = Math.round((evt.nativeEvent.locationX / width) * (points.length - 1));
                    setScrubIndex(Math.min(Math.max(i, 0), points.length - 1));
                },
                onPanResponderMove: (evt) => {
                    if (width === 0) return;
                    const i = Math.round((evt.nativeEvent.locationX / width) * (points.length - 1));
                    setScrubIndex(Math.min(Math.max(i, 0), points.length - 1));
                },
                onPanResponderRelease: () => setScrubIndex(null),
                onPanResponderTerminate: () => setScrubIndex(null),
            }),
        [points.length, width]
    );

    if (loading && points.length === 0) {
        return (
            <View style={styles.container}>
                <Text style={styles.title}>Collection Value</Text>
                <Text style={styles.emptyText}>Loading value history…</Text>
            </View>
        );
    }

    if (points.length < 2) {
        return (
            <View style={styles.container}>
                <Text style={styles.title}>Collection Value</Text>
                <Text style={styles.emptyText}>
                    Not enough price history yet. Your value chart will build as prices refresh
                    over the next few days.
                </Text>
            </View>
        );
    }

    const first = points[0];
    const last = points[points.length - 1];
    const scrubbed = scrubIndex !== null ? points[scrubIndex] : null;
    const shown = scrubbed ?? last;
    const change = last.value - first.value;
    const changePct = first.value > 0 ? (change / first.value) * 100 : 0;
    const changeColor = change >= 0 ? theme.success : theme.error;

    return (
        <View style={styles.container}>
            <View style={styles.headerRow}>
                <View>
                    <Text style={styles.title}>Collection Value</Text>
                    <Text style={styles.heroValue}>{formatMoney(shown.value)}</Text>
                    {scrubbed ? (
                        <Text style={styles.scrubDate}>{formatDay(scrubbed.date)}</Text>
                    ) : (
                        <View style={styles.changeRow}>
                            <Text style={[styles.changeText, { color: changeColor }]}>
                                {change >= 0 ? '▲' : '▼'} {formatMoney(Math.abs(change))} (
                                {changePct >= 0 ? '+' : ''}
                                {changePct.toFixed(1)}%)
                            </Text>
                            <Text style={styles.rangeText}>
                                {'  '}since {formatDay(first.date)}
                            </Text>
                        </View>
                    )}
                </View>
            </View>

            <View
                style={styles.chartArea}
                onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
                {...panResponder.panHandlers}
            >
                {geometry && (
                    <Svg width={width} height={CHART_HEIGHT}>
                        <Defs>
                            <SvgLinearGradient id="valueFill" x1="0" y1="0" x2="0" y2="1">
                                <Stop offset="0" stopColor={theme.primary} stopOpacity="0.28" />
                                <Stop offset="1" stopColor={theme.primary} stopOpacity="0.02" />
                            </SvgLinearGradient>
                        </Defs>

                        {[0.25, 0.5, 0.75].map(f => {
                            const gy = PAD_TOP + (CHART_HEIGHT - PAD_TOP - PAD_BOTTOM) * f;
                            return (
                                <Line
                                    key={f}
                                    x1={0}
                                    y1={gy}
                                    x2={width}
                                    y2={gy}
                                    stroke={theme.border}
                                    strokeOpacity={0.35}
                                    strokeWidth={1}
                                />
                            );
                        })}

                        <Path d={geometry.area} fill="url(#valueFill)" />
                        <Path
                            d={geometry.line}
                            fill="none"
                            stroke={theme.primary}
                            strokeWidth={2}
                            strokeLinejoin="round"
                            strokeLinecap="round"
                        />

                        {scrubIndex !== null && geometry.coords[scrubIndex] && (
                            <>
                                <Line
                                    x1={geometry.coords[scrubIndex].x}
                                    y1={PAD_TOP}
                                    x2={geometry.coords[scrubIndex].x}
                                    y2={CHART_HEIGHT}
                                    stroke={theme.textSecondary}
                                    strokeOpacity={0.6}
                                    strokeWidth={1}
                                />
                                <Circle
                                    cx={geometry.coords[scrubIndex].x}
                                    cy={geometry.coords[scrubIndex].y}
                                    r={5}
                                    fill={theme.primary}
                                    stroke={theme.surface}
                                    strokeWidth={2}
                                />
                            </>
                        )}

                        {scrubIndex === null && (
                            <Circle
                                cx={geometry.coords[geometry.coords.length - 1].x}
                                cy={geometry.coords[geometry.coords.length - 1].y}
                                r={4}
                                fill={theme.primary}
                                stroke={theme.surface}
                                strokeWidth={2}
                            />
                        )}
                    </Svg>
                )}
            </View>

            <View style={styles.axisRow}>
                <Text style={styles.axisText}>{formatDay(first.date)}</Text>
                {geometry && (
                    <Text style={styles.axisText}>
                        {formatMoney(geometry.min)} – {formatMoney(geometry.max)}
                    </Text>
                )}
                <Text style={styles.axisText}>{formatDay(last.date)}</Text>
            </View>
        </View>
    );
};

const createStyles = (theme: Theme) =>
    StyleSheet.create({
        container: {
            backgroundColor: theme.surface,
            borderRadius: 12,
            padding: 14,
            marginBottom: 16,
            elevation: 2,
            shadowColor: theme.border,
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.12,
            shadowRadius: 3,
        },
        headerRow: {
            marginBottom: 8,
        },
        title: {
            fontSize: 12,
            fontWeight: '700',
            color: theme.textSecondary,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
        },
        heroValue: {
            fontSize: 28,
            fontWeight: '800',
            color: theme.text,
            marginTop: 2,
        },
        changeRow: {
            flexDirection: 'row',
            alignItems: 'center',
            marginTop: 2,
        },
        changeText: {
            fontSize: 13,
            fontWeight: '700',
        },
        rangeText: {
            fontSize: 12,
            color: theme.textSecondary,
        },
        scrubDate: {
            fontSize: 13,
            fontWeight: '600',
            color: theme.textSecondary,
            marginTop: 2,
        },
        chartArea: {
            height: CHART_HEIGHT,
        },
        axisRow: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            marginTop: 6,
        },
        axisText: {
            fontSize: 10,
            color: theme.textSecondary,
        },
        emptyText: {
            fontSize: 13,
            color: theme.textSecondary,
            marginTop: 8,
            lineHeight: 18,
        },
    });

export default PortfolioValueChart;
