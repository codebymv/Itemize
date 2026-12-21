let pending = 0;

/** True while an import that the page can live without is loading. */
export function isOptionalImportPending(): boolean {
  return pending > 0;
}

/**
 * Loads a module the page works without, such as error reporting. A privacy
 * extension or a flaky network can block it, and that must not reload the page
 * the way a missing route chunk does.
 */
export async function importOptional<T>(load: () => Promise<T>): Promise<T | undefined> {
  pending += 1;
  try {
    return await load();
  } catch {
    return undefined;
  } finally {
    pending -= 1;
  }
}
