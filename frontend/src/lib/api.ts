import axios, { AxiosHeaders, AxiosError } from 'axios';
import { NoAnswerError } from './connection';
import { getUserFriendlyError } from './error-messages';
import { loginReturnUrl } from './loginReturn';
import {
  type RetryConfig,
  shouldRetryTransport,
} from './transportRetryPolicy';

type UserFriendlyAxiosError = AxiosError & {
  userFriendlyError?: ReturnType<typeof getUserFriendlyError>;
};

// Create a list of blocked endpoint patterns that shouldn't be called
const BLOCKED_ENDPOINTS = [
  '/api/credits/recent-expirations',
  '/api/subscription/tier-info'
];

// Get API URL from environment variable or fall back to localhost
const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

// Production URL for the backend (override via env)
const PRODUCTION_URL = import.meta.env.VITE_PRODUCTION_API_URL || API_BASE_URL;
const PRODUCTION_DOMAIN = import.meta.env.VITE_PRODUCTION_DOMAIN;

// Retry configuration
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY = 1000; // 1 second

/**
 * Calculate delay with exponential backoff and jitter
 */
const getRetryDelay = (retryCount: number): number => {
  // Exponential backoff: 1s, 2s, 4s, etc.
  const exponentialDelay = INITIAL_RETRY_DELAY * Math.pow(2, retryCount);
  // Add random jitter (0-500ms) to prevent thundering herd
  const jitter = Math.random() * 500;
  return exponentialDelay + jitter;
};

// Create axios instance with dynamic baseURL
const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true, // Still send cookies as fallback
  timeout: 30000, // 30 second timeout
});

const LOGGED_OUT_KEY = 'itemize_logged_out';
const CSRF_HEADER = 'X-CSRF-Token';

let sessionExpiringTimeoutId: ReturnType<typeof setTimeout> | null = null;
let csrfToken: string | null = null;
let csrfRequest: Promise<string> | null = null;

function clearSessionExpiringTimer(): void {
  if (sessionExpiringTimeoutId !== null) {
    clearTimeout(sessionExpiringTimeoutId);
    sessionExpiringTimeoutId = null;
  }
}

function scheduleSessionExpiringWarning(): void {
  clearSessionExpiringTimer();
  const msUntilWarning = 13 * 60 * 1000;
  sessionExpiringTimeoutId = setTimeout(() => {
    sessionExpiringTimeoutId = null;
    if (typeof window !== 'undefined' && !isLoggedOut()) {
      window.dispatchEvent(new CustomEvent('auth:session-expiring'));
    }
  }, msUntilWarning);
}

// Cookie-only auth: tokens are httpOnly cookies and are intentionally unreadable.
export const getAuthToken = (): string | null => {
  return null;
};

export const getRefreshToken = (): string | null => {
  return null;
};

export const isLoggedOut = (): boolean => {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(LOGGED_OUT_KEY) === '1';
};

/** True when local/session storage suggests a prior authenticated session. */
export const hasSessionHint = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return !!(
      window.localStorage.getItem('itemize_user') ||
      window.localStorage.getItem('itemize_expiry') ||
      window.sessionStorage?.getItem('itemize_user') ||
      window.sessionStorage?.getItem('itemize_expiry')
    );
  } catch {
    return false;
  }
};

export const setLoggedOut = (loggedOut: boolean): void => {
  if (typeof window === 'undefined') return;
  if (loggedOut) {
    window.localStorage.setItem(LOGGED_OUT_KEY, '1');
  } else {
    window.localStorage.removeItem(LOGGED_OUT_KEY);
  }
};

export const setAuthToken = (token: string | null): void => {
  if (!token) {
    clearSessionExpiringTimer();
    stopRefreshResetInterval();
    return;
  }
  scheduleSessionExpiringWarning();
};

export const setRefreshToken = (token: string | null): void => {
  void token;
};

let authenticatedSessionGeneration = 0;
export const markAuthenticatedSession = (): void => {
  authenticatedSessionGeneration++;
  setLoggedOut(false);
  scheduleSessionExpiringWarning();
};

export const clearAuthenticatedSession = (): void => {
  clearSessionExpiringTimer();
  stopRefreshResetInterval();
  csrfToken = null;
  csrfRequest = null;
};

const isMutatingMethod = (method?: string) => {
  const normalized = method?.toUpperCase();
  return normalized === 'POST' || normalized === 'PUT' || normalized === 'PATCH' || normalized === 'DELETE';
};

export const fetchCsrfToken = async (): Promise<string> => {
  if (csrfToken) return csrfToken;
  if (csrfRequest) return csrfRequest;

  csrfRequest = (async () => {
    const baseURL = getApiUrl();
    const graphqlUrl = import.meta.env.VITE_GRAPHQL_URL?.trim()
      || `${baseURL.replace(/\/$/, '')}/graphql`;
    const response = await fetch(graphqlUrl, {
      method: 'POST',
      credentials: 'include',
      signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: 'query CsrfToken { csrfToken { token } }',
        variables: {},
      }),
    });
    const payload = await response.json() as {
      data?: { csrfToken?: { token?: string } };
      errors?: Array<{ message?: string }>;
    };
    const token = payload.data?.csrfToken?.token;
    if (!response.ok || !token) {
      throw new Error(payload.errors?.[0]?.message || 'CSRF token not returned by GraphQL service');
    }
    return token;
  })().then((token) => {
    csrfToken = token;
    return token;
  }).finally(() => {
    csrfRequest = null;
  });

  return csrfRequest;
};

