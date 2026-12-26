module.exports = {
  root: true,
  extends: '@react-native',
  overrides: [
    {files: ['tests/unit/**/*.{js,jsx,ts,tsx,cjs}'], env: {jest: true}},
  ],
};
