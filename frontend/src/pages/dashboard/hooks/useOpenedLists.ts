import { useState } from 'react';
import { storage } from '@/lib/storage';

/** The lists of the first card this person left open, on this device. Closed until they open one. */
export function useOpenedLists(organizationId: number, userId?: string | null) {
  const key = `itemize:dashboard:${organizationId}:${userId ?? 'unknown-user'}:opened-lists:v1`;
  const [opened, setOpened] = useState<string[]>(() => {
    const saved = storage.getJson<string[]>(key);
    return Array.isArray(saved) ? saved : [];
  });
  return [opened, (lists: string[]) => { setOpened(lists); storage.setJson(key, lists); }] as const;
}
