import React, { useRef } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { Building, Upload, Trash2, Loader2 } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import {
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
} from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { BusinessLogo } from '@/components/brand/BusinessLogo';
import { LOGO_ACCEPT } from '@/lib/logoImage';
import { type Business } from '@/services/invoicesApi';

interface BusinessFormData {
  name: string;
  email: string;
  phone: string;
  address: string;
  tax_id: string;
  logo_url: string;
}

interface BusinessFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingBusiness: Business | null;
  formData: BusinessFormData;
  saving: boolean;
  uploadingLogo: boolean;
  onSave: () => void;
  onLogoUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveLogo: () => void;
  onCancel: () => void;
  onFormChange: (field: keyof BusinessFormData, value: string) => void;
}

export const BusinessFormDialog: React.FC<BusinessFormDialogProps> = ({
  open,
  onOpenChange,
  editingBusiness,
  formData,
  saving,
  uploadingLogo,
  onSave,
  onLogoUpload,
  onRemoveLogo,
  onCancel,
  onFormChange,
}) => {
  const businessFileInputRef = useRef<HTMLInputElement>(null);
  const brandingOffered = useLaunch().has('branding');

  const handleClose = (newOpen: boolean) => {
    onOpenChange(newOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <ModalContent size="md">
        <ModalHeader
          icon={Building}
          title={editingBusiness ? 'Edit business' : 'Add business'}
          description="This identity appears on customer-facing estimates and invoices."
        />
        <ModalBody className="grid gap-4">
          <div className="space-y-2">
            <Label htmlFor="business-name">Business Name *</Label>
            <Input
              id="business-name"
              value={formData.name}
              onChange={(e) => onFormChange('name' as keyof BusinessFormData, e.target.value)}
              placeholder="Your Business Name"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="business-email">Email</Label>
              <Input
                id="business-email"
                type="email"
                value={formData.email}
                onChange={(e) => onFormChange('email' as keyof BusinessFormData, e.target.value)}
                placeholder="billing@business.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="business-phone">Phone</Label>
              <Input
                id="business-phone"
                value={formData.phone}
                onChange={(e) => onFormChange('phone' as keyof BusinessFormData, e.target.value)}
                placeholder="+1 (555) 123-4567"
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="business-tax-id">Tax ID / VAT Number</Label>
            <Input
              id="business-tax-id"
              value={formData.tax_id}
              onChange={(e) => onFormChange('tax_id' as keyof BusinessFormData, e.target.value)}
              placeholder="e.g. 12-3456789 or GB123456789"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="business-address">Address</Label>
            <Textarea
              id="business-address"
              value={formData.address}
              onChange={(e) => onFormChange('address' as keyof BusinessFormData, e.target.value)}
              placeholder={"123 Business St, Suite 100\nCity, State 12345"}
              rows={3}
            />
          </div>
          
          {brandingOffered && (
            <div className="space-y-2">
              <Label htmlFor="business-logo">Logo</Label>
              <div className="mt-1">
                {formData.logo_url ? (
                  <div className="flex items-center gap-4 p-3 border rounded-lg">
                    <BusinessLogo
                      src={formData.logo_url}
                      alt="Business logo"
                      className="h-12 w-auto min-w-0 max-w-[45%] object-contain rounded border bg-white p-1"
                      fallback={<Building className="h-6 w-6 text-muted-foreground" aria-hidden="true" />}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => businessFileInputRef.current?.click()}
                        disabled={uploadingLogo || saving}
                      >
                        <Upload className="h-3 w-3" />
                        Replace
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={onRemoveLogo}
                        disabled={uploadingLogo || saving}
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => businessFileInputRef.current?.click()}
                    disabled={uploadingLogo || saving}
                  >
                    {uploadingLogo ? <Loader2 className="animate-spin" /> : <Upload />}
                    Add logo
                  </Button>
                )}
                <input
                  id="business-logo"
                  ref={businessFileInputRef}
                  type="file"
                  accept={LOGO_ACCEPT}
                  onChange={onLogoUpload}
                  className="hidden"
                />
                <p className="text-xs text-muted-foreground mt-2">
                  PNG, JPG, GIF, WebP or SVG
                </p>
              </div>
            </div>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="outline" onClick={onCancel} disabled={saving || uploadingLogo}>
            Cancel
          </Button>
          <Button
            onClick={onSave}
            disabled={saving || uploadingLogo}
            aria-busy={saving || uploadingLogo || undefined}
          >
            {saving ? (
              <>
                <Loader2 className="animate-spin" />
                Saving...
              </>
            ) : editingBusiness ? 'Save changes' : 'Add business'}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  );
};
