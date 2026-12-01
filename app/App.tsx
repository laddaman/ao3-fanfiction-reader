import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { loadSettings } from './src/api';
import { librarySignal } from './src/events';
import { syncLibrary } from './src/library';
import { navigationRef, RootStackParamList } from './src/navigation';
import { registerForPush } from './src/push';
import AO3BrowserScreen from './src/screens/AO3BrowserScreen';
import LibraryScreen from './src/screens/LibraryScreen';
import ReaderScreen from './src/screens/ReaderScreen';
import SettingsScreen from './src/screens/SettingsScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function App() {
  const scheme = useColorScheme();
  useEffect(() => {
    loadSettings().then((s) => s && registerForPush().catch(() => {}));

    // Update arrived while the app is open: re-sync so the new EPUB is downloaded.
    const received = Notifications.addNotificationReceivedListener(() => librarySignal.emit());
    // User tapped the notification: fetch the new version, then open the story.
    const tapped = Notifications.addNotificationResponseReceivedListener(async (resp) => {
      const storyId = Number(resp.notification.request.content.data?.storyId);
      await syncLibrary().catch(() => {});
      librarySignal.emit();
      if (storyId && navigationRef.isReady()) navigationRef.navigate('Reader', { storyId });
    });
    return () => {
      received.remove();
      tapped.remove();
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <NavigationContainer ref={navigationRef} theme={scheme === 'dark' ? DarkTheme : DefaultTheme}>
          <Stack.Navigator>
            <Stack.Screen name="Library" component={LibraryScreen} />
            <Stack.Screen name="Reader" component={ReaderScreen} />
            <Stack.Screen name="Settings" component={SettingsScreen} />
            <Stack.Screen name="AO3Browser" component={AO3BrowserScreen} />
          </Stack.Navigator>
        </NavigationContainer>
        <StatusBar style="auto" />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
