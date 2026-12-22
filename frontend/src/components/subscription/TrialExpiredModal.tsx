import { AVAILABLE_PLANS_PATH } from '@/lib/settingsNavigation';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { PLAN_METADATA, type Plan } from '@/lib/subscription';
import type { BillingStatus } from '@/services/billingApi';

interface TrialExpiredModalProps {
  open: boolean;
  onClose: () => void;
  billing: BillingStatus | null;
}

export function TrialExpiredModal({ open, onClose, billing }: TrialExpiredModalProps) {
  const navigate = useNavigate();
  const trialPlanId = (billing?.plan || 'starter') as Plan;
  const trialPlanMeta = PLAN_METADATA[trialPlanId] || PLAN_METADATA.starter;

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <ModalContent size="sm">
        <ModalHeader
          icon={AlertTriangle}
          title="Your trial has ended"
          description={`Your ${trialPlanMeta.displayName} trial is over.`}
        />
        <ModalBody>
          <p className="text-sm">Nothing was deleted. You can still open and export your clients, estimates and invoices. Choose a plan to make changes again.</p>
        </ModalBody>
        <ModalFooter>
          <Button variant="outline" onClick={onClose}>
            Not now
          </Button>
          <Button onClick={() => { onClose(); navigate(AVAILABLE_PLANS_PATH); }}>
            See plans
            <ArrowRight className="h-4 w-4" />
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  );
}