// Add a request interceptor to handle dynamic baseURL, blocked endpoints, and authentication
api.interceptors.request.use(
  async (config) => {
    // Update baseURL based on current hostname
    const isProductionDomain = PRODUCTION_DOMAIN
      ? window.location.hostname === PRODUCTION_DOMAIN
      : false;
    config.baseURL = isProductionDomain ? PRODUCTION_URL : API_BASE_URL;

    // Check if the request URL matches any blocked endpoint
    const requestPath = config.url || '';
    const isBlocked = BLOCKED_ENDPOINTS.some(endpoint => 
      requestPath.includes(endpoint)
    );

    // If this is a blocked endpoint, cancel the request
    if (isBlocked) {
      const cancelToken = axios.CancelToken;
      const source = cancelToken.source();
      config.cancelToken = source.token;
      source.cancel(`Request to ${requestPath} was blocked by interceptor`);
    }

    if (isMutatingMethod(config.method) && config.publicRequest !== true) {
      const token = await fetchCsrfToken();
      if (!config.headers) {
        config.headers = new AxiosHeaders();
      }
      config.headers.set(CSRF_HEADER, token);
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Track token refresh attempts to prevent infinite loops
let refreshAttempts = 0;
const MAX_REFRESH_ATTEMPTS = 3;
const REFRESH_ATTEMPT_RESET_TIME = 60000; // 1 minute
let sessionRefreshPromise: Promise<void> | null = null;

const expireAuthenticatedSession = (): void => {
  clearAuthenticatedSession();
  if (typeof window === 'undefined') return;

  window.sessionStorage?.removeItem('itemize_user');
  window.sessionStorage?.removeItem('itemize_expiry');
  if (!window.location.pathname.includes('/login')) {
    const destination = window.location.pathname + window.location.search + window.location.hash;
    const generation = authenticatedSessionGeneration;
    window.dispatchEvent(new CustomEvent('auth:session-expired'));
    setTimeout(() => {
      if (authenticatedSessionGeneration === generation && window.location.pathname + window.location.search + window.location.hash === destination) {
        window.location.href = loginReturnUrl(destination, true);
      }
    }, 2000);
  }
};

const noAnswer = (cause: unknown): never => { throw new NoAnswerError(cause); };

/** Rejects with NoAnswerError, and leaves the session alone, when the server never really answered. */
export const refreshAuthenticatedSession = (
  baseURL = getApiUrl(),
): Promise<void> => {
  if (sessionRefreshPromise) return sessionRefreshPromise;
  if (refreshAttempts >= MAX_REFRESH_ATTEMPTS) {
    expireAuthenticatedSession();
    return Promise.reject(new Error('Maximum session refresh attempts reached'));
  }

  refreshAttempts++;
  sessionRefreshPromise = (async () => {
    console.log('[Auth] Attempting token refresh...');
    const csrf = await fetchCsrfToken().catch(noAnswer);
    const configuredGraphqlUrl = import.meta.env.VITE_GRAPHQL_URL?.trim();
    const graphqlUrl = configuredGraphqlUrl || `${baseURL.replace(/\/$/, '')}/graphql`;
    const response = await fetch(graphqlUrl, {
      method: 'POST',
      credentials: 'include',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'content-type': 'application/json',
        [CSRF_HEADER]: csrf,
      },
      body: JSON.stringify({
        query: 'mutation RefreshSession { refreshSession { success } }',
        variables: {},
      }),
    }).catch(noAnswer);
    const payload = await response.json().catch(noAnswer) as {
      data?: { refreshSession?: { success?: boolean } };
      errors?: Array<{ message?: string; extensions?: { code?: string } }>;
    };
    if (
      response.status >= 500
      || response.status === 429
      || payload.errors?.[0]?.extensions?.code === 'INTERNAL_SERVER_ERROR'
    ) throw new NoAnswerError();
    const success = response.ok && payload.data?.refreshSession?.success === true;
    if (!success && payload.errors?.[0]?.message) {
      throw new Error(payload.errors[0].message);
    }

    if (!success) {
      throw new Error('Refresh endpoint did not confirm success');
    }

    console.log('[Auth] Token refreshed successfully');
    markAuthenticatedSession();
    refreshAttempts = 0;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('auth:session-refreshed'));
    }
  })()
    .catch((error) => {
      // Only a refusal ends the session. Signing out also leaves the page and what was typed on it.
      if (error instanceof NoAnswerError) refreshAttempts = Math.max(0, refreshAttempts - 1);
      else expireAuthenticatedSession();
      throw error;
    })
    .finally(() => {
      sessionRefreshPromise = null;
    });

  return sessionRefreshPromise;
};

