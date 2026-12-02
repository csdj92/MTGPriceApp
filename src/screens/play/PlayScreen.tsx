import React, { useMemo } from 'react';
import { createMaterialTopTabNavigator } from '@react-navigation/material-top-tabs';
import { View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DeckListScreen from '../deck/DeckListScreen';
import LoreTrackerScreen from '../game/LoreTrackerScreen';
import { useTheme } from '../../context/ThemeContext';
import type { Theme } from '../../context/ThemeContext';

const Tab = createMaterialTopTabNavigator();

/**
 * Combined "Play" tab — decks and the in-game lore tracker as top tabs,
 * mirroring the Collection screen's layout.
 */
const PlayScreen: React.FC = () => {
    const { theme } = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const insets = useSafeAreaInsets();

    return (
        <View style={styles.container}>
            {/* Status bar spacer — the navigator header is hidden on this tab */}
            <View style={{ height: insets.top, backgroundColor: theme.surface }} />
            <Tab.Navigator
                screenOptions={{
                    tabBarLabelStyle: {
                        fontSize: 12,
                        fontWeight: '600',
                        textTransform: 'none',
                    },
                    tabBarStyle: {
                        backgroundColor: theme.surface,
                    },
                    tabBarActiveTintColor: theme.primary,
                    tabBarInactiveTintColor: theme.textSecondary,
                    tabBarIndicatorStyle: {
                        backgroundColor: theme.primary,
                    },
                }}
            >
                <Tab.Screen
                    name="DeckList"
                    component={DeckListScreen}
                    options={{
                        tabBarLabel: 'Decks'
                    }}
                />
                <Tab.Screen
                    name="LoreTracker"
                    component={LoreTrackerScreen}
                    options={{
                        tabBarLabel: 'Game'
                    }}
                />
            </Tab.Navigator>
        </View>
    );
};

const createStyles = (theme: Theme) => StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.background,
    },
});

export default PlayScreen;
