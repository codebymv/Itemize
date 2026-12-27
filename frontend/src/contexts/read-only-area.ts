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

const isLeftOut = (area: boolean | 'ended', changes: Changes): boolean =>
  Boolean(changes && area) && !(changes === 'stop' && area === 'ended');

/** Whether a control with this mark is left out here. */
export const useLeftOut = (changes: Changes): boolean => isLeftOut(useContext(ReadOnlyArea), changes);

/** The same question for a group that has to know how many of its controls are drawn. */
export function useIsLeftOut(): (changes: Changes) => boolean {
  const area = useContext(ReadOnlyArea);
  return (changes) => isLeftOut(area, changes);
}

/**
 * Around the fields of a record: what "Save" would keep. `PageLayout record` sets it. A search,
 * a filter or a choice of what to look at isn't one of them.
 */
export const RecordFields = createContext(false);

/** Whether a field can only be read here, because nothing put into it could be saved. */
export function useLockedField(changes: Changes = true): boolean {
  const leftOut = useLeftOut(changes);
  return useContext(RecordFields) && leftOut;
}
