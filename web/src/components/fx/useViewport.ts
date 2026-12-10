import { useEffect, useState } from 'react';

export type ViewportTier = 'mobile' | 'tablet' | 'desktop';

export const BREAKPOINTS = { mobileMax: 767, tabletMax: 1023 } as const;

const MOBILE_QUERY = `(max-width: ${BREAKPOINTS.mobileMax}px)`;
const TABLET_QUERY = `(max-width: ${BREAKPOINTS.tabletMax}px)`;

function readViewportTier(): ViewportTier {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'desktop';
  }
  if (window.matchMedia(MOBILE_QUERY).matches) return 'mobile';
  if (window.matchMedia(TABLET_QUERY).matches) return 'tablet';
  return 'desktop';
}

export function useViewportTier(): ViewportTier {
  const [tier, setTier] = useState<ViewportTier>(readViewportTier);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mobileMql = window.matchMedia(MOBILE_QUERY);
    const tabletMql = window.matchMedia(TABLET_QUERY);

    const update = () => {
      const next: ViewportTier = mobileMql.matches
        ? 'mobile'
        : tabletMql.matches
          ? 'tablet'
          : 'desktop';
      setTier((prev) => (prev === next ? prev : next));
    };

    update();

    if (typeof mobileMql.addEventListener === 'function') {
      mobileMql.addEventListener('change', update);
      tabletMql.addEventListener('change', update);
      return () => {
        mobileMql.removeEventListener('change', update);
        tabletMql.removeEventListener('change', update);
      };
    }

    mobileMql.addListener(update);
    tabletMql.addListener(update);
    return () => {
      mobileMql.removeListener(update);
      tabletMql.removeListener(update);
    };
  }, []);

  return tier;
}

export function useIsMobile(): boolean {
  return useViewportTier() === 'mobile';
}

export function useIsCompact(): boolean {
  return useViewportTier() !== 'desktop';
}
