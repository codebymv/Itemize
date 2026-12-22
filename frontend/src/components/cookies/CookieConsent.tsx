import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Cookie } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CookieCategory } from '@/components/cookies/CookieSettingsDialog';
import { cn } from '@/lib/utils';
import { storage } from '@/lib/storage';

const CookieSettingsDialog = lazy(() =>
  import('@/components/cookies/CookieSettingsDialog').then((m) => ({ default: m.CookieSettingsDialog })),
);

interface CookiePreferences {
  essential: boolean; // Always true, cannot be disabled
  analytics: boolean;
  marketing: boolean;
  consentGiven: boolean;
  consentDate?: string;
}

const COOKIE_CONSENT_KEY = 'itemize_cookie_consent';
const COOKIE_CONSENT_VERSION = '1.0';

const DEFAULT_PREFERENCES: CookiePreferences = {
  essential: true,
  analytics: false,
  marketing: false,
  consentGiven: false,
};

const COOKIE_CATEGORIES = [
  {
    id: 'essential' as CookieCategory,
    name: 'Essential',
    description: 'Required for the website to function properly.',
    required: true,
  },
  {
    id: 'analytics' as CookieCategory,
    name: 'Analytics',
    description: 'Help us understand how you use our site.',
    required: false,
  },
  {
    id: 'marketing' as CookieCategory,
    name: 'Marketing',
    description: 'Used to deliver relevant advertisements.',
    required: false,
  },
];

/**
 * Get current cookie preferences from localStorage
 */
export function getCookiePreferences(): CookiePreferences {
  if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
  
  try {
    const stored = storage.getItem(COOKIE_CONSENT_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed.version === COOKIE_CONSENT_VERSION) {
        return parsed.preferences;
      }
    }
  } catch (e) {
    console.error('Failed to parse cookie preferences:', e);
  }
  
  return DEFAULT_PREFERENCES;
}

/**
 * Check if a specific cookie category is allowed
 */
export function isCookieCategoryAllowed(category: CookieCategory): boolean {
  const preferences = getCookiePreferences();
  return preferences[category] ?? false;
}

/**
 * Compact Cookie Consent Banner
 * GDPR/CCPA compliant, minimal footprint design
 */
export function CookieConsent() {
  const bannerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [preferences, setPreferences] = useState<CookiePreferences>(DEFAULT_PREFERENCES);
  const [isClosing, setIsClosing] = useState(false);

  useEffect(() => {
    const stored = getCookiePreferences();
    if (stored.consentGiven) {
      setPreferences(stored);
      return;
    }

    let cancelled = false;
    // Each listener fires once on its own, so one can still be waiting after a choice is saved.
    const show = () => {
      if (!cancelled && !getCookiePreferences().consentGiven) setIsVisible(true);
    };

    window.addEventListener("scroll", show, { once: true, passive: true });
    window.addEventListener("pointerdown", show, { once: true, passive: true });
    window.addEventListener("keydown", show, { once: true });

    return () => {
      cancelled = true;
      window.removeEventListener("scroll", show);
      window.removeEventListener("pointerdown", show);
      window.removeEventListener("keydown", show);
    };
  }, []);

  // Other fixed controls, such as the chat launcher, sit above this height.
  useEffect(() => {
    const banner = bannerRef.current;
    if (!isVisible || !banner) return;

    const root = document.documentElement;
    const updateHeight = () => {
      root.style.setProperty('--cookie-consent-height', `${Math.ceil(banner.getBoundingClientRect().height)}px`);
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(banner);

    return () => {
      observer.disconnect();
      root.style.removeProperty('--cookie-consent-height');
    };
  }, [isVisible]);

  const savePreferences = (prefs: CookiePreferences) => {
    const data = {
      version: COOKIE_CONSENT_VERSION,
      preferences: {
        ...prefs,
        consentGiven: true,
        consentDate: new Date().toISOString(),
      },
    };
    storage.setItem(COOKIE_CONSENT_KEY, JSON.stringify(data));
    setPreferences(data.preferences);
    window.dispatchEvent(new CustomEvent('cookieConsentUpdated', { 
      detail: data.preferences 
    }));
  };

  const handleClose = (prefs: CookiePreferences) => {
    setIsClosing(true);
    setTimeout(() => {
      savePreferences(prefs);
      setIsVisible(false);
      setIsClosing(false);
    }, 150);
  };

  const handleAcceptAll = () => {
    handleClose({ essential: true, analytics: true, marketing: true, consentGiven: true });
  };

  const handleEssentialOnly = () => {
    handleClose({ essential: true, analytics: false, marketing: false, consentGiven: true });
  };

  const handleSavePreferences = () => {
    handleClose(preferences);
  };

  const toggleCategory = (category: CookieCategory) => {
    if (category === 'essential') return;
    setPreferences(prev => ({ ...prev, [category]: !prev[category] }));
  };

  if (!isVisible) return null;

  return (
    <>
      {/* Compact Banner */}
      <div
        ref={bannerRef}
        role="region"
        aria-label="Cookie choices"
        className={cn(
          "fixed bottom-0 left-0 right-0 z-50 transition-transform duration-150",
          isClosing ? "translate-y-full" : "translate-y-0"
        )}
      >
        <div className="bg-gradient-to-r from-blue-600 to-indigo-600 shadow-lg">
          <div className="max-w-7xl mx-auto px-4 py-2 sm:py-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
              {/* Text */}
              <p className="text-xs sm:text-sm text-white flex-1">
                <Cookie aria-hidden="true" className="h-3.5 sm:h-4 w-3.5 sm:w-4 inline mr-1 sm:mr-1.5 text-white" />
                We use cookies to enhance your experience.{' '}
                <a href="/legal/privacy" className="rounded-sm font-semibold text-white underline underline-offset-2 hover:text-white whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                  Read our privacy policy
                </a>
              </p>

              {/* Buttons */}
              <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setShowSettings(true)}
                  aria-label="Open cookie settings"
                  className="min-h-6 rounded-sm px-2 py-1 text-xs text-white underline underline-offset-2 whitespace-nowrap hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:text-sm"
                >
                  Settings
                </button>
                <Button
                  variant="outline"
                  size="compact"
                  onClick={handleEssentialOnly}
                  className="bg-transparent text-white border-white hover:bg-white/10 hover:text-white hover:border-white focus-visible:ring-white focus-visible:ring-offset-blue-700 sm:h-8 sm:text-sm"
                >
                  Reject
                </Button>
                <Button
                  size="compact"
                  onClick={handleAcceptAll}
                  className="bg-white text-blue-700 hover:bg-white/90 focus-visible:ring-white focus-visible:ring-offset-blue-700 sm:h-8 font-normal sm:font-medium sm:text-sm"
                >
                  Accept
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {showSettings && (
        <Suspense fallback={null}>
          <CookieSettingsDialog
            categories={COOKIE_CATEGORIES}
            isEnabled={(id) => preferences[id]}
            onToggle={toggleCategory}
            onClose={() => setShowSettings(false)}
            onSave={handleSavePreferences}
          />
        </Suspense>
      )}
    </>
  );
}

/**
 * Button to re-open cookie preferences (for footer/settings)
 */
export function CookiePreferencesButton({ className }: { className?: string }) {
  const openPreferences = () => {
    storage.removeItem(COOKIE_CONSENT_KEY);
    window.location.reload();
  };

  return (
    <button
      onClick={openPreferences}
      className={cn(
        "text-sm text-muted-foreground hover:text-blue-600 dark:hover:text-blue-400 hover:underline",
        className
      )}
    >
      Cookie Preferences
    </button>
  );
}
