import { useRef } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import { useElementSize } from '@/hooks/useElementSize';

// Keep the worker on the same origin as the application.
pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

export { Document };

export function ResponsivePdfPage({ pageNumber }: { pageNumber: number }) {
  // Mount with the page, after the document loads. The host shares the
  // percentage-based field overlay's width, excluding scrollbars and padding.
  const host = useRef<HTMLDivElement>(null);
  const { width } = useElementSize(host);
  const pageWidth = Math.floor(width);

  return (
    <div ref={host} className="w-full">
      {pageWidth > 0 && (
        <Page
          pageNumber={pageNumber}
          width={pageWidth}
          renderTextLayer={false}
          renderAnnotationLayer={false}
        />
      )}
    </div>
  );
}
