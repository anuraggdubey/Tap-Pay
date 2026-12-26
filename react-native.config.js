module.exports = {
  dependencies: {
    // Android uses its own lifecycle-bound CameraX scanner activity.
    'react-native-vision-camera': { platforms: { android: null } },
    'react-native-hce': {
      platforms: {
        android: null, // Native source integrated directly into android/app for AGP & Gradle 9 compatibility
      },
    },
  },
};
