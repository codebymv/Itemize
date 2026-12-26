import { getEstimateDesk, getMoneyDesk, type EstimateDesk, type MoneyDesk } from '@/services/moneyDeskGraphql';

/** Shown before the rest of a long list is asked for, and how many more come at a time. */
export const FEW = { late: 5, open: 5, work: 5, asked: 5 };
/** One more than is shown says whether there are more. */
export const limitsFor = (few: typeof FEW) => ({
  money: { customers: Math.max(few.late, few.open) + 1, drafts: few.work + 1 },
  estimates: Math.max(few.work, few.asked) + 1,
});

/** An answer nobody came for is not used later: something may have been paid since. */
const GOOD_FOR_MS = 30_000;

interface Held<T> { question: Promise<T>; answeredAt: number | null; answer?: T }
interface Ahead { organizationId: number; userId: string; money?: Held<MoneyDesk>; estimates?: Held<EstimateDesk> }
let ahead: Ahead | null = null;

const hold = <T>(question: Promise<T>): Held<T> => {
  const held: Held<T> = { question, answeredAt: null };
  // Whoever takes it sees a refusal or a failure. When nobody does, the page has no use for the answer.
  question.then(
    (answer) => { held.answer = answer; held.answeredAt = Date.now(); },
    () => { held.answeredAt = Date.now(); },
  );
  return held;
};
const isGood = (held: Held<unknown>) => held.answeredAt === null || Date.now() - held.answeredAt < GOOD_FOR_MS;

/** Asks what the first card will ask, before the page can be drawn. The server decides who gets an answer. */
export function askAhead(organizationId: number, userId: string): void {
  if (ahead?.organizationId === organizationId && ahead.userId === userId && ahead.money && isGood(ahead.money)) return;
  const limits = limitsFor(FEW);
  ahead = { organizationId, userId, money: hold(getMoneyDesk(organizationId, limits.money)), estimates: hold(getEstimateDesk(organizationId, limits.estimates)) };
}

/** An answer asked for ahead is used once, and only by the same person in the same workspace. */
const mine = (organizationId: number, userId?: string | null) => (
  ahead?.organizationId === organizationId && ahead.userId === userId ? ahead : null
);
const take = <K extends 'money' | 'estimates'>(list: K, organizationId: number, userId?: string | null): Ahead[K] => {
  const asked = mine(organizationId, userId);
  const held = asked?.[list];
  if (asked) asked[list] = undefined;
  return held && isGood(held) ? held : undefined;
};
export const takeMoney = (organizationId: number, userId?: string | null) => take('money', organizationId, userId)?.question;
export const takeEstimates = (organizationId: number, userId?: string | null) => take('estimates', organizationId, userId)?.question;

/** What is answered already can be drawn at once. Looking doesn't use it up: `takeMoney` and `takeEstimates` do. */
export function answeredAhead(organizationId: number, userId?: string | null) {
  const asked = mine(organizationId, userId);
  const answerOf = <T>(held?: Held<T>) => (held && isGood(held) ? held.answer : undefined);
  return { money: answerOf(asked?.money), estimates: answerOf(asked?.estimates) };
}
