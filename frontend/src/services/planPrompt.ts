/**
 * Lets any page, and the transport layer, ask the application shell to explain
 * why something was refused. The shell shows one dialog for all of them.
 *
 * `changes`  the server refused a change because the trial or plan has ended.
 * `email`    emailing clients starts with a paid plan, and there is none yet.
 * `viewer`   no plan is missing: this member may only look at the workspace.
 */
export type PlanPromptReason = 'changes' | 'email' | 'viewer';

const EVENT = 'itemize:plan-prompt';

export const requestPlanPrompt = (reason: PlanPromptReason): void => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<PlanPromptReason>(EVENT, { detail: reason }));
};

export const onPlanPrompt = (listener: (reason: PlanPromptReason) => void): (() => void) => {
  const handle = (event: Event) => listener((event as CustomEvent<PlanPromptReason>).detail);
  window.addEventListener(EVENT, handle);
  return () => window.removeEventListener(EVENT, handle);
};
