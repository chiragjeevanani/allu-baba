module.exports = {
  preset: '@react-native/jest-preset',
  setupFiles: ['<rootDir>/jest.setup.js'],
  // These packages ship modern JavaScript, so Jest has to convert them first.
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-.*)?|@react-navigation|@tanstack|react-native-.*)/)',
  ],
};
