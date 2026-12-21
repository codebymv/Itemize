import { Button } from '@/components/ui/button';

type Props = {
    label: string;
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    onChange: (page: number) => void;
};

export function LedgerPagination({ label, page, pageSize, total, totalPages, onChange }: Props) {
    if (totalPages < 2) return null;
    return (
        <nav aria-label={`${label} pages`} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground" aria-live="polite">
                Showing {(page - 1) * pageSize + 1} to {Math.min(page * pageSize, total)} of {total} {label}
            </p>
            <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => onChange(page - 1)} disabled={page <= 1}>
                    Previous
                </Button>
                <Button variant="outline" size="sm" onClick={() => onChange(page + 1)} disabled={page >= totalPages}>
                    Next
                </Button>
            </div>
        </nav>
    );
}
