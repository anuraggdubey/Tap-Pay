import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../context/ThemeContext';
export default function GlassSurface({
  radius = 24,
  style,
  children,
}: {
  radius?: number;
  strength?: number;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        {
          borderRadius: radius,
          backgroundColor: colors.surfaceSolidElevated,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
