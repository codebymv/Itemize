import { ResponsiveMoneyValue } from '@/components/ui/responsive-value';
import type { SummaryRow } from '../hooks/useDocumentList';

export function documentSummary(rows: SummaryRow[], status: string, noun: string) {
    const groups = rows.filter(row => row.status === status);
    const count = groups.reduce((sum, row) => sum + row.count, 0);
    return {
        value: groups.length === 0 ? '0' : (
            <span className="flex flex-col">
                {groups.map(({ amount, currency }) => (
                    <span key={currency}>
                        <ResponsiveMoneyValue amount={Number(amount)} currency={currency} locale="en-US" />
                        {(groups.length > 1 || currency !== 'USD') && ` ${currency}`}
                    </span>
                ))}
            </span>
        ),
        description: `${count} ${noun}${count === 1 ? '' : 's'}`,
    };
}
