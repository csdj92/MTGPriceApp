import React, { useMemo } from 'react';
import { createMaterialTopTabNavigator } from '@react-navigation/material-top-tabs';
import { View, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SetCompletionScreen from './SetCompletionScreen';
import TopCardsScreen from './TopCardsScreen';
import MoversScreen from './MoversScreen';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../navigation/AppNavigator';
import { useTheme } from '../../context/ThemeContext';
import type { Theme } from '../../context/ThemeContext';

const Tab = createMaterialTopTabNavigator();

type CollectionScreenProps = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'Collection'>;
};

const CollectionScreen: React.FC<CollectionScreenProps> = () => {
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
                    name="SetCompletion" 
                    component={SetCompletionScreen}
                    options={{
                        tabBarLabel: 'Sets'
                    }}
                />
                <Tab.Screen
                    name="TopCards"
                    component={TopCardsScreen}
                    options={{
                        tabBarLabel: 'Top 10'
                    }}
                />
                <Tab.Screen
                    name="Movers"
                    component={MoversScreen}
                    options={{
                        tabBarLabel: 'Movers'
                    }}
                />
            </Tab.Navigator>
        </View>
    );
};

// Create styles function that takes a theme and returns StyleSheet
const createStyles = (theme: Theme) => StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: theme.background,
    },
});

export default CollectionScreen; 
