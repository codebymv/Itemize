import type { ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { HeaderActionLabel } from '@/components/layout/DesktopHeaderTools';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useLeftOut, type Changes } from '@/contexts/read-only-area';

/** The "More" menu in the top bar of an estimate or an invoice. */
export function RecordMenu({ label, changes = false, children }: {
    label: string;
    /** Where nothing in it can be done, all that is left of it is on the page itself. */
    changes?: Changes;
    children: ReactNode;
}) {
    if (useLeftOut(changes)) return null;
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
