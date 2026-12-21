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
  caption?: string;
  /** Set on the first picture only; everything below the fold loads when it is near. */
  priority?: boolean;
  className?: string;
}

/** A real Itemize screen in a frame. Sample customers only. */
export default function ProductPicture({ src, width, height, alt, phone, caption, priority, className }: ProductPictureProps) {
  return (
    <figure className={className}>
      <div className={cn('overflow-hidden rounded-2xl border border-border bg-white', priority ? 'shadow-xl shadow-blue-950/10' : 'shadow-sm')}>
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
      </div>
      {caption && <figcaption className="mt-3 text-center text-sm text-muted-foreground">{caption}</figcaption>}
    </figure>
  );
}
