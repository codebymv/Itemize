import React, { useEffect, useMemo, useState } from 'react';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label, LabelText } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Send, Mail, Eye, EyeOff, AlertCircle } from 'lucide-react';
import { SignatureRecipient } from '@/services/signaturesApi';
import { SignatureEmailPreview } from './SignatureEmailPreview';

interface SendSignatureModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSend: (options: { message: string }) => void;
  sending: boolean;
  documentTitle?: string;
  senderName?: string;
  senderEmail?: string;
  recipients: SignatureRecipient[];
  message: string;
  onMessageChange: (value: string) => void;
  hasFile: boolean;
  expiresAt?: string | null;
  routingMode: 'parallel' | 'sequential';
  onRoutingModeChange: (value: 'parallel' | 'sequential') => void;
}

export function SendSignatureModal({
  open,
  onOpenChange,
  onSend,
  sending,
  documentTitle,
  senderName,
  senderEmail,
  recipients,
  message,
  onMessageChange,
  hasFile,
  expiresAt,
  routingMode,
  onRoutingModeChange
}: SendSignatureModalProps) {
  const [showPreview, setShowPreview] = useState(false);

  const subject = useMemo(() => {
    return `${senderEmail || senderName || 'Itemize'} wants your signature`;
  }, [senderEmail, senderName]);

  const recipientsWithEmail = useMemo(
    () => recipients.filter((recipient) => Boolean(recipient.email && recipient.email.trim())),
    [recipients]
  );

  const recipientsMissingEmail = useMemo(
    () => recipients.filter((recipient) => !recipient.email || !recipient.email.trim()),
    [recipients]
  );

  const previewRecipient = recipientsWithEmail[0];
  const recipientLabel = previewRecipient?.name || previewRecipient?.email || 'there';

  const defaultMessage = useMemo(() => {
    const senderLabel = senderName || senderEmail || 'Itemize';
    const titleLabel = documentTitle ? `"${documentTitle}"` : 'the document';
    return `Hi ${recipientLabel},\n\n${senderLabel} has requested your signature on ${titleLabel}.\n\nPlease review and sign at your earliest convenience.\n\nBest regards,\n${senderLabel}`;
  }, [documentTitle, senderEmail, senderName, recipientLabel]);

  useEffect(() => {
    if (open) {
      setShowPreview(true);
      if (!message.trim()) {
        onMessageChange(defaultMessage);
      }
    }
  }, [open, message, defaultMessage, onMessageChange]);

  const handleSend = () => {
    const nextMessage = message.trim() ? message : defaultMessage;
    if (!message.trim()) {
      onMessageChange(nextMessage);
    }
    onSend({ message: nextMessage });
  };

  const canSend = recipientsWithEmail.length > 0 && hasFile && !sending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ModalContent size={showPreview ? 'studio' : 'lg'}>
        <ModalHeader
          icon={Send}
          title="Send signature request"
          description="Customize the email before sending. Solo includes 25 documents first sent per UTC calendar month. Drafts, reminders, and retries do not use additional allowance."
        />

        <ModalBody className={showPreview ? 'grid content-start gap-6 lg:grid-cols-2' : 'space-y-4'}>
          <div className="space-y-4">
            <div className="p-3 bg-muted/50 rounded-lg space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span className="text-muted-foreground">To:</span>
                {recipientsWithEmail.length === 0 ? (
                  <span className="font-medium">No recipients with email</span>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {recipientsWithEmail.map((recipient) => (
                      <Badge key={recipient.id} variant="secondary">
                        {recipient.name ? `${recipient.name} <${recipient.email}>` : recipient.email}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              {recipientsMissingEmail.length > 0 && (
                <div className="flex items-start gap-2 text-xs text-destructive">
                  <AlertCircle className="h-4 w-4" />
                  <span>{recipientsMissingEmail.length} recipient(s) are missing an email address.</span>
                </div>
              )}
              {!hasFile && (
                <div className="flex items-start gap-2 text-xs text-destructive">
                  <AlertCircle className="h-4 w-4" />
                  <span>Upload a PDF before sending.</span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="send-signature-subject">Subject</Label>
              <Input id="send-signature-subject" value={subject} disabled />
            </div>

            <div className="space-y-2">
              <Label htmlFor="send-signature-message">Message</Label>
              <Textarea id="send-signature-message"
                value={message}
                onChange={(e) => onMessageChange(e.target.value)}
                placeholder="Add a note for the recipients"
                rows={showPreview ? 12 : 8}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="signature-routing-mode">Routing Mode</Label>
              <Select value={routingMode} onValueChange={(value) => onRoutingModeChange(value as 'parallel' | 'sequential')}>
                <SelectTrigger id="signature-routing-mode">
                  <SelectValue placeholder="Routing mode" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="parallel">Parallel</SelectItem>
                  <SelectItem value="sequential">Sequential</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {routingMode === 'parallel'
                  ? 'Parallel sends requests to everyone at the same time.'
                  : 'Each recipient receives it after the previous one signs.'}
              </p>
            </div>

            <Separator />
            <div className="text-xs text-muted-foreground">
              This email will include a secure signing link for each recipient.
            </div>
          </div>

          {showPreview && (
            <div className="space-y-2">
              <LabelText className="text-slate-700 dark:text-slate-200">Preview</LabelText>
              <SignatureEmailPreview
                message={message.trim() ? message : defaultMessage}
                documentTitle={documentTitle}
                senderName={senderName}
                senderEmail={senderEmail}
                recipientName={previewRecipient?.name || previewRecipient?.email}
                expiresAt={expiresAt}
              />
            </div>
          )}
        </ModalBody>

        <ModalFooter className="gap-2 sm:items-center sm:justify-between">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowPreview(!showPreview)}
            className="text-icon-accent border-primary hover:bg-theme-tint dark:hover:bg-theme-tint/20"
          >
            {showPreview ? (
              <>
                <EyeOff />
                Hide preview
              </>
            ) : (
              <>
                <Eye />
                Show preview
              </>
            )}
          </Button>

          <div className="flex gap-2 max-sm:[&>button]:flex-1">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
              Cancel
            </Button>
            <Button
              onClick={handleSend}
              disabled={!canSend}
            >
              <Send />
              {sending ? 'Sending...' : 'Send request'}
            </Button>
          </div>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  );
}

export default SendSignatureModal;
