import api from '@/lib/api';
import { saveFile } from '@/lib/saveFile';

const pdfFilename = (contentDisposition: unknown, fallback: string): string => {
  const match = typeof contentDisposition === 'string'
    ? contentDisposition.match(/filename\s*=\s*"?([^";]+)"?/i)
    : null;
  const candidate = match?.[1]
    ?.trim()
    .replace(/[\\/]/g, '')
    .replace(/^[.\s-]+/, '')
    .slice(0, 124);
  return candidate || fallback;
};

export const getDocumentPdf = async (
  kind: 'invoice' | 'estimate',
  id: number,
  organizationId?: number,
): Promise<{ blob: Blob; filename: string }> => {
  const response = await api.get(`/api/${kind}s/${id}/pdf`, {
    headers: organizationId ? { 'x-organization-id': organizationId.toString() } : {},
    responseType: 'blob',
  });
  const contentType = response.headers?.['content-type'];
  const blob = response.data instanceof Blob
    ? response.data
    : new Blob([response.data], {
      type: typeof contentType === 'string' && contentType ? contentType : 'application/pdf',
    });
  return { blob, filename: pdfFilename(response.headers?.['content-disposition'], `${kind}-${id}.pdf`) };
};

export const downloadDocumentPdf = async (
  kind: 'invoice' | 'estimate',
  id: number,
  organizationId?: number,
): Promise<void> => {
  const { blob, filename } = await getDocumentPdf(kind, id, organizationId);
  saveFile(blob, filename);
};
