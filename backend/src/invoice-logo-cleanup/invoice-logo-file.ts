import { publicApiOrigin } from '../common/public-api-origin';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const NAME = new RegExp(
  `^logo-\\d{1,10}-(?:business-\\d{1,10}|settings)-${UUID}(?:-(\\d{1,4})x(\\d{1,4}))?\\.(png|jpg|gif|webp)$`,
);
const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
};

/** Bounds that keep one picture from filling the memory of the PDF renderer. */
export const MAX_LOGO_EDGE = 4_096;

export type LogoFile = { name: string; contentType: string; width: number | null; height: number | null };

/** The parts of a stored logo's own name, or null for anything this app did not name. */
export const logoFile = (name: string): LogoFile | null => {
  const match = NAME.exec(name);
  return match ? {
    name,
    contentType: CONTENT_TYPES[match[3]],
    width: match[1] ? Number(match[1]) : null,
    height: match[2] ? Number(match[2]) : null,
  } : null;
};

export const logoHost = (): string => {
  const bucket = process.env.AWS_S3_BUCKET?.trim() || 'itemize-uploads';
  const region = process.env.AWS_REGION?.trim() || 'us-west-2';
  return `${bucket}.s3.${region}.amazonaws.com`;
};

/** The file behind a saved logo address. Null unless it is in this app's own storage. */
export const storedLogo = (logoUrl: unknown): LogoFile | null => {
  if (typeof logoUrl !== 'string') return null;
  const local = /^\/uploads\/logos\/([^/]+)$/.exec(logoUrl.trim());
  if (local) return logoFile(local[1]);
  try {
    const url = new URL(logoUrl.trim());
    if (url.protocol !== 'https:' || url.host !== logoHost()
      || url.username || url.password || url.search || url.hash) return null;
    return logoFile(/^\/logos\/([^/]+)$/.exec(url.pathname)?.[1] ?? '');
  } catch {
    return null;
  }
};

/**
 * The address a client's mail app can open. The storage bucket does not have
 * to be public, so the picture is always served by this API.
 */
export const publicLogoUrl = (logo: LogoFile): string =>
  `${publicApiOrigin()}/api/invoices/logos/${logo.name}`;

/** Pixel size of a PNG or JPEG, read from its header. */
export const imageSize = (buffer: Buffer): { width: number; height: number } | null => {
  if (buffer.length >= 24 && buffer.readUInt32BE(0) === 0x89504e47) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer.length < 4 || buffer.readUInt16BE(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 9 <= buffer.length) {
    if (buffer[at] !== 0xff) return null;
    const marker = buffer[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    // A frame header carries the size. C4, C8 and CC share its range and are other tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buffer.readUInt16BE(at + 5), width: buffer.readUInt16BE(at + 7) };
    }
    at += 2 + buffer.readUInt16BE(at + 2);
  }
  return null;
};
