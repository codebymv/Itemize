import type { ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { HeaderActionLabel } from '@/components/layout/DesktopHeaderTools';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useReadOnlyArea } from '@/contexts/read-only-area';

/** The "More" menu in the top bar of an estimate or an invoice. */
export function RecordMenu({ label, changes = false, children }: {
    label: string;
    /** Whoever may only look finds all that is left of it on the page itself. */
    changes?: boolean;
    children: ReactNode;
}) {
    const readOnly = useReadOnlyArea();
    if (changes && readOnly) return null;
    return (
        <DropdownMenu>
            <Tooltip>
                <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                        <Button size="header" variant="outline" aria-label={label}>
                            <MoreHorizontal className="h-4 w-4" />
                            <HeaderActionLabel>More</HeaderActionLabel>
                        </Button>
                    </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end">{children}</DropdownMenuContent>
        </DropdownMenu>
    );
}
