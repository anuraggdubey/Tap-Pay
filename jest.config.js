module.exports = {
  preset: '@react-native/jest-preset',
  testEnvironmentOptions: {customExportConditions: ['node', 'require']},
  setupFiles: ['./jest.setup.js'],
  roots: ['<rootDir>/tests/unit'],
  testMatch: ['**/*.test.[jt]s?(x)'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation|@react-native-async-storage|react-native-url-polyfill|react-native-svg|@supabase/supabase-js|@noble/hashes|@noble/ciphers|@noble/curves|@scure/base|@scure/bip39)/)',
  ],
};
