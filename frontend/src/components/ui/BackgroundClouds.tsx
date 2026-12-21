import React, { useState, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { getReduceMotionPreference } from '@/lib/userPreferences';
import FallingClouds3D from './FallingClouds3D';

interface BackgroundCloudsProps {
  cloudCount?: number;
  className?: string;
}

const BackgroundClouds: React.FC<BackgroundCloudsProps> = ({
  cloudCount = 4,
  className,
}) => {
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const system = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const mobile = /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(navigator.userAgent);
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      if (mobile || window.innerWidth <= 1024 || system?.matches || getReduceMotionPreference()) {
        setDimensions(null);
        return;
      }
      // Keep the decorative WebGL import off the first paint.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          setDimensions({ width: window.innerWidth, height: window.innerHeight });
        });
      });
    };

    update();
    window.addEventListener('resize', update);
    window.addEventListener('storage', update);
    system?.addEventListener('change', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', update);
      window.removeEventListener('storage', update);
      system?.removeEventListener('change', update);
    };
  }, []);

  if (!dimensions) return null;

  return (
    <div
      aria-hidden="true"
      className={cn(
        'fixed pointer-events-none z-0 overflow-hidden opacity-[0.12] dark:opacity-[0.08]',
        className,
      )}
      style={{
        top: '80px', // Start below navbar (adjust based on your navbar height)
        left: 0,
        right: 0,
        bottom: '0', // End at the bottom of the viewport
      }}
    >
      <FallingClouds3D
        width={dimensions.width}
        height={dimensions.height - 80} // Subtract navbar height
        cloudCount={cloudCount}
      />
    </div>
  );
};

export default React.memo(BackgroundClouds);
