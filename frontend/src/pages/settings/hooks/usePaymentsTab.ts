import { useState, useCallback, useEffect } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useOrganization } from '@/hooks/useOrganization';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { GraphqlRequestError } from '@/services/graphqlClient';
import { LogoImageError, prepareLogo } from '@/lib/logoImage';
import {
  getPaymentSettings,
  updatePaymentSettings,
  getBusinessPage,
  createBusiness,
  updateBusiness,
  deleteBusiness,
  uploadBusinessLogo,
  deleteBusinessLogo,
  invoiceBusinessCreationSignature,
  type PaymentSettings,
  type Business,
} from '@/services/invoicesApi';

interface BusinessFormData {
  name: string;
  email: string;
  phone: string;
  address: string;
  tax_id: string;
  logo_url: string;
}

export type PaymentsLoadError = 'organization' | 'settings' | 'subscription' | null;

const isSubscriptionRequired = (error: unknown): boolean =>
  error instanceof GraphqlRequestError && error.reason === 'SUBSCRIPTION_REQUIRED';

interface UsePaymentsTabReturn {
  // Loading states
  loading: boolean;
  initialLoad: boolean;
  saving: boolean;
  savingBusiness: boolean;
  uploadingLogo: boolean;
  
  // Data
  settings: PaymentSettings | null;
  businesses: Business[];
  taxRateInput: string;
  loadError: PaymentsLoadError;
  businessesLoadError: boolean;
  hasMoreBusinesses: boolean;
  loadingMoreBusinesses: boolean;
  
  // Dialog states
  businessDialogOpen: boolean;
  editingBusiness: Business | null;
  businessFormData: BusinessFormData;
  deleteDialogOpen: boolean;
  businessToDelete: Business | null;
  
  // Actions
  refetchData: () => Promise<void>;
  loadMoreBusinesses: () => Promise<void>;
  handleSaveSettings: () => Promise<void>;
  updateField: <K extends keyof PaymentSettings>(field: K, value: PaymentSettings[K]) => void;
  setTaxRateInput: (value: string) => void;
  openBusinessDialog: (business?: Business) => void;
  closeBusinessDialog: () => void;
  handleSaveBusiness: () => Promise<void>;
  handleDeleteBusiness: () => Promise<void>;
  handleDeleteClick: (business: Business) => void;
  handleBusinessLogoUpload: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  handleRemoveLogo: () => void;
  
