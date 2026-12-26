import { useEffect, useLayoutEffect, useRef } from 'react';
import { storage } from '@/lib/storage';

/** Keeps for the first card the room it took on this device last time. Its figures can come after the page, and what stands below it doesn't move. */
export function useKeptRoom(organizationId: number, userId: string | null | undefined, card: 'waiting' | 'as it opens' | 'changed') {
  const key = `itemize:dashboard:${organizationId}:${userId ?? 'unknown-user'}:first-card-room:v1`;
  const inside = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = inside.current;
    const kept = card === 'waiting' && element ? storage.getJson<{ width: number; height: number }>(key) : null;
    // On a wider window, or a phone turned to its side, the card is another height.
    if (!element || !kept || kept.width !== element.offsetWidth) return;
    element.style.minHeight = `${kept.height}px`;
    return () => { element.style.minHeight = ''; };
  }, [key, card]);
  useEffect(() => {
    const element = inside.current;
    if (card !== 'as it opens' || !element) return;
    const watch = new ResizeObserver(() => {
      const { offsetWidth: width, offsetHeight: height } = element;
      if (height > 0) storage.setJson(key, { width, height });
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [key, card]);
  return inside;
}
