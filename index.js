/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App.tsx';
import { name as appName } from './app.json';
import { runDailyPriceRefreshIfDue } from './src/services/dailyPriceRefresh';

AppRegistry.registerComponent(appName, () => App);

// Run by android/.../background/PriceRefreshWorker.kt once a day.
AppRegistry.registerHeadlessTask('PriceRefresh', () => async () => {
  const result = await runDailyPriceRefreshIfDue();
  console.log('[PriceRefresh] background job finished', JSON.stringify(result));
});
