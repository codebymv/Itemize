import React, { useRef } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { Building, Upload, Trash2, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getAssetUrl } from '@/lib/api';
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
  pendingLogoFile: File | null;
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
  pendingLogoFile,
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
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building className="h-5 w-5 text-icon-accent" />
            {editingBusiness ? 'Edit Business' : 'Add Business'}
          </DialogTitle>
          <DialogDescription>
            This identity appears on customer-facing estimates and invoices.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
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
              placeholder="123 Business St, Suite 100\nCity, State 12345"
              rows={3}
            />
          </div>
          
          {brandingOffered && (
            <div className="space-y-2">
              <Label htmlFor="business-logo">Logo</Label>
              <div className="mt-1">
                {formData.logo_url ? (
                  <div className="flex items-center gap-4 p-3 border rounded-lg">
                    <img
                      src={formData.logo_url.startsWith('blob:') || formData.logo_url.startsWith('http') 
                        ? formData.logo_url 
                        : getAssetUrl(formData.logo_url)}
                      alt="Business Logo"
                      className="h-12 w-auto object-contain rounded border bg-white"
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => businessFileInputRef.current?.click()}
                        disabled={uploadingLogo || saving}
                      >
                        <Upload className="h-3 w-3 mr-1" />
                        {editingBusiness ? 'Replace' : 'Change'}
                      </Button>
                      {editingBusiness && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={onRemoveLogo}
                          disabled={uploadingLogo}
                          className="text-destructive hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3 mr-1" />
                          Remove
                        </Button>
                      )}
                      {!editingBusiness && pendingLogoFile && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={onRemoveLogo}
                          disabled={uploadingLogo || saving}
                          className="text-destructive hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3 mr-1" />
                          Remove
                        </Button>
                      )}
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => businessFileInputRef.current?.click()}
                    disabled={uploadingLogo || saving}
                  >
                    <Upload className="h-4 w-4 mr-2" />
                    {uploadingLogo ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      'Upload Logo'
                    )}
                  </Button>
                )}
                <input
                  id="business-logo"
                  ref={businessFileInputRef}
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/gif,image/webp"
                  onChange={onLogoUpload}
                  className="hidden"
                />
                <p className="text-xs text-muted-foreground mt-2">
                  PNG, JPG, GIF or WebP (max 2MB)
                </p>
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={saving || uploadingLogo}>
            Cancel
          </Button>
          <Button
            onClick={onSave}
            disabled={saving || uploadingLogo}
            aria-busy={saving || uploadingLogo || undefined}
            className="bg-primary interaction-button--primary text-primary-foreground"
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Saving...
              </>
            ) : editingBusiness ? 'Save Changes' : 'Add Business'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
