import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { pageTitle } from '@/lib/pageTitle';

/**
 * Names the browser tab after the page and tells a screen reader when a link
 * inside the app has opened a new one. The first page is announced by the
 * browser itself.
 */
export function PageTitle() {
  const { pathname } = useLocation();
  const homeTitle = useRef(document.title);
  const shownTitle = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const title = pageTitle(pathname);
    document.title = title ? `${title} | Itemize` : homeTitle.current;
    if (shownTitle.current !== null && shownTitle.current !== document.title) {
      setAnnouncement(title ?? 'Home');
    }
    shownTitle.current = document.title;
  }, [pathname]);

  return <div aria-live="polite" role="status" className="sr-only" data-page-announcement>{announcement}</div>;
}
