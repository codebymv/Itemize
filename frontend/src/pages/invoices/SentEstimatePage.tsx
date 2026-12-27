import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Download, FileText, RefreshCw, Send } from 'lucide-react';
import { PageLayout } from '@/components/layout/PageLayout';
import { ShellBackButton } from '@/components/layout/ShellBackButton';
import { Button } from '@/components/ui/button';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useReadOnlyArea } from '@/contexts/read-only-area';
import { useSubscriptionState } from '@/contexts/SubscriptionContext';
import { useToast } from '@/hooks/use-toast';
import { useClientEmail } from '@/hooks/useClientEmail';
import { useOrganization } from '@/hooks/useOrganization';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { downloadDocumentPdf } from '@/services/documentPdf';
import { convertEstimateToInvoice, recordManualEstimateApproval, type Estimate } from '@/services/estimatesApi';
import type { WorkspaceReferenceSource } from '@/services/salesDocumentEditorGraphql';
import { EstimateRecord } from './components/EstimateRecord';
import { RecordMenu } from './components/RecordMenu';
import { ReferencedIn } from './components/ReferencedIn';
import { useEstimateSending } from './hooks/useEstimateSending';
import { copyPath } from './utils/documentCopy';
import { emailTrouble, ranOut } from './utils/estimateState';

interface Action { label: string; onClick: () => void }

/** An estimate the customer has. Its terms are fixed, so it is read here and changed in a copy. */
export function SentEstimatePage({ estimate, referencedBy, onChanged }: {
    estimate: Estimate;
    referencedBy?: WorkspaceReferenceSource[];
    /** Something was sent or written down, and the page has to be read again. */
    onChanged: () => Promise<void>;
}) {
    const navigate = useNavigate();
    const { toast } = useToast();
    const { organizationId, organization } = useOrganization();
    const { isLapsed } = useSubscriptionState();
    const { offered: emailOffered, guard: guardSend } = useClientEmail('estimateDelivery');
    const { pending: busy, run } = useSingleFlightAction();
    const [approving, setApproving] = useState(false);
    const { open: openSend, opening, sendWindow } = useEstimateSending(organizationId, () => void onChanged());

    const { id, status, converted_invoice_id: invoiceId } = estimate;
    const canChange = !useReadOnlyArea() && !isLapsed;
    const over = ranOut(estimate);
    const waiting = status === 'sent' && !over;
    const trouble = emailTrouble(estimate);
    const canSend = canChange && emailOffered && (waiting || over || status === 'draft');
    const canApprove = waiting && canChange && ['owner', 'admin'].includes(organization?.role ?? '');

    const send = () => guardSend(() => openSend(id));
    const copy = () => navigate(copyPath('estimates', id));
    const download = () => run(async () => {
        if (!organizationId) return;
        try {
            await downloadDocumentPdf('estimate', id, organizationId);
        } catch {
            toast({ title: 'Error', description: 'Failed to download estimate PDF', variant: 'destructive' });
        }
    });
    // Makes a draft only. Nothing goes to the customer from here.
    const makeInvoice = () => run(async () => {
        if (!organizationId) return;
        try {
            const { invoice_id: made } = await convertEstimateToInvoice(id, organizationId);
            navigate(`/invoices/${made}`);
        } catch {
            toast({ title: 'The invoice was not made', description: 'Try again.', variant: 'destructive' });
            // Somebody else may have made it a moment ago.
            await onChanged();
        }
    });
    const approve = (reason: string) => run(async () => {
        if (!organizationId) return;
        try {
            await recordManualEstimateApproval(id, reason, organizationId);
            setApproving(false);
            toast({ title: 'Approval recorded' });
        } catch {
            toast({ title: 'The approval was not recorded', description: 'Check what the page says now, and try again.', variant: 'destructive' });
        }
        await onChanged();
    });

    // One filled button: what helps most in this state.
    const pdf: Action = { label: 'Download PDF', onClick: () => void download() };
    const buttons = ([
        status === 'accepted' && (invoiceId
            ? { label: 'Open the invoice', onClick: () => navigate(`/invoices/${invoiceId}`) }
            : canChange && { label: 'Make the invoice', onClick: () => void makeInvoice() }),
        // The address is part of the fixed terms, so another one needs a copy.
        canChange && trouble && trouble !== 'failed' && { label: 'Duplicate to change the address', onClick: copy },
        canChange && status === 'declined' && { label: 'Duplicate to change it', onClick: copy },
        canSend && status !== 'draft' && (!trouble || trouble === 'failed') && { label: over ? 'Send again' : 'Resend estimate', onClick: send },
        canApprove && { label: 'Record their approval', onClick: () => setApproving(true) },
    ] as (Action | false)[]).filter((action): action is Action => Boolean(action));
    if (!buttons.length) buttons.push(pdf);

    return (
        <PageLayout
            title="ESTIMATE"
            icon={<FileText className="h-5 w-5 flex-shrink-0 text-icon-accent" />}
            leading={<ShellBackButton label="Back to estimates" onClick={() => navigate('/estimates')} />}
            headerTools={{
                primaryAction: (
                    <RecordMenu label="Estimate actions" changes>
                        {canSend && (
                            <DropdownMenuItem onClick={send} disabled={opening !== null} className="group/menu">
                                {status === 'draft' ? <Send className="mr-2 h-4 w-4" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                                {status === 'draft' ? 'Send Estimate' : over ? 'Send Again' : 'Resend Estimate'}
                            </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={pdf.onClick} disabled={busy} className="group/menu">
                            <Download className="mr-2 h-4 w-4" />Download PDF
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={copy} className="group/menu">
                            <Copy className="mr-2 h-4 w-4" />Duplicate
                        </DropdownMenuItem>
                    </RecordMenu>
                ),
            }}
        >
            <EstimateRecord
                estimate={estimate}
                senderName={organization?.name}
                actions={approving && canApprove
                    ? <ApprovalForm busy={busy} onSave={(reason) => void approve(reason)} onClose={() => setApproving(false)} />
                    : (
                        <div className="mt-4 flex flex-wrap gap-2">
                            {buttons.map(({ label, onClick }, index) => (
                                <Button key={label} variant={index === 0 ? 'default' : 'outline'} onClick={onClick} disabled={busy || opening !== null}>{label}</Button>
                            ))}
                        </div>
                    )}
            >
                <ReferencedIn sources={referencedBy} className="mt-6" />
            </EstimateRecord>
            {sendWindow}
        </PageLayout>
    );
}

/** The customer said yes in person or on the phone, and the owner writes down how. */
function ApprovalForm({ busy, onSave, onClose }: { busy: boolean; onSave: (reason: string) => void; onClose: () => void }) {
    const [reason, setReason] = useState('');
    const length = Array.from(reason.trim()).length;
    return (
        <form
            aria-label="Record their approval"
            className="mt-4 space-y-3 rounded-lg border p-4"
            onSubmit={(event) => {
                event.preventDefault();
                onSave(reason.trim());
            }}
        >
            <Label htmlFor="approval-evidence">When and how did they agree?</Label>
            <Textarea
                id="approval-evidence"
                autoFocus
                rows={3}
                value={reason}
                disabled={busy}
                aria-describedby="approval-help"
                placeholder="On the phone, Tuesday afternoon"
                onChange={(event) => setReason(event.target.value)}
            />
            <p id="approval-help" className="text-sm text-muted-foreground">
                Saved with your name, in 8 to 500 characters. The customer can’t answer online any more.
            </p>
            <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy || length < 8 || length > 500}>Record approval</Button>
                <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            </div>
        </form>
    );
}
