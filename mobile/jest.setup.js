/* eslint-env jest */
// Stand-ins for features that only exist on a phone.

jest.mock('react-native-keychain', () => {
  let saved = false;
  return {
    setGenericPassword: async (username, password) => {
      saved = { username, password };
      return saved;
    },
    getGenericPassword: async () => saved,
    resetGenericPassword: async () => {
      saved = false;
      return true;
    },
  };
});

jest.mock('@react-native-async-storage/async-storage', () => {
  const data = {};
  return {
    __esModule: true,
    default: {
      getItem: async key => data[key] ?? null,
      setItem: async (key, value) => {
        data[key] = value;
      },
    },
  };
});

// The real provider waits for a phone to report its screen edges, so nothing would ever appear.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

jest.mock('@react-native-firebase/app', () => ({ getApps: () => [] }));
jest.mock('@react-native-firebase/messaging', () => ({}));
jest.mock('react-native-image-picker', () => ({ launchImageLibrary: async () => ({ didCancel: true }) }));
jest.mock('react-native-video', () => ({ __esModule: true, default: 'Video' }));
jest.mock('react-native-webview', () => ({ __esModule: true, default: 'WebView', WebView: 'WebView' }));
jest.mock('react-native-razorpay', () => ({ __esModule: true, default: { open: async () => ({}) } }));
jest.mock('@react-native-vector-icons/lucide/static', () => ({ Lucide: 'Lucide' }));
