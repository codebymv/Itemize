import { createContext, useContext } from 'react';

/**
 * True inside the workspace's pages for a member who may only look. There, whatever is
 * marked `changes` isn't drawn. A person's own canvas and account are outside it.
 * The server refuses the change either way (read-only-member.ts).
 */
export const ReadOnlyArea = createContext(false);

export const useReadOnlyArea = (): boolean => useContext(ReadOnlyArea);
