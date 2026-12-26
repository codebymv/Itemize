import React, { useState, useEffect } from 'react';
import { CreditCard, Copy, Check, ExternalLink, FileText } from 'lucide-react';
import { Dialog } from '../ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '../ui/modal';
import { formatDateOnly } from '@/pages/invoices/utils/invoiceFormatters';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label, LabelText } from '../ui/label';
import { useToast } from '@/hooks/use-toast';

interface PaymentLinkModalProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    invoiceNumber: string;
    invoiceTotal: number;
    amountDue: number;
    customerName: string;
    dueDate: string;
    currency?: string;
    onGenerateLink: () => Promise<{ url: string }>;
}

/** A server from before the payment page gives out Stripe's own address, which keeps one amount for a day. */
const opensOwnPage = (url: string | null) => Boolean(url) && !/(^|\.)stripe\.com$/.test(new URL(url!, window.location.origin).hostname);

export const PaymentLinkModal: React.FC<PaymentLinkModalProps> = ({
    open,
    onOpenChange,
    invoiceNumber,
    invoiceTotal,
    amountDue,
    customerName,
    dueDate,
    currency = 'USD',
    onGenerateLink,
}) => {
    const [paymentUrl, setPaymentUrl] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const { toast } = useToast();

    const getApiErrorMessage = (error: unknown): string => {
        const responseData = (error as { response?: { data?: { error?: string; message?: string } } })?.response?.data;
        return responseData?.error || responseData?.message || 'Failed to generate payment link';
    };

    const formatCurrency = (amount: number) => {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: currency,
        }).format(amount);
    };

// Auto-generate payment link when modal opens
    useEffect(() => {
        if (open) {
            setPaymentUrl(null);
            setCopied(false);
            setError(null);
            generateLink();
        }
    }, [open]);

    const generateLink = async () => {
        setIsLoading(true);
        setError(null);
        try {
            const result = await onGenerateLink();
            setPaymentUrl(result.url);
        } catch (err) {
            const errorMessage = getApiErrorMessage(err);
            setError(errorMessage);
            toast({
                title: 'Error',
                description: errorMessage,
                variant: 'destructive',
            });
        } finally {
            setIsLoading(false);
        }
    };

    const handleCopyLink = async () => {
        if (!paymentUrl) return;

        try {
            await navigator.clipboard.writeText(paymentUrl);
            setCopied(true);
            toast({
                title: 'Link copied',
                description: 'Payment link copied to clipboard.',
            });
            setTimeout(() => setCopied(false), 2000);
        } catch (error) {
            toast({
                title: 'Failed to copy',
                description: 'Could not copy link to clipboard.',
                variant: 'destructive',
            });
        }
    };

    const handleOpenLink = () => {
        if (paymentUrl) {
            window.open(paymentUrl, '_blank');
        }
    };

    if (!open) return null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <ModalContent size="md">
                <ModalHeader
                    icon={CreditCard}
                    title="Payment link"
                />

                <ModalBody className="space-y-4">
                    {/* Invoice info display */}
                    <div className="space-y-2">
                        <LabelText>Invoice</LabelText>
                        <div className="p-3 bg-muted rounded-md">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <FileText className="h-4 w-4 text-muted-foreground" />
                                    <span className="font-medium text-sm">
                                        {invoiceNumber}
                                    </span>
                                </div>
                                <span className="font-semibold text-sm text-green-700 dark:text-green-300">
                                    {formatCurrency(amountDue)}
                                </span>
                            </div>
                            <div className="mt-1 text-xs text-muted-foreground">
                                {customerName} • Due {formatDateOnly(dueDate)}
                            </div>
                        </div>
                    </div>

                    {/* Payment link section */}
                    <div className="space-y-2">
                        <Label htmlFor="payment-link-payment-link">Payment Link</Label>
                        <div className="flex space-x-2">
                            <Input id="payment-link-payment-link"
                                value={isLoading ? 'Generating payment link...' : (error ? 'Failed to generate link' : (paymentUrl || ''))}
                                readOnly
                                className="flex-1"
                                placeholder="Generating payment link..."
                            />
                            <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                onClick={handleCopyLink}
                                disabled={isLoading || !paymentUrl}
                                aria-label="Copy link"
                            >
                                {copied ? (
                                    <Check className="h-4 w-4 text-green-700 dark:text-green-300" />
                                ) : (
                                    <Copy className="h-4 w-4" />
                                )}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                onClick={handleOpenLink}
                                disabled={isLoading || !paymentUrl}
                                aria-label="Open link"
                            >
                                <ExternalLink className="h-4 w-4" />
                            </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            Your customer pays by card through Stripe.
                            {opensOwnPage(paymentUrl) && ' The link opens a page with the amount due at that moment.'}
                        </p>
                    </div>

                    {/* Error state with retry */}
                    {error && (
                        <div className="flex justify-center">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={generateLink}
                                disabled={isLoading}
                            >
                                Try Again
                            </Button>
                        </div>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button type="button" onClick={() => onOpenChange(false)}>
                        Done
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Dialog>
    );
};

export default PaymentLinkModal;
