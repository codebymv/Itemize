import { useNavigate } from 'react-router-dom';
import { ArrowRight, CreditCard, FileText, LayoutDashboard, LucideIcon, Map, Receipt, Users } from 'lucide-react';
import { useAuthState } from '@/contexts/AuthContext';
import { useLaunch } from '@/contexts/launch-access';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { PageLayout } from '@/components/layout/PageLayout';
import { GetStartedCard } from '@/components/onboarding/GetStartedCard';

const CLIENT_WORK: { title: string; icon: LucideIcon; href: string }[] = [
    { title: 'Clients', icon: Users, href: '/contacts' },
    { title: 'Estimates', icon: FileText, href: '/estimates' },
    { title: 'Invoices', icon: Receipt, href: '/invoices' },
    { title: 'Payments', icon: CreditCard, href: '/invoices/payments' },
    { title: 'Workspace', icon: Map, href: '/canvas' },
];

/** The dashboard for a workspace without reporting: the way into client work, and the first steps. */
export function WorkspaceDashboard() {
    const { currentUser } = useAuthState();
    const navigate = useNavigate();
    const access = useLaunch();
    const firstName = currentUser?.name?.split(' ')[0] || 'there';
    const cards = CLIENT_WORK.filter((card) => access.allows(card.href));

    return (
        <PageLayout
            title="DASHBOARD"
            icon={<LayoutDashboard className="h-5 w-5 text-icon-accent flex-shrink-0" />}
        >
            <h2 className="mb-8 text-2xl tracking-tight">
                Welcome back, <span className="font-medium">{firstName}</span>
            </h2>

            <GetStartedCard />

            <div className="mb-8">
                <h2 className="text-base font-semibold mb-4">Client work</h2>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {cards.map((card) => (
                        <Card surface="inset" interactive key={card.href} className="group">
                            <button type="button" className="w-full rounded-lg text-left focus-visible:outline-none" onClick={() => navigate(card.href)}>
                                <CardHeader>
                                    <div className="flex items-center justify-between gap-3">
                                        <div className="flex min-w-0 items-center gap-3">
                                            <div className="p-2 rounded-lg bg-theme-tint">
                                                <card.icon className="h-4 w-4 text-icon-accent" />
                                            </div>
                                            <CardTitle size="sm">{card.title}</CardTitle>
                                        </div>
                                        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-icon-accent group-focus-within:text-icon-accent" />
                                    </div>
                                </CardHeader>
                            </button>
                        </Card>
                    ))}
                </div>
            </div>
        </PageLayout>
    );
}

export default WorkspaceDashboard;