  // Dialog setters
  setBusinessDialogOpen: (open: boolean) => void;
  setBusinessFormData: React.Dispatch<React.SetStateAction<BusinessFormData>>;
  setDeleteDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export const usePaymentsTab = ({
  enabled = true,
}: {
  enabled?: boolean;
} = {}): UsePaymentsTabReturn => {
  const { toast } = useToast();
  const {
    organizationId,
    isLoading: organizationLoading,
    error: organizationError,
    refresh: refreshOrganization,
  } = useOrganization();

  // Loading states
  const [loading, setLoading] = useState(false);
  const { pending: saving, run: runSettingsAction } = useSingleFlightAction();
  const [businessAction, setBusinessAction] = useState<'save' | 'logo' | null>(null);
  const {
    pending: businessPending,
    run: runBusinessAction,
    dismissIfIdle: dismissBusinessIfIdle,
  } = useSingleFlightAction();
  const savingBusiness = businessPending && businessAction === 'save';
  const uploadingLogo = businessPending && businessAction === 'logo';
  const {
    begin: beginBusinessCreate,
    release: releaseBusinessCreate,
    reset: resetBusinessCreate,
  } = useStableMutationKey('invoice-business-create');

  // Data
  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [taxRateInput, setTaxRateInput] = useState<string>('');
  const [initialLoad, setInitialLoad] = useState(true);
  const [loadError, setLoadError] = useState<PaymentsLoadError>(null);
  const [businessesLoadError, setBusinessesLoadError] = useState(false);
  const [businessPage, setBusinessPage] = useState(1);
  const [businessTotalPages, setBusinessTotalPages] = useState(1);
  const [loadingMoreBusinesses, setLoadingMoreBusinesses] = useState(false);

  // Dialog states
  const [businessDialogOpen, setBusinessDialogOpenState] = useState(false);
  const [editingBusiness, setEditingBusiness] = useState<Business | null>(null);
  const [businessFormData, setBusinessFormData] = useState<BusinessFormData>({
    name: '',
    email: '',
    phone: '',
    address: '',
    tax_id: '',
    logo_url: '',
  });
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [businessToDelete, setBusinessToDelete] = useState<Business | null>(null);

  // Unified data fetching
  const refetchData = useCallback(async () => {
    if (!enabled) return;
    if (organizationLoading) return;

    let targetOrganizationId = organizationId;
    if (!targetOrganizationId) {
      setLoading(true);
      const repairedOrganization = await refreshOrganization();
      targetOrganizationId = repairedOrganization?.id ?? null;
      if (!targetOrganizationId) {
        setSettings(null);
        setBusinesses([]);
        setLoadError('organization');
        setBusinessesLoadError(false);
        setLoading(false);
        setInitialLoad(false);
        return;
      }
    }

    setLoading(true);
    setLoadError(null);
    setBusinessesLoadError(false);
    setBusinesses([]);

    try {
      // Business profiles enhance invoice setup, but should not prevent the core
      // payment settings from loading when their request fails independently.
      const [settingsResult, businessesResult] = await Promise.allSettled([
        getPaymentSettings(targetOrganizationId),
        getBusinessPage(1, 20, targetOrganizationId),
      ]);

      if (settingsResult.status === 'fulfilled') {
        const settingsData = settingsResult.value;
        setSettings(settingsData);
        setLoadError(null);

        // Keep zero visually empty to match the existing form behavior.
        const rate = settingsData.default_tax_rate;
        setTaxRateInput(rate === 0 || rate === null || rate === undefined ? '' : String(rate));
      } else {
        setSettings(null);
        setTaxRateInput('');
        setLoadError(isSubscriptionRequired(settingsResult.reason) ? 'subscription' : 'settings');
      }

      if (businessesResult.status === 'fulfilled') {
        setBusinesses(businessesResult.value.businesses);
        setBusinessPage(businessesResult.value.pagination.page);
        setBusinessTotalPages(businessesResult.value.pagination.totalPages);
      } else {
        setBusinesses([]);
        setBusinessPage(1);
        setBusinessTotalPages(1);
        setBusinessesLoadError(true);
      }
    } finally {
      setLoading(false);
      setInitialLoad(false);
    }
  }, [enabled, organizationId, organizationLoading, refreshOrganization]);

  const loadMoreBusinesses = useCallback(async () => {
    if (!organizationId || loadingMoreBusinesses || businessPage >= businessTotalPages) return;
    setLoadingMoreBusinesses(true);
    try {
      const next = await getBusinessPage(businessPage + 1, 20, organizationId);
      setBusinesses((current) => {
        const existing = new Set(current.map((business) => business.id));
        return [...current, ...next.businesses.filter((business) => !existing.has(business.id))];
      });
      setBusinessPage(next.pagination.page);
      setBusinessTotalPages(next.pagination.totalPages);
    } catch {
      toast({ title: 'Error', description: 'Failed to load more business profiles', variant: 'destructive' });
    } finally {
      setLoadingMoreBusinesses(false);
    }
  }, [businessPage, businessTotalPages, loadingMoreBusinesses, organizationId, toast]);

  // Surface a failed organization bootstrap as its own recovery state. The
  // context already attempts to create or select a default organization.
  useEffect(() => {
    if (!organizationLoading && organizationError && !organizationId) {
      setLoadError('organization');
      setInitialLoad(false);
    }
  }, [organizationError, organizationId, organizationLoading]);

  // Auto-fetch data when organizationId changes
  useEffect(() => {
    refetchData();
  }, [refetchData]);

  // Settings actions
  const handleSaveSettings = useCallback(async () => {
    if (!organizationId || !settings) return;

    await runSettingsAction(async () => {
      try {
        const updated = await updatePaymentSettings(settings, organizationId);
        setSettings(updated);
        const rate = updated.default_tax_rate;
        setTaxRateInput(rate === 0 || rate === null || rate === undefined ? '' : String(rate));
        toast({ title: 'Saved', description: 'Payment settings saved successfully' });
      } catch (error) {
        toast({ title: 'Error', description: 'Failed to save settings', variant: 'destructive' });
      }
    });
  }, [organizationId, runSettingsAction, settings, toast]);

  const updateField = useCallback(<K extends keyof PaymentSettings>(field: K, value: PaymentSettings[K]) => {
    setSettings(prev => prev ? { ...prev, [field]: value } : null);
  }, []);

  // Business management actions
  const openBusinessDialog = useCallback((business?: Business) => {
    if (businessFormData.logo_url?.startsWith('blob:')) {
      URL.revokeObjectURL(businessFormData.logo_url);
    }

    if (business) {
      setEditingBusiness(business);
      setBusinessFormData({
        name: business.name || '',
        email: business.email || '',
        phone: business.phone || '',
        address: business.address || '',
        tax_id: business.tax_id || '',
        logo_url: business.logo_url || '',
      });
    } else {
      setEditingBusiness(null);
      setBusinessFormData({
        name: '',
        email: '',
        phone: '',
        address: '',
        tax_id: '',
        logo_url: '',
      });
    }
    setPendingLogoFile(null);
    setBusinessDialogOpenState(true);
  }, [businessFormData.logo_url]);

  const closeBusinessDialog = useCallback(() => {
    dismissBusinessIfIdle(() => {
      if (businessFormData.logo_url?.startsWith('blob:')) {
        URL.revokeObjectURL(businessFormData.logo_url);
      }
      setBusinessDialogOpenState(false);
      setEditingBusiness(null);
      resetBusinessCreate();
    });
  }, [businessFormData.logo_url, dismissBusinessIfIdle, resetBusinessCreate]);

  const setBusinessDialogOpen = useCallback((nextOpen: boolean) => {
    if (nextOpen) setBusinessDialogOpenState(true);
    else closeBusinessDialog();
  }, [closeBusinessDialog]);

  const handleSaveBusiness = useCallback(async () => {
    if (!organizationId) return;
    if (!businessFormData.name.trim()) {
      toast({ title: 'Error', description: 'Business name is required', variant: 'destructive' });
      return;
    }

    await runBusinessAction(async () => {
      setBusinessAction('save');
      try {
        let saved: Business;
        if (editingBusiness) {
          saved = await updateBusiness(editingBusiness.id, businessFormData, organizationId);
          setBusinesses(prev => prev.map(b => b.id === saved.id ? saved : b));
        } else {
          const idempotencyKey = beginBusinessCreate(
            invoiceBusinessCreationSignature(businessFormData),
          );
          if (!idempotencyKey) return;
          try {
            saved = await createBusiness(businessFormData, organizationId, idempotencyKey);
            resetBusinessCreate();
          } finally {
            releaseBusinessCreate();
          }
          setBusinesses(prev => [saved, ...prev.filter(b => b.id !== saved.id)]);
        }

        // The logo is a separate request. If it fails the rest is saved, so
        // the form stays open on that business and Save tries the logo again.
        const removed = Boolean(saved.logo_url) && !businessFormData.logo_url;
        if (pendingLogoFile || removed) {
          try {
            const logoUrl = pendingLogoFile
              ? (await uploadBusinessLogo(saved.id, pendingLogoFile, organizationId)).logo_url
              : undefined;
            if (!pendingLogoFile) await deleteBusinessLogo(saved.id, organizationId);
            setBusinesses(prev => prev.map(b => b.id === saved.id ? { ...saved, logo_url: logoUrl } : b));
            setPendingLogoFile(null);
            if (businessFormData.logo_url.startsWith('blob:')) URL.revokeObjectURL(businessFormData.logo_url);
          } catch {
            setEditingBusiness(saved);
            toast({
              title: removed ? 'Logo not removed' : 'Logo not saved',
              description: 'The other details are saved. Try the logo again.',
              variant: 'destructive',
            });
            return;
          }
        }
        toast({ title: editingBusiness ? 'Business updated' : 'Business added' });
        setBusinessDialogOpenState(false);
      } catch (error) {
        toast({ title: 'Error', description: 'Failed to save business', variant: 'destructive' });
      } finally {
        setBusinessAction(null);
      }
    });
  }, [
    organizationId,
    editingBusiness,
    businessFormData,
    pendingLogoFile,
    runBusinessAction,
    toast,
    beginBusinessCreate,
    releaseBusinessCreate,
    resetBusinessCreate,
  ]);

  const handleDeleteClick = useCallback((business: Business) => {
    setBusinessToDelete(business);
    setDeleteDialogOpen(true);
  }, []);

  const handleDeleteBusiness = useCallback(async () => {
    if (!businessToDelete) return;
    try {
      await deleteBusiness(businessToDelete.id, organizationId);
      setBusinesses(prev => prev.filter(b => b.id !== businessToDelete.id));
      toast({ title: 'Deleted', description: 'Business deleted successfully' });
      setDeleteDialogOpen(false);
    } catch (error) {
      toast({ title: 'Error', description: 'Failed to delete business', variant: 'destructive' });
    }
  }, [businessToDelete, organizationId, toast]);

  const handleBusinessLogoUpload = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Without this, choosing the same file again would do nothing.
    event.target.value = '';
    if (!file) return;

    await runBusinessAction(async () => {
      setBusinessAction('logo');
      try {
        const logo = await prepareLogo(file);
        const preview = URL.createObjectURL(logo);
        if (businessFormData.logo_url.startsWith('blob:')) URL.revokeObjectURL(businessFormData.logo_url);
        setPendingLogoFile(logo);
        setBusinessFormData(prev => ({ ...prev, logo_url: preview }));
      } catch (error) {
        toast({
          title: 'Logo not added',
          description: error instanceof LogoImageError ? error.message : "This picture can't be read. Try another one.",
          variant: 'destructive',
        });
      } finally {
        setBusinessAction(null);
      }
    });
  }, [businessFormData.logo_url, runBusinessAction, toast]);

  const handleRemoveLogo = useCallback(() => {
    if (businessFormData?.logo_url?.startsWith('blob:')) {
      URL.revokeObjectURL(businessFormData.logo_url);
    }
    setPendingLogoFile(null);
    setBusinessFormData((prev: BusinessFormData) => ({ ...prev, logo_url: '' }));
  }, [businessFormData.logo_url]);

  return {
    // Loading states
    loading,
    initialLoad,
    saving,
    savingBusiness,
    uploadingLogo,
    
    // Data
    settings,
    businesses,
    taxRateInput,
    loadError,
    businessesLoadError,
    hasMoreBusinesses: businessPage < businessTotalPages,
    loadingMoreBusinesses,
    
    // Dialog states
    businessDialogOpen,
    editingBusiness,
    businessFormData,
    deleteDialogOpen,
    businessToDelete,
    
    // Actions
    refetchData,
    loadMoreBusinesses,
    handleSaveSettings,
    updateField,
    setTaxRateInput,
    openBusinessDialog,
    closeBusinessDialog,
    handleSaveBusiness,
    handleDeleteBusiness,
    handleDeleteClick,
    handleBusinessLogoUpload,
    handleRemoveLogo,
    
    // Dialog setters
    setBusinessDialogOpen,
    setBusinessFormData,
    setDeleteDialogOpen,
  };
};
