import { useNavigate } from 'react-router-dom';
import { ArrowRight, CreditCard, FileText, LayoutDashboard, LucideIcon, Map, Receipt, Users } from 'lucide-react';
import { useAuthState } from '@/contexts/AuthContext';
import { useLaunch } from '@/contexts/launch-access';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { PageLayout } from '@/components/layout/PageLayout';
import { GetStartedCard } from '@/components/GetStartedCard';

const CLIENT_WORK: { title: string; description: string; icon: LucideIcon; href: string }[] = [
    { title: 'Clients', description: 'Keep each client and their details in one place', icon: Users, href: '/contacts' },
    { title: 'Estimates', description: 'Price the work and record the approval', icon: FileText, href: '/estimates' },
    { title: 'Invoices', description: 'Bill for the work and download a PDF', icon: Receipt, href: '/invoices' },
    { title: 'Payments', description: 'Record what you have been paid', icon: CreditCard, href: '/invoices/payments' },
    { title: 'Workspace', description: 'Capture lists and notes for the job', icon: Map, href: '/canvas' },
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
            <div className="@container mb-8">
              <div className="@[44rem]:flex @[44rem]:items-center @[44rem]:justify-between @[44rem]:gap-6">
                <h2 className="mb-2 text-2xl font-light tracking-tight @[44rem]:mb-0">
                    Welcome back, <span className="font-medium">{firstName}</span>
                </h2>
                <p className="text-muted-foreground @[44rem]:shrink-0 @[44rem]:text-right">Pick up your client work where you left it</p>
              </div>
            </div>

            <GetStartedCard />

            <div className="mb-8">
                <h2 className="text-lg font-medium mb-4">Client work</h2>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {cards.map((card) => (
                        <Card surface="inset" interactive key={card.href} className="group">
                            <button type="button" className="w-full rounded-lg text-left focus-visible:outline-none" onClick={() => navigate(card.href)}>
                                <CardHeader className="pb-3">
                                    <div className="flex items-center justify-between gap-3">
                                        <div className="flex min-w-0 items-center gap-3">
                                            <div className="p-2 rounded-lg bg-theme-tint">
                                                <card.icon className="h-4 w-4 text-icon-accent" />
                                            </div>
                                            <div className="min-w-0">
                                                <CardTitle className="text-sm">{card.title}</CardTitle>
                                                <p className="mt-1 text-xs text-muted-foreground">{card.description}</p>
                                            </div>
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
