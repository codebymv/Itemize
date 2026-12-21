import { AxiosError } from 'axios';
import { AVAILABLE_PLANS_PATH } from './settingsNavigation';

export type ErrorType = 'network' | 'timeout' | 'server' | 'client' | 'unknown';

export interface UserError {
  title: string;
  message: string;
  type: ErrorType;
  action?: string;
  /** For plan-limit 403: link to the plan comparison */
  upgradeUrl?: string;
}

type ErrorResponseData = {
  message?: string;
  code?: string;
  error?: string | { message?: string; code?: string; details?: { remaining?: number } };
  details?: { remaining?: number };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

const extractPayloadMessage = (payload: unknown): string | undefined => {
  if (typeof payload === 'string') {
    const message = payload.trim();
    return message || undefined;
  }

  if (!isRecord(payload)) return undefined;

  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message;
  }

  if (typeof payload.error === 'string' && payload.error.trim()) {
    return payload.error;
  }

  if (isRecord(payload.error)) {
    return extractPayloadMessage(payload.error);
  }

  if (isRecord(payload.data)) {
    return extractPayloadMessage(payload.data);
  }

  return undefined;
};

export function getApiErrorMessage(error: unknown, fallback: string): string {
  const responsePayload = isRecord(error) && isRecord(error.response)
    ? error.response.data
    : undefined;
  const responseMessage = extractPayloadMessage(responsePayload);
  if (responseMessage) return responseMessage;

  const friendlyMessage = isRecord(error) && isRecord(error.userFriendlyError)
    ? error.userFriendlyError.message
    : undefined;
  if (typeof friendlyMessage === 'string' && friendlyMessage.trim()) {
    return friendlyMessage;
  }

  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  return fallback;
}

export function getUserFriendlyError(error: unknown): UserError {
  if (!(error instanceof AxiosError)) {
    return {
      title: 'Unexpected error',
      message: 'Something unexpected happened. Please try again.',
      type: 'unknown',
    };
  }

  // Network errors
  if (error.code === 'ECONNREFUSED') {
    return {
      title: 'Cannot connect',
      message: 'We cannot reach the server. Please check your internet connection and try again.',
      type: 'network',
      action: 'Check your internet connection',
    };
  }

  if (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED') {
    return {
      title: 'Connection timed out',
      message: 'The connection took too long. Please try again.',
      type: 'timeout',
      action: 'Refresh the page and try again',
    };
  }

  // HTTP errors
  if (error.response) {
    const status = error.response.status;
    const responseData = error.response.data as ErrorResponseData;

    // Server returned user-friendly message
    if (typeof responseData?.message === 'string' && responseData.message) {
      return {
        title: status === 500 ? 'Server error' : 'Error',
        message: responseData.message,
        type: status === 500 ? 'server' : 'client',
        action: status === 401 ? 'Please log in again' : undefined,
      };
    }

    // 401 Unauthorized
    if (status === 401) {
      return {
        title: 'Session expired',
        message: 'Your session has expired. Please log in again.',
        type: 'client',
        action: 'Log in to continue',
      };
    }

    // 403 Forbidden
    if (status === 403) {
      const code = responseData?.code || (typeof responseData?.error === 'object' ? responseData.error.code : undefined);
      const isPlanLimit = code === 'PLAN_LIMIT_REACHED' || code === 'PLAN_LIMIT';
      if (isPlanLimit) {
        return {
          title: 'Plan limit reached',
          message: typeof responseData?.error === 'string' ? responseData.error : "You've reached the limit for your current plan. Upgrade to add more.",
          type: 'client',
          action: 'Upgrade your plan',
          upgradeUrl: AVAILABLE_PLANS_PATH,
        };
      }
      return {
        title: 'Access denied',
        message: 'You do not have permission to access this resource.',
        type: 'client',
        action: 'Contact your administrator',
      };
    }

    // 404 Not Found
    if (status === 404) {
      return {
        title: 'Not found',
        message: 'The resource you requested could not be found.',
        type: 'client',
        action: 'Check the URL and try again',
      };
    }

    // 429 Too Many Requests
    if (status === 429) {
      const details = (typeof responseData?.error === 'object' ? responseData.error.details : undefined) || responseData?.details;
      const remaining = details?.remaining;
      const message =
        typeof remaining === 'number'
          ? `You're making too many requests. You can try again in a few minutes. ${remaining} remaining this period.`
          : 'You are making too many requests. Please wait a moment and try again.';
      return {
        title: 'Too many requests',
        message,
        type: 'client',
        action: 'Wait a moment, then try again',
      };
    }

    // 500 Server Error
    if (status >= 500) {
      return {
        title: 'Server error',
        message: 'Something went wrong on our end. We\'re working to fix it.',
        type: 'server',
        action: 'Please try again later',
      };
    }

    // 4xx Client errors
    if (status >= 400) {
      const responseMessage = extractPayloadMessage(responseData);
      return {
        title: 'Request failed',
        message: responseMessage || 'Something went wrong with your request. Please try again.',
        type: 'client',
      };
    }
  }

  // Generic fallback
  return {
    title: 'Something went wrong',
    message: 'An unexpected error occurred. Please try again.',
    type: 'unknown',
  };
}

export function getErrorTitle(error: UserError): string {
  return error.title;
}

export function getErrorMessage(error: UserError): string {
  return error.message;
}
