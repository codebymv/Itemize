import { useCallback, useState } from 'react';

/** What the keyboard was on when a window opened. A menu item is gone by the time it closes, so that is the menu's button. */
export const openedFrom = (): Element | null => {
  const from = document.activeElement;
  const menu = from?.closest('[role="menu"]');
  return menu ? document.getElementById(menu.getAttribute('aria-labelledby') ?? '') : from;
};

/**
 * For `onCloseAutoFocus` of a window that is only mounted while it is open: the keyboard goes back to where it came from.
 * A window that loads something first passes what `openedFrom` said at the press, because by now that button may be disabled.
 */
export function useFocusReturn(from?: Element | null) {
  const [opener] = useState(() => from ?? openedFrom());
  return useCallback((event: Event) => {
    if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
    event.preventDefault();
    opener.focus();
  }, [opener]);
}
