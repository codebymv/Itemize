import { type Plan } from '@/lib/subscription';
import { type LaunchAccess } from '@/contexts/launch-access';

/** Everything each plan includes for a workspace that is offered every tool. */
export const PLAN_FEATURES: Record<Plan, string[]> = {
    free: [
        'Full Workspace: lists, notes, whiteboards, and canvas',
        'Organize, share, and keep work in one place',
        'Own 1 organization',
        '1 team member',
        'Upgrade when you need CRM and billing',
    ],
    starter: [
        'Full Workspace included',
        'Own up to 3 organizations',
        '5,000 contacts and 3 calendars',
        'Invoices and 25 documents first sent for signature per UTC month',
        'Email estimates and invoices to clients',
        '5 workflows, 10 forms and 10 pages',
        '3 seats per organization',
        '1,000 metered emails per month',
    ],
    unlimited: [
        'Everything in Solo',
        'Own unlimited organizations',
        'No monthly cap on signature documents',
        '25,000 contacts and 10 seats per organization',
        '25 workflows, 50 forms and 50 pages',
        '10,000 metered emails per month',
    ],
    pro: [
        'Everything in Studio',
        'Legacy agency features',
        'Not offered to new buyers',
    ],
};

const EMAILS = ['estimateDelivery', 'invoiceDelivery', 'messaging', 'campaigns', 'workflows'];

// What a line promises, for a signed-in workspace that is not offered every tool.
// A line is dropped when the plan comes with none of `any`. It is kept when the plan comes with all of `needs`,
// and `otherwise` replaces it when it does not.
const FEATURE_TOOLS: Record<string, { needs?: string[]; any?: string[]; otherwise?: string }> = {
    'Full Workspace: lists, notes, whiteboards, and canvas': { needs: ['workspaceExtras'], otherwise: 'Workspace: lists, notes, and canvas' },
    'Organize, share, and keep work in one place': { needs: ['sharing'], otherwise: 'Organize and keep work in one place' },
    'Full Workspace included': { needs: ['workspaceExtras'], otherwise: 'Workspace included' },
    '5,000 contacts and 3 calendars': { needs: ['booking'], otherwise: '5,000 contacts' },
    'Invoices and 25 documents first sent for signature per UTC month': { needs: ['signatures'], otherwise: 'Estimates and invoices' },
    'Email estimates and invoices to clients': { needs: ['estimateDelivery', 'invoiceDelivery'] },
    '5 workflows, 10 forms and 10 pages': { needs: ['workflows', 'forms', 'pages'] },
    '3 seats per organization': { needs: ['team'] },
    '1,000 metered emails per month': { any: EMAILS, needs: ['campaigns'], otherwise: '1,000 client emails per month' },
    'No monthly cap on signature documents': { needs: ['signatures'] },
    '25,000 contacts and 10 seats per organization': { needs: ['team'], otherwise: '25,000 contacts' },
    '25 workflows, 50 forms and 50 pages': { needs: ['workflows', 'forms', 'pages'] },
    '10,000 metered emails per month': { any: EMAILS, needs: ['campaigns'], otherwise: '10,000 client emails per month' },
};

/** The lines that are true for this workspace once it is on `plan`. */
export const offeredFeatures = (plan: Plan, access: Pick<LaunchAccess, 'sold'>): string[] => {
    const sold = (name: string) => access.sold(name, plan === 'unlimited' || plan === 'pro' ? 'unlimited' : 'starter');
    return PLAN_FEATURES[plan].flatMap((feature) => {
        const tools = FEATURE_TOOLS[feature];
        if (tools?.any && !tools.any.some(sold)) return [];
        if ((tools?.needs ?? []).every(sold)) return [feature];
        return tools?.otherwise ? [tools.otherwise] : [];
    });
};
