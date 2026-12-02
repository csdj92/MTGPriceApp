import React, { useEffect, useRef } from 'react';
import {
    Animated,
    Dimensions,
    Modal,
    PanResponder,
    StyleSheet,
    TouchableOpacity,
    View,
} from 'react-native';
import FastImage from '@d11/react-native-fast-image';
import LinearGradient from 'react-native-linear-gradient';
import { Icon } from '../../utils/icons';
import FoilShimmer from './FoilShimmer';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CARD_WIDTH = SCREEN_WIDTH * 0.86;
const CARD_HEIGHT = CARD_WIDTH / 0.714;
const MAX_DRAG = 140;

interface TiltCardViewerProps {
    uri: string;
    foil?: boolean;
    onClose: () => void;
}

/**
 * Fullscreen card viewer that behaves like holding a real card — drag to
 * tilt it in 3D (with a light glare that tracks the tilt), springs flat on
 * release. Foil cards keep their shimmer.
 */
const TiltCardViewer: React.FC<TiltCardViewerProps> = ({ uri, foil, onClose }) => {
    const tilt = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
    const pressScale = useRef(new Animated.Value(0.9)).current;
    const backdropOpacity = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        Animated.parallel([
            Animated.spring(pressScale, { toValue: 1, tension: 60, friction: 8, useNativeDriver: true }),
            Animated.timing(backdropOpacity, { toValue: 1, duration: 220, useNativeDriver: true }),
        ]).start();
    }, [pressScale, backdropOpacity]);

    const panResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: () => true,
            onPanResponderGrant: () => {
                Animated.spring(pressScale, { toValue: 1.04, tension: 80, friction: 7, useNativeDriver: true }).start();
            },
            onPanResponderMove: (_, { dx, dy }) => {
                tilt.setValue({
                    x: Math.max(-MAX_DRAG, Math.min(MAX_DRAG, dx)),
                    y: Math.max(-MAX_DRAG, Math.min(MAX_DRAG, dy)),
                });
            },
            onPanResponderRelease: () => {
                Animated.parallel([
                    Animated.spring(tilt, { toValue: { x: 0, y: 0 }, tension: 40, friction: 6, useNativeDriver: true }),
                    Animated.spring(pressScale, { toValue: 1, tension: 80, friction: 7, useNativeDriver: true }),
                ]).start();
            },
            onPanResponderTerminate: () => {
                Animated.parallel([
                    Animated.spring(tilt, { toValue: { x: 0, y: 0 }, tension: 40, friction: 6, useNativeDriver: true }),
                    Animated.spring(pressScale, { toValue: 1, tension: 80, friction: 7, useNativeDriver: true }),
                ]).start();
            },
        })
    ).current;

    const rotateY = tilt.x.interpolate({
        inputRange: [-MAX_DRAG, MAX_DRAG],
        outputRange: ['-18deg', '18deg'],
    });
    const rotateX = tilt.y.interpolate({
        inputRange: [-MAX_DRAG, MAX_DRAG],
        outputRange: ['18deg', '-18deg'],
    });
    const glareTranslateX = tilt.x.interpolate({
        inputRange: [-MAX_DRAG, MAX_DRAG],
        outputRange: [-CARD_WIDTH * 0.7, CARD_WIDTH * 0.7],
    });
    const glareTranslateY = tilt.y.interpolate({
        inputRange: [-MAX_DRAG, MAX_DRAG],
        outputRange: [-CARD_HEIGHT * 0.35, CARD_HEIGHT * 0.35],
    });
    // Glare brightens as the card tilts away from flat
    const glareOpacity = tilt.x.interpolate({
        inputRange: [-MAX_DRAG, 0, MAX_DRAG],
        outputRange: [0.55, 0.12, 0.55],
    });

    return (
        <Modal visible animationType="none" transparent onRequestClose={onClose}>
            <Animated.View style={[styles.backdrop, { opacity: backdropOpacity }]}>
                <TouchableOpacity style={StyleSheet.absoluteFillObject} activeOpacity={1} onPress={onClose} />

                <Animated.View
                    {...panResponder.panHandlers}
                    style={[
                        styles.card,
                        {
                            transform: [
                                { perspective: 1000 },
                                { rotateY },
                                { rotateX },
                                { scale: pressScale },
                            ],
                        },
                    ]}
                >
                    <FastImage
                        source={{ uri }}
                        style={styles.cardImage}
                        resizeMode={FastImage.resizeMode.contain}
                    />

                    {/* Light glare that sweeps with the tilt */}
                    <Animated.View
                        style={[
                            styles.glare,
                            {
                                opacity: glareOpacity,
                                transform: [
                                    { translateX: glareTranslateX },
                                    { translateY: glareTranslateY },
                                    { rotate: '18deg' },
                                ],
                            },
                        ]}
                        pointerEvents="none"
                    >
                        <LinearGradient
                            colors={[
                                'rgba(255,255,255,0)',
                                'rgba(255,255,255,0.32)',
                                'rgba(255,255,255,0)',
                            ]}
                            start={{ x: 0, y: 0.5 }}
                            end={{ x: 1, y: 0.5 }}
                            style={StyleSheet.absoluteFillObject}
                        />
                    </Animated.View>

                    {foil && <FoilShimmer borderRadius={18} duration={3000} />}
                </Animated.View>

                <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.8}>
                    <Icon name="close" size={22} color="rgba(255,255,255,0.9)" />
                </TouchableOpacity>

                <View style={styles.hint} pointerEvents="none">
                    <Icon name="gesture-swipe" size={13} color="rgba(255,255,255,0.45)" />
                    <Animated.Text style={styles.hintText}>drag to tilt</Animated.Text>
                </View>
            </Animated.View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.96)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    card: {
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        borderRadius: 18,
        overflow: 'hidden',
        elevation: 20,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 12 },
        shadowOpacity: 0.6,
        shadowRadius: 30,
        backgroundColor: '#0a0a12',
    },
    cardImage: {
        width: '100%',
        height: '100%',
        borderRadius: 18,
    },
    glare: {
        position: 'absolute',
        top: '-25%',
        bottom: '-25%',
        left: 0,
        width: CARD_WIDTH * 0.85,
    },
    closeBtn: {
        position: 'absolute',
        top: 48,
        right: 20,
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: 'rgba(255,255,255,0.12)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    hint: {
        position: 'absolute',
        bottom: 40,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    hintText: {
        color: 'rgba(255,255,255,0.45)',
        fontSize: 11,
        letterSpacing: 1.2,
        textTransform: 'uppercase',
    },
});

export default TiltCardViewer;
