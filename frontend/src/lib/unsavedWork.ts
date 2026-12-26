const checks = new Set<() => boolean>();

/** Registers something that a reload would lose. Returns the function that ends the registration. */
export function trackUnsavedWork(check: () => boolean): () => void {
  checks.add(check);
  return () => { checks.delete(check); };
}

export const hasUnsavedWork = (): boolean => [...checks].some((check) => check());
