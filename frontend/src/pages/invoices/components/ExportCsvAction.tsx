import { Download } from 'lucide-react';
import { HeaderAction } from '@/components/layout/DesktopHeaderTools';
import { useToast } from '@/hooks/use-toast';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';

/** Saves everything behind the current search and filters, not only the page on screen. */
export function ExportCsvAction({ onExport }: { onExport: () => Promise<void> }) {
  const { toast } = useToast();
  const { pending, run } = useSingleFlightAction();
  return (
    <HeaderAction
      changes={false}
      label="Export CSV"
      icon={<Download className="h-4 w-4" />}
      prominence="secondary"
      busy={pending}
      onClick={() => void run(async () => {
        try {
          await onExport();
        } catch {
          toast({ title: 'Export failed', description: 'Nothing was saved. Please try again.', variant: 'destructive' });
        }
      })}
    />
  );
}
