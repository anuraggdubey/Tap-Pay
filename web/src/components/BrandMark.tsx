import React from 'react';

/** Transparent Swiss T mark, with no background tile or wrapper. */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="currentColor" aria-hidden="true" focusable="false" style={{ display: 'block', flexShrink: 0 }}>
      <path d="M4 8H96L84.4 33H15.6ZM40.8 39H66V68L48.6 87H31.2L40.8 68Z" />
    </svg>
  );
}
