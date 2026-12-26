import { useCallback, useState } from 'react';

/** What the keyboard was on when a window opened. A menu item is gone by the time it closes, so that is the menu's button. */
const openedFrom = () => {
  const from = document.activeElement;
  const menu = from?.closest('[role="menu"]');
  return menu ? document.getElementById(menu.getAttribute('aria-labelledby') ?? '') : from;
};

/** For `onCloseAutoFocus` of a window that is only mounted while it is open: the keyboard goes back to where it came from. */
export function useFocusReturn() {
  const [opener] = useState(openedFrom);
  return useCallback((event: Event) => {
    if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
    event.preventDefault();
    opener.focus();
  }, [opener]);
}
