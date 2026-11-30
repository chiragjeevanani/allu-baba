// @ts-nocheck The app is written in JavaScript. This file only starts it.
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import React, { useEffect } from 'react';
import { AppState, StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider } from './src/context/AppContext';
import Navigation from './src/navigation';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30000,
      // Only connection and server problems are worth trying again. A refused request won't change.
      retry: (count, error) => count < 2 && (error.status === 0 || error.status >= 500),
    },
  },
});

export default function App() {
  // Pauses background refreshes while the app is closed, which saves data and battery.
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => focusManager.setFocused(state === 'active'));
    return () => listener.remove();
  }, []);
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <QueryClientProvider client={queryClient}>
        <AppProvider>
          <Navigation />
        </AppProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
