/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { setUpBackgroundPush } from './src/lib/push';

setUpBackgroundPush();
AppRegistry.registerComponent(appName, () => App);
