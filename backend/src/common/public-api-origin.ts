/** Where a link in an email or on another site reaches this API. */
export const publicApiOrigin = (environment: NodeJS.ProcessEnv = process.env): string => {
  const production = environment.NODE_ENV === 'production';
  const fallback = production ? 'https://api.itemize.cloud' : `http://localhost:${environment.PORT || '3100'}`;
  try {
    const configured = new URL(
      environment.PUBLIC_API_URL || environment.BACKEND_URL || environment.API_URL || fallback,
    );
    return configured.protocol === 'https:' || (!production && configured.protocol === 'http:')
      ? configured.origin : fallback;
  } catch {
    return fallback;
  }
};
