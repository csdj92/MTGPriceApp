import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import LinearGradient from 'react-native-linear-gradient';

/**
 * A card should shimmer when the user owns a foil copy, or when the card only
 * exists as a foil printing (it has a foil price but no normal price).
 */
export const shouldShimmer = (card: any, priceData?: any): boolean => {
    if ((card?.quantity_foil ?? 0) > 0) return true;
    const usd = priceData?.usd ?? card?.prices?.usd ?? card?.price_usd;
    const usdFoil = priceData?.usd_foil ?? card?.prices?.usd_foil ?? card?.price_usd_foil;
    return !usd && !!usdFoil;
};

interface FoilShimmerProps {
    /** Match the border radius of the card image underneath */
    borderRadius?: number;
    /** Sweep duration in ms */
    duration?: number;
    /** Pause between sweeps in ms */
    pause?: number;
}

/**
 * Iridescent shimmer sweep overlaid on foil card images. Absolutely fills its
 * parent, ignores touches, and loops a diagonal light band across the card.
 */
const FoilShimmer: React.FC<FoilShimmerProps> = ({
    borderRadius = 8,
    duration = 2400,
    pause = 1600,
}) => {
    const progress = useRef(new Animated.Value(0)).current;
    const [width, setWidth] = useState(0);

    useEffect(() => {
        if (!width) return;
        const loop = Animated.loop(
            Animated.sequence([
                Animated.timing(progress, {
                    toValue: 1,
                    duration,
                    easing: Easing.inOut(Easing.quad),
                    useNativeDriver: true,
                }),
                Animated.delay(pause),
                Animated.timing(progress, { toValue: 0, duration: 0, useNativeDriver: true }),
            ])
        );
        loop.start();
        return () => loop.stop();
    }, [width, duration, pause, progress]);

    const translateX = progress.interpolate({
        inputRange: [0, 1],
        outputRange: [-width * 1.2, width * 1.2],
    });

    return (
        <View
            style={[StyleSheet.absoluteFillObject, { borderRadius, overflow: 'hidden' }]}
            pointerEvents="none"
            onLayout={e => setWidth(e.nativeEvent.layout.width)}
        >
            {width > 0 && (
                <Animated.View
                    style={[
                        styles.band,
                        { width: width * 0.9, transform: [{ translateX }, { rotate: '18deg' }] },
                    ]}
                >
                    <LinearGradient
                        colors={[
                            'rgba(255,255,255,0)',
                            'rgba(120,220,255,0.16)',
                            'rgba(255,255,255,0.30)',
                            'rgba(255,160,240,0.16)',
                            'rgba(255,255,255,0)',
                        ]}
                        locations={[0, 0.3, 0.5, 0.7, 1]}
                        start={{ x: 0, y: 0.5 }}
                        end={{ x: 1, y: 0.5 }}
                        style={StyleSheet.absoluteFillObject}
                    />
                </Animated.View>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    band: {
        position: 'absolute',
        top: '-30%',
        bottom: '-30%',
    },
});

export default FoilShimmer;
