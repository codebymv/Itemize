import type { ComponentProps } from 'react';

import { CardTitle } from '@/components/ui/card';

/**
 * The title of a canvas item. Activating it starts a rename, by mouse, touch or
 * keyboard. The cards still let a drag begin on it.
 */
export function CanvasCardTitle({
  title,
  onRename,
  ...props
}: { title: string; onRename: () => void } & Omit<ComponentProps<typeof CardTitle>, 'title' | 'children' | 'onClick'>) {
  return (
    <CardTitle as="h2" className="min-w-0 text-lg font-medium" {...props}>
      <button
        type="button"
        title="Rename"
        data-canvas-card-title
        className="interaction-control -mx-1 max-w-full rounded px-1 text-left [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onRename}
      >
        {title}
      </button>
    </CardTitle>
  );
}
