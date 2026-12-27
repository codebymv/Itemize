import { createContext, useContext } from 'react';

/**
 * What a control does to the workspace. `true` changes it. `'stop'` only cancels,
 * pauses, refunds or switches something off, which a workspace may still do after
 * its plan has ended.
 */
export type Changes = boolean | 'stop';

/**
 * Set inside the workspace's pages where they can't be changed: `true` for a member who
 * may only look, `'ended'` for everybody else once the plan has ended. What is marked
 * `changes` isn't drawn there. A person's own canvas and account are outside it.
 * The server refuses the change either way (read-only-member.ts, operations.ts).
 */
export const ReadOnlyArea = createContext<boolean | 'ended'>(false);

export const useReadOnlyArea = (): boolean => Boolean(useContext(ReadOnlyArea));

/** Whether a control with this mark is left out here. */
export function useLeftOut(changes: Changes): boolean {
  const area = useContext(ReadOnlyArea);
  return Boolean(changes && area) && !(changes === 'stop' && area === 'ended');
}
