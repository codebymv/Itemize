import { Lock } from 'lucide-react';

import { cn } from '@/lib/utils';

interface Picture {
  src: string;
  /** Real pixel size, so the space is reserved before the picture loads. */
  width: number;
  height: number;
}

interface ProductPictureProps extends Picture {
  alt: string;
  /** Shown below 640px, where the desktop picture would be too small to read. */
  phone?: Picture;
  /** A browser window for the computer screens, a phone for the phone screens. */
  frame: 'browser' | 'phone';
  caption?: string;
  /** Set on the first picture only; everything below the fold loads when it is near. */
  priority?: boolean;
  className?: string;
}

/** A real Itemize screen in its window or phone. Sample customers only. */
export default function ProductPicture({ src, width, height, alt, phone, frame, caption, priority, className }: ProductPictureProps) {
  const browser = frame === 'browser';
  const picture = (
    <picture>
      {phone && <source media="(max-width: 639px)" srcSet={phone.src} width={phone.width} height={phone.height} />}
      <img
        src={src}
        alt={alt}
        width={width}
        height={height}
        loading={priority ? 'eager' : 'lazy'}
        decoding={priority ? 'sync' : 'async'}
        {...(priority ? { fetchpriority: 'high' } : {})}
        className="block h-auto w-full"
      />
    </picture>
  );

  return (
    <figure className={cn(browser && 'screenshot-perspective', className)}>
      {browser ? (
        <div className="screenshot-tilt overflow-hidden rounded-xl border border-gray-200 bg-white shadow-[0_20px_60px_-15px_rgba(0,0,0,0.18),0_10px_30px_-10px_rgba(0,0,0,0.1)] dark:border-slate-600 dark:bg-slate-800 dark:shadow-[0_20px_60px_-15px_rgba(0,0,0,0.6)]">
          <div aria-hidden="true" className="flex items-center gap-3 border-b border-gray-200 bg-gray-100 px-4 py-2.5 dark:border-slate-600 dark:bg-slate-700">
            <div className="flex gap-1.5">
              <span className="size-3 rounded-full bg-red-400/80" />
              <span className="size-3 rounded-full bg-yellow-400/80" />
              <span className="size-3 rounded-full bg-green-400/80" />
            </div>
            <div className="mx-2 flex flex-1 items-center justify-center gap-1.5 rounded-md bg-white px-3 py-1 text-xs font-medium text-gray-600 shadow-sm sm:mx-4 dark:bg-slate-600 dark:text-slate-200">
              <Lock className="size-3" />itemize.cloud
            </div>
          </div>
          {picture}
        </div>
      ) : (
        <div className="overflow-hidden rounded-[2.25rem] border-[7px] border-slate-900 bg-white shadow-[0_20px_50px_-15px_rgba(0,0,0,0.3)] dark:border-slate-950 dark:ring-1 dark:ring-slate-500">
          {picture}
        </div>
      )}
      {caption && <figcaption className="mt-5 text-center text-sm text-muted-foreground">{caption}</figcaption>}
    </figure>
  );
}
