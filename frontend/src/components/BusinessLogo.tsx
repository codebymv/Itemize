import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { getAssetUrl } from '@/lib/api';

interface BusinessLogoProps {
  src: string | null | undefined;
  /** Empty where the business name stands beside it. */
  alt?: string;
  className?: string;
  style?: CSSProperties;
  /** Shown without a logo, or when its file is gone. */
  fallback?: ReactNode;
}

/** A business's own logo, from wherever it is stored. */
export function BusinessLogo({ src, alt = '', className, style, fallback = null }: BusinessLogoProps) {
  const url = src?.startsWith('blob:') ? src : getAssetUrl(src);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (!url || failed) return <>{fallback}</>;
  return <img src={url} alt={alt} className={className} style={style} onError={() => setFailed(true)} />;
}
