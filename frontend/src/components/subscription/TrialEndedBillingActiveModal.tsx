import { CheckCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { PLAN_METADATA, type Plan } from '@/lib/subscription';
import type { BillingStatus } from '@/services/billingApi';

interface TrialEndedBillingActiveModalProps {
  open: boolean;
  onClose: () => void;
  billing: BillingStatus | null;
}

export function TrialEndedBillingActiveModal({ open, onClose, billing }: TrialEndedBillingActiveModalProps) {
  const navigate = useNavigate();
  const planId = (billing?.plan || 'starter') as Plan;
  const planMeta = PLAN_METADATA[planId] || PLAN_METADATA.starter;

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <ModalContent size="sm">
        <ModalHeader
          icon={CheckCircle}
          title={`You're now on ${planMeta.displayName}`}
          description={`Your trial has ended and your ${planMeta.displayName} subscription is active.`}
        />
        <ModalBody>
          <p className="text-sm">Billing will continue according to your plan.</p>
        </ModalBody>
        <ModalFooter>
          <Button onClick={() => { onClose(); navigate('/dashboard'); }}>
            Got it
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  );
}
