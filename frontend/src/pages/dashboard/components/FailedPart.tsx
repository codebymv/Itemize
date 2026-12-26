import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/feedback/ErrorState';

/** A card, or a part of one, that did not load. The filled button stays with the card's own main action. */
export function FailedPart({ title, onRetry }: { title: string; onRetry: () => void }) {
  return <ErrorState kind="inline" title={title} description="" action={<Button type="button" variant="outline" onClick={onRetry}>Try again</Button>} />;
}
