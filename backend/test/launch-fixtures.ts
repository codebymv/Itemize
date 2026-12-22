/** Shared by the launch policy unit tests and the launch integration suite. Synthetic values only. */

/** Every provider credential and worker switch the readiness check looks at. */
export const readiness: Record<string, string> = {
  RESEND_API_KEY: 'synthetic', AWS_S3_BUCKET: 'synthetic', STRIPE_SECRET_KEY: 'synthetic',
  STRIPE_INVOICE_WEBHOOK_SECRET: 'synthetic', STRIPE_BILLING_WEBHOOK_SECRET: 'synthetic',
  STRIPE_PRICE_STARTER_MONTHLY: 'synthetic', GOOGLE_CLIENT_ID: 'synthetic', GOOGLE_CLIENT_SECRET: 'synthetic',
  TWILIO_ACCOUNT_SID: 'synthetic', TWILIO_AUTH_TOKEN: 'synthetic', TWILIO_PHONE_NUMBER: 'synthetic',
  FACEBOOK_APP_ID: 'synthetic', FACEBOOK_APP_SECRET: 'synthetic', OPENAI_API_KEY: 'synthetic',
  ITEMIZE_SUBSCRIPTION_BILLING_ENABLED: 'true', ESTIMATE_EMAIL_DELIVERY_SCHEDULER_ENABLED: 'true',
  INVOICE_EMAIL_RECOVERY_ENABLED: 'true', INVOICE_NEST_JOBS_ENABLED: 'true', WORKFLOW_NEST_SCHEDULER_ENABLED: 'true',
  CALENDAR_SYNC_NEST_JOBS_ENABLED: 'true', SIGNATURE_JOBS_SCHEDULER_ENABLED: 'true',
  CAMPAIGN_DELIVERY_SCHEDULER_ENABLED: 'true', MESSAGE_DELIVERY_SCHEDULER_ENABLED: 'true',
  REPUTATION_REQUEST_DELIVERY_SCHEDULER_ENABLED: 'true', SOCIAL_MESSAGE_DELIVERY_SCHEDULER_ENABLED: 'true',
  REALTIME_HOST_NESTJS_ENABLED: 'true', GLEAM_PAIRING_ENABLED: 'true',
};

/** The values recorded for launch: open registration and the narrow default set. */
export const launchValues: Record<string, string> = {
  ITEMIZE_SIGNUP_MODE: 'open',
  ITEMIZE_DEFAULT_CAPABILITIES: 'private,settings,export,crm,estimates,invoices,manualPayments',
};

export const policyKeys = [
  'ITEMIZE_SIGNUP_MODE', 'ITEMIZE_INVITE_EMAIL_SHA256', 'ITEMIZE_DEFAULT_CAPABILITIES', 'ITEMIZE_ENABLED_PILOTS',
  'ITEMIZE_SELF_SERVE_CAPABILITIES', 'ITEMIZE_DISABLED_CAPABILITIES', 'ITEMIZE_OPERATOR_AVAILABLE', 'ITEMIZE_LAUNCH_APPROVER_USER_ID',
];
