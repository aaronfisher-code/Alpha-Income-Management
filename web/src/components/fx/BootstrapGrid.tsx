import React, { createContext, useContext, useEffect, useRef, useState } from 'react';

type BreakpointKey = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

function breakpointForWidth(width: number): BreakpointKey {
  if (width > 1200) return 'xl';
  if (width > 992) return 'lg';
  if (width > 768) return 'md';
  if (width > 576) return 'sm';
  return 'xs';
}

const BreakpointContext = createContext<BreakpointKey>('lg');

/**
 * Exact web counterpart of components/layouts/BootstrapPane.java (12-column grid
 * evaluated against the pane's own allocated width, matching JavaFX Breakpoints).
 */
export function BootstrapPane({
  hgap = 15,
  vgap = 15,
  padding = 0,
  fillHeight = false,
  minRowHeight,
  children,
}: {
  hgap?: number;
  vgap?: number;
  padding?: number;
  fillHeight?: boolean;
  minRowHeight?: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [bp, setBp] = useState<BreakpointKey>('lg');

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setBp(breakpointForWidth(el.clientWidth));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const autoRows = fillHeight
    ? minRowHeight
      ? `minmax(${minRowHeight}px, 1fr)`
      : 'minmax(0, 1fr)'
    : undefined;

  return (
    <BreakpointContext.Provider value={bp}>
      <div
        ref={ref}
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
          gridAutoRows: autoRows,
          columnGap: hgap,
          rowGap: vgap,
          padding,
          width: '100%',
          ...(fillHeight
            ? {
                flex: minRowHeight ? '1 0 auto' : '1 1 0',
                height: minRowHeight ? undefined : '100%',
                minHeight: minRowHeight ? '100%' : 0,
                alignItems: 'stretch',
              }
            : {}),
        }}
      >
        {children}
      </div>
    </BreakpointContext.Provider>
  );
}

const ORDER: BreakpointKey[] = ['xs', 'sm', 'md', 'lg', 'xl'];

export function BootstrapColumn({
  xs = 12,
  sm,
  md,
  lg,
  xl,
  children,
}: {
  xs?: number;
  sm?: number;
  md?: number;
  lg?: number;
  xl?: number;
  children: React.ReactNode;
}) {
  const bp = useContext(BreakpointContext);
  const map: Partial<Record<BreakpointKey, number>> = { xs, sm, md, lg, xl };
  let span = 12;
  for (let i = ORDER.indexOf(bp); i >= 0; i--) {
    const val = map[ORDER[i]];
    if (val !== undefined) {
      span = Math.min(12, Math.max(1, val));
      break;
    }
  }
  return (
    <div
      style={{
        gridColumn: `span ${span} / span ${span}`,
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {children}
    </div>
  );
}
