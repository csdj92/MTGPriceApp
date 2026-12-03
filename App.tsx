import React, { useEffect, useState } from 'react';
import { NavigationContainer, LinkingOptions } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AppNavigator, { RootStackParamList } from './src/navigation/AppNavigator';
import LoadingScreen from './src/components/LoadingScreen';
import 'react-native-reanimated';
import { collectionCacheService } from './src/services/CollectionCacheService';
import { StatusBar, Alert } from 'react-native';
import { setupFastImage, getImageLoadingStats } from './src/utils/imageUtils';
import ErrorBoundary from './src/components/ErrorBoundary';
import DatabaseErrorScreen from './src/components/DatabaseErrorScreen';
import { ThemeProvider, useTheme } from './src/context/ThemeContext';
import AppStartup from './src/services/AppStartup';

// Price-alert notifications open lorcanacollector://watchlist (PriceAlertModule.kt).
const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['lorcanacollector://'],
  config: {
    initialRouteName: 'MainTabs',
    screens: { Watchlist: 'watchlist' },
  },
};

const buildStartupCompletionMessage = (importedSetNames: string[]): string => {
  if (importedSetNames.length === 0) {
    return 'Sets and cards finished downloading.';
  }

  if (importedSetNames.length === 1) {
    return `Finished downloading ${importedSetNames[0]}.`;
  }

  if (importedSetNames.length <= 3) {
    return `Finished downloading ${importedSetNames.join(', ')}.`;
  }

  return `Finished downloading ${importedSetNames.length} sets.`;
};

const AppContent = () => {
  const [isInitialized, setIsInitialized] = useState(false);
  const [initError, setInitError] = useState<Error | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingMessage, setLoadingMessage] = useState('Initializing application...');
  const [startupCompletionMessage, setStartupCompletionMessage] = useState<string | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    if (!isInitialized || !startupCompletionMessage) {
      return;
    }

    Alert.alert('Download Complete', startupCompletionMessage);
    setStartupCompletionMessage(null);
  }, [isInitialized, startupCompletionMessage]);

  useEffect(() => {
    // Initialize FastImage with improved caching settings
    setupFastImage();
    
    // Configure FastImage for optimal caching
    // Skip clearing the memory cache as it might remove valid cached images
    // Instead just log the current image stats
    console.log('App starting - current image cache stats:', getImageLoadingStats());
    
    const initializeApp = async () => {
      try {
        setIsLoading(true);
        setLoadingMessage('Initializing application...');
        
        // Use AppStartup service to initialize all services including databases
        const appStartup = AppStartup.getInstance();
        const startupResult = await appStartup.initialize({
          onStatusChange: ({ message }) => setLoadingMessage(message),
        });
        
        // Preload cache
        setLoadingMessage('Loading collections...');
        await collectionCacheService.preloadCache();
        
        setIsInitialized(true);
        if (startupResult.didImportCards) {
          setStartupCompletionMessage(buildStartupCompletionMessage(startupResult.importedSetNames));
        }
      } catch (error) {
        console.error('Failed to initialize app:', error);
        setInitError(error instanceof Error ? error : new Error('Unknown initialization error'));
      } finally {
        setIsLoading(false);
      }
    };

    initializeApp();
  }, []);

  if (initError) {
    return (
      <LoadingScreen 
        message="Application initialization failed" 
        error={initError.message}
      />
    );
  }

  if (isLoading || !isInitialized) {
    return <LoadingScreen message={loadingMessage} />;
  }

  return (
    <NavigationContainer linking={linking}>
      <StatusBar barStyle={theme.statusBar} />
      <AppNavigator />
    </NavigationContainer>
  );
};

const App = () => {
  return (
    <ErrorBoundary fallback={<DatabaseErrorScreen />}>
      <ThemeProvider>
        <SafeAreaProvider>
          <AppContent />
        </SafeAreaProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
};

export default App;