// Interval ID for cleanup
let refreshResetIntervalId: ReturnType<typeof setInterval> | null = null;

// Reset refresh attempts counter periodically (cleanup on logout)
const startRefreshResetInterval = () => {
  if (refreshResetIntervalId) {
    clearInterval(refreshResetIntervalId);
  }
  refreshResetIntervalId = setInterval(() => {
    refreshAttempts = 0;
  }, REFRESH_ATTEMPT_RESET_TIME);
};

const stopRefreshResetInterval = () => {
  if (refreshResetIntervalId) {
    clearInterval(refreshResetIntervalId);
    refreshResetIntervalId = null;
  }
};

// Start the interval
startRefreshResetInterval();

// Add a response interceptor for error handling and retry logic
api.interceptors.response.use(
  (response) => {
    const payload = response.data;
    if (payload && typeof payload === 'object' && 'data' in payload && 'success' in payload) {
      response.data = payload.data;
    }
    return response;
  },
  async (error: AxiosError) => {
    const config = error.config as RetryConfig | undefined;
    
    // Transform error to user-friendly message
    const userError = getUserFriendlyError(error);
    (error as UserFriendlyAxiosError).userFriendlyError = userError;
    
    // Handle 401 unauthorized - attempt token refresh
    if (error.response?.status === 401 && config) {
      if (config.publicRequest === true) {
        return Promise.reject(error);
      }
      // Guests / marketing: never attempt a session refresh.
      if (isLoggedOut() || !hasSessionHint()) {
        return Promise.reject(error);
      }
      // Prevent infinite refresh loops
      if (refreshAttempts >= MAX_REFRESH_ATTEMPTS) {
        console.error('[Auth] Max refresh attempts reached, forcing logout');
        expireAuthenticatedSession();
        return Promise.reject(error);
      }

      try {
        await refreshAuthenticatedSession(config.baseURL);
        return api(config);
      } catch (refreshError: unknown) {
        const status = refreshError && typeof refreshError === 'object'
          ? (refreshError as { response?: { status?: number } }).response?.status
          : undefined;
        const message = refreshError instanceof Error ? refreshError.message : 'Token refresh failed';
        if (status === 401) {
          console.log('[Auth] Automatic session refresh completed (no active session)');
        } else {
          console.error('[Auth] Token refresh failed:', message);
        }
        
        return Promise.reject(error);
      }
    }

    // Handle retry logic for other errors
    if (config && shouldRetryTransport(error, config, MAX_RETRIES)) {
      config.__retryCount = (config.__retryCount || 0) + 1;
      
      const delay = getRetryDelay(config.__retryCount - 1);
      
      // Log retry attempt in development
      if (import.meta.env.DEV) {
        console.log(
          `[API Retry] Attempt ${config.__retryCount}/${MAX_RETRIES} for ${config.method?.toUpperCase()} ${config.url} after ${Math.round(delay)}ms`
        );
      }

      // Wait before retrying
      await new Promise(resolve => setTimeout(resolve, delay));
      
      // Retry the request
      return api(config);
    }

    return Promise.reject(error);
  }
);

// Export a function to get the current API URL
export const getApiUrl = () => {
  const isProductionDomain = PRODUCTION_DOMAIN
    ? window.location.hostname === PRODUCTION_DOMAIN
    : false;
  return isProductionDomain ? PRODUCTION_URL : API_BASE_URL;
};

/**
 * Resolve an asset URL (like logo_url) to a full URL.
 * Handles both relative paths (/uploads/...) and legacy absolute URLs.
 * A business logo is read through the API, so its storage can stay private.
 */
const STORED_LOGO = /^(?:https:\/\/[a-z0-9.-]+\.s3\.[a-z0-9-]+\.amazonaws\.com\/logos|\/uploads\/logos)\/(logo-[A-Za-z0-9_-]+\.(?:png|jpg|gif|webp))$/;

export const getAssetUrl = (url: string | null | undefined): string => {
  if (!url) return '';

  const logo = STORED_LOGO.exec(url);
  if (logo) return `${getApiUrl()}/api/invoices/logos/${logo[1]}`;

  // If it's already an absolute URL, check if it needs fixing for production
  if (url.startsWith('http://') || url.startsWith('https://')) {
    // If it's a localhost URL and we're in production, fix it
    if (url.includes('localhost:') && PRODUCTION_DOMAIN && window.location.hostname === PRODUCTION_DOMAIN) {
      // Extract the path portion and prepend production URL
      const pathMatch = url.match(/\/uploads\/.*/);
      if (pathMatch) {
        return `${PRODUCTION_URL}${pathMatch[0]}`;
      }
    }
    return url;
  }
  
  // For relative paths, prepend the API base URL
  if (url.startsWith('/')) {
    return `${getApiUrl()}${url}`;
  }
  
  return url;
};

export default api;
