import React from 'react';
import Svg, { Path, Circle } from 'react-native-svg';
const PATHS = {
  qr: 'M3 3h6v6H3Zm12 0h6v6h-6ZM3 15h6v6H3Zm12 0h2v2h-2Zm4 0h2v6h-6v-2h4Z',
  globe: 'M3 12h18M12 3c5 5 5 13 0 18C7 16 7 8 12 3',
  sparkle: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z',
  refresh: 'M20 4v6h-6M20 10a8 8 0 1 0 0 5',
  market: 'M4 3v17h17M7 14l4-4 4 3 5-7',
  network: 'm3 8 9-5 9 5-9 5Zm0 6 9 5 9-5',
  document: 'M5 21V3h10l4 4v14ZM14 3v5h5M9 12h6M9 16h6',
  phrase: 'M4 6h16M4 12h16M4 18h10',
  key: 'm10 14 10-10M16 8l3 3',
  plug: 'M8 3v5m8-5v5M6 8h12v4a6 6 0 0 1-12 0Zm6 10v4',
};
export default function DetailIcon({
  name,
  color = '#0D0F11',
  size = 24,
}: {
  name: keyof typeof PATHS;
  color?: string;
  size?: number;
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Path d={PATHS[name]} />
      {name === 'globe' && <Circle cx={12} cy={12} r={9} />}
      {name === 'key' && <Circle cx={7} cy={17} r={4} />}
    </Svg>
  );
}
