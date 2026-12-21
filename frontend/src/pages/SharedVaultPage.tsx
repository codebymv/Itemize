import React, { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { SharedContentLayout } from '../components/sharing/SharedContentLayout';
import { SharedVaultCard } from '../components/sharing/SharedVaultCard';
import { NotAvailableCTA } from '../components/feedback/NotAvailableCTA';
import { useToast } from '../hooks/use-toast';
import { Spinner } from '../components/ui/Spinner';
import { getSharedVault } from '../services/api';
import { readShareFragment } from '../lib/vaultZkCrypto';
import { runVaultZk } from '../lib/vaultZkClient';

const getApiStatus = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } })?.response?.status;

interface SharedVaultItem {
  id: number;
  item_type: 'key_value' | 'secure_note';
  label: string;
  value: string;
  order_index: number;
}

interface SharedVaultData {
  id: number;
  title: string;
  category: string;
  color_value: string;
  created_at: string;
  updated_at: string;
  items: SharedVaultItem[];
  is_shared: boolean;
  crypto_version?: number;
  snapshot?: { ciphertext: string; iv: string } | null;
}

const SharedVaultPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [vaultData, setVaultData] = useState<SharedVaultData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Store original title for cleanup
  const [originalTitle] = useState(document.title);

  useEffect(() => {
    const fetchSharedVault = async () => {
      if (!token) {
        setError('Invalid share link');
        setLoading(false);
        return;
      }

      try {
        const response = await getSharedVault(token) as SharedVaultData;
        if ((response.crypto_version ?? 1) >= 2) {
          const fragment = readShareFragment(window.location.hash);
          if (!fragment || !response.snapshot) {
            setError(
              'This link is missing the secret fragment. Itemize cannot recover it.',
            );
            setLoading(false);
            return;
          }
          const items = await runVaultZk<Array<{
            item_type: SharedVaultItem['item_type'];
            label: string;
            value: string;
          }>>({
            op: 'decryptShare',
            shareSecret: fragment,
            blob: response.snapshot,
          });
          setVaultData({
            ...response,
            items: items.map((item, index) => ({
              id: index + 1,
              item_type: item.item_type,
              label: item.label,
              value: item.value,
              order_index: index,
            })),
          });
        } else {
          setVaultData(response);
        }
        
        // Set page title
        document.title = `${response.title} on Itemize`;
        const metaDescription = document.querySelector('meta[name="description"]');
        if (metaDescription) {
          metaDescription.setAttribute(
            'content',
            'A secure vault shared with Itemize. Treat this link like the information it contains.',
          );
        }
      } catch (err) {
        console.error('Error fetching shared vault:', err);
        const status = getApiStatus(err);
        if (status === 404) {
          setError('This shared vault is no longer available or the link is invalid.');
        } else if (status === 403) {
          setError('This vault is locked and cannot be viewed publicly.');
        } else if (status === 429) {
          setError('Too many requests. Please try again later.');
        } else {
          const detail = err instanceof Error ? err.message : 'Unknown error';
          setError(import.meta.env.DEV
            ? `Failed to load shared content: ${detail}`
            : 'Failed to load shared content. Please try again later.');
        }
      } finally {
        setLoading(false);
      }
    };

    fetchSharedVault();
  }, [token, toast]);

  // Cleanup title on unmount
  useEffect(() => {
    return () => {
      document.title = originalTitle;
    };
  }, [originalTitle]);

  const handleBackToHome = () => {
    navigate('/');
  };

  if (loading) {
    return (
      <SharedContentLayout
        title="Loading..."
        contentType="vault"
        onBackToHome={handleBackToHome}
        showCTA={false}
      >
        <div className="flex items-center justify-center py-12">
          <Spinner size="xl" variant="brand" />
        </div>
      </SharedContentLayout>
    );
  }

  if (error || !vaultData) {
    return (
      <SharedContentLayout
        title="Error"
        contentType="vault"
        onBackToHome={handleBackToHome}
        showCTA={false}
        isError={true}
      >
        <NotAvailableCTA
          contentType="vault"
          error={error}
          onBackToHome={handleBackToHome}
        />
      </SharedContentLayout>
    );
  }

  return (
    <SharedContentLayout 
      title={vaultData.title} 
      contentType="vault"
      onBackToHome={handleBackToHome}
    >
      <SharedVaultCard vaultData={vaultData} />
    </SharedContentLayout>
  );
};

export default SharedVaultPage;
