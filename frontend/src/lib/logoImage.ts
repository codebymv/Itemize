/** What the server takes. */
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
/** Sharp at the size a logo prints, with nothing left over. */
const EDGES = [1000, 700, 450];

export const LOGO_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.svg';

/** Its message is written for the person who chose the file. */
export class LogoImageError extends Error {}

const load = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new LogoImageError("This picture can't be read. Save it as a PNG or JPG and try again."));
  image.src = url;
});

const encode = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((resolve) => {
  canvas.toBlob(resolve, type, 0.92);
});

/** True when nothing darker than near white would reach the page. */
const vanishesOnWhite = (pixels: Uint8ClampedArray): boolean => {
  for (let at = 0; at < pixels.length; at += 4) {
    const cover = pixels[at + 3] / 255;
    const light = 0.2126 * pixels[at] + 0.7152 * pixels[at + 1] + 0.0722 * pixels[at + 2];
    if (255 - light > 0 && (255 - light) * cover > 24) return false;
  }
  return true;
};

/**
 * Turns the picture someone chose into one that prints on a PDF and opens in
 * any mail app: a PNG, or a JPG when it was one, turned the right way up and
 * no larger than it needs to be.
 */
export const prepareLogo = async (file: File): Promise<File> => {
  if (file.size > MAX_SOURCE_BYTES) throw new LogoImageError('Choose a picture smaller than 15 MB.');
  const vector = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  const source = URL.createObjectURL(vector && !file.type ? new Blob([file], { type: 'image/svg+xml' }) : file);
  try {
    const image = await load(source);
    // A vector picture can come without a size of its own.
    const natural = { width: image.naturalWidth || 300, height: image.naturalHeight || 150 };
    const longest = Math.max(natural.width, natural.height);
    const type = file.type === 'image/jpeg' || file.type === 'image/jpg' ? 'image/jpeg' : 'image/png';
    for (const edge of EDGES) {
      const scale = vector ? edge / longest : Math.min(1, edge / longest);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(natural.width * scale));
      canvas.height = Math.max(1, Math.round(natural.height * scale));
      const context = canvas.getContext('2d');
      if (!context) break;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      if (vanishesOnWhite(context.getImageData(0, 0, canvas.width, canvas.height).data)) {
        throw new LogoImageError('This logo is too light to show on white paper. Choose a darker version.');
      }
      const blob = await encode(canvas, type);
      if (blob && blob.size <= MAX_UPLOAD_BYTES) {
        return new File([blob], type === 'image/jpeg' ? 'logo.jpg' : 'logo.png', { type });
      }
    }
  } finally {
    URL.revokeObjectURL(source);
  }
  throw new LogoImageError("This picture can't be used. Save it as a PNG or JPG and try again.");
};
