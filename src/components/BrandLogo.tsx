import React from 'react';
import { View, Text, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/** Swiss T mark, drawn without a tile or background. */
export default function BrandLogo({
  size = 32,
  showWordmark = false,
  color = '#0D0F11',
  style,
}: {
  size?: number;
  showWordmark?: boolean;
  color?: string;
  style?: ViewStyle;
  natural?: boolean;
}) {
  return (
    <View
      accessibilityLabel="TapPay"
      style={[
        { flexDirection: 'row', alignItems: 'center', gap: size * 0.24 },
        style,
      ]}
    >
      <Svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        accessibilityRole="image"
      >
        <Path
          fill={color}
          d="M4 8H96L84.4 33H15.6ZM40.8 39H66V68L48.6 87H31.2L40.8 68Z"
        />
      </Svg>
      {showWordmark && (
        <Text
          style={{
            fontSize: size * 0.9,
            fontWeight: '800',
            letterSpacing: -size * 0.04,
            color,
          }}
        >
          TapPay
        </Text>
      )}
    </View>
  );
}
