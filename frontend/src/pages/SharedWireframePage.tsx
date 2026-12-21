import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import WireframeCanvas from '@/components/canvas/WireframeCard/WireframeCanvas';
import { SharedItemCard } from '@/components/public/BrandedPublicPage';
import { SharedContentLayout } from '@/components/sharing/SharedContentLayout';
import { NotAvailableCTA } from '@/components/feedback/NotAvailableCTA';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/hooks/use-toast';
import api, { getApiUrl } from '@/lib/api';
import {
  registerSharedContentRevocation,
  registerSharedRealtimeRecovery,
} from '@/lib/sharedRealtime';
import type { FlowData } from '@/types';
import { BRAND_BLUE } from '@/lib/brand';

interface SharedWireframeData {
  id: number;
  title: string;
  category: string;
  flow_data: FlowData;
  width: number;
  height: number;
  color_value: string;
  created_at: string;
  updated_at: string;
  creator_name: string;
  type: 'wireframe';
}

const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } })?.response?.status;

const SharedWireframePage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [wireframe, setWireframe] = useState<SharedWireframeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    const originalTitle = document.title;
    const load = async () => {
      if (!token) {
        setError('Invalid share link');
        setLoading(false);
        return;
      }
      try {
        const response = await api.get<SharedWireframeData>(
          `/api/shared/wireframe/${token}`,
        );
        setWireframe(response.data);
        document.title = `${response.data.title} on Itemize`;
        const metaDescription = document.querySelector('meta[name="description"]');
        if (metaDescription) {
          metaDescription.setAttribute(
            'content',
            `“${response.data.title}” is a wireframe shared by ${response.data.creator_name} with Itemize.`,
          );
        }
      } catch (loadError) {
        const status = statusOf(loadError);
        setError(status === 429
          ? 'Too many requests. Please try again later.'
          : status === 404
            ? 'This shared wireframe is no longer available or the link is invalid.'
            : 'Failed to load shared content. Please try again later.');
      } finally {
        setLoading(false);
      }
    };
    void load();
    return () => {
      document.title = originalTitle;
    };
  }, [token]);

  useEffect(() => {
    if (!token || !wireframe?.id) return;
    const socket: Socket = io(getApiUrl(), {
      transports: ['websocket', 'polling'],
      timeout: 20_000,
      withCredentials: true,
      autoConnect: false,
    });
    const markUnavailable = () => {
      setIsConnected(false);
      setError('This shared wireframe is no longer available.');
      setWireframe(null);
    };
    const recovery = registerSharedRealtimeRecovery(
      socket,
      'wireframe',
      token,
      {
        refetch: async () => {
          const latest = await api.get<SharedWireframeData>(
            `/api/shared/wireframe/${token}`,
          );
          setWireframe(latest.data);
        },
        onLiveChange: setIsConnected,
        onUnavailable: markUnavailable,
        onRecoveryError: () => {
          toast({
            title: 'Connection Error',
            description: 'Live updates unavailable. Showing last loaded content.',
            variant: 'destructive',
          });
        },
      },
    );
    socket.on('wireframeUpdated', (update) => {
      recovery.acceptUpdate(() => {
        if (update?.type === 'wireframeDeleted') {
          setError('This wireframe has been deleted by the owner.');
          setWireframe(null);
          return;
        }
        if (update?.type === 'wireframeUpdated' && update.data) {
          setWireframe((current) => current
            ? {
                ...current,
                title: update.data.title ?? current.title,
                category: update.data.category ?? current.category,
                flow_data: update.data.flow_data ?? current.flow_data,
                color_value:
                  update.data.color_value ?? current.color_value,
                updated_at: update.data.updated_at ?? current.updated_at,
              }
            : current);
        }
      });
    });
    const unregisterRevocation = registerSharedContentRevocation(
      socket,
      'wireframe',
      markUnavailable,
    );
    socket.connect();
    return () => {
      unregisterRevocation();
      recovery.unregister();
      socket.disconnect();
    };
  }, [token, wireframe?.id, toast]);

  const back = () => navigate('/');
  if (loading) {
    return (
      <SharedContentLayout
        title="Loading..."
        contentType="wireframe"
        onBackToHome={back}
        showCTA={false}
      >
        <div className="flex items-center justify-center py-12">
          <Spinner size="xl" variant="brand" />
        </div>
      </SharedContentLayout>
    );
  }
  if (error || !wireframe) {
    return (
      <SharedContentLayout
        title="Error"
        contentType="wireframe"
        onBackToHome={back}
        showCTA={false}
        isError
      >
        <NotAvailableCTA
          contentType="wireframe"
          error={error ?? undefined}
          onBackToHome={back}
        />
      </SharedContentLayout>
    );
  }
  return (
    <SharedContentLayout
      title={wireframe.title}
      contentType="wireframe"
      onBackToHome={back}
    >
      <SharedItemCard
        title={wireframe.title}
        contentType="wireframe"
        category={wireframe.category || 'General'}
        creatorName={wireframe.creator_name}
        createdAt={wireframe.created_at}
        isLive={isConnected}
        accentColor={wireframe.color_value || BRAND_BLUE}
        className="mx-auto w-full max-w-5xl text-left"
        contentClassName="p-3 sm:p-5"
      >
        <div className="overflow-hidden rounded-lg border border-border">
          <WireframeCanvas
            flowData={wireframe.flow_data}
            readOnly
            height={Math.min(Math.max(wireframe.height || 600, 400), 800)}
          />
        </div>
      </SharedItemCard>
    </SharedContentLayout>
  );
};

export default SharedWireframePage;
