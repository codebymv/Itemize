import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { getApiUrl, getAssetUrl } from '@/lib/api';
import { BusinessLogo } from './BusinessLogo';

const NAME = 'logo-4-business-7-3f0c1a52-7b1e-4c57-9a35-0c9f3b0f7a11-640x200.png';

describe('BusinessLogo', () => {
  it('reads a stored logo through the API, wherever it is kept', () => {
    const served = `${getApiUrl()}/api/invoices/logos/${NAME}`;
    expect(getAssetUrl(`https://bucket.s3.us-west-2.amazonaws.com/logos/${NAME}`)).toBe(served);
    expect(getAssetUrl(`/uploads/logos/${NAME}`)).toBe(served);
    expect(getAssetUrl(`https://elsewhere.example/logos/${NAME}`)).toBe(`https://elsewhere.example/logos/${NAME}`);
    render(<BusinessLogo src={`/uploads/logos/${NAME}`} alt="Alder Studio" />);
    expect(screen.getByRole('img', { name: 'Alder Studio' })).toHaveAttribute('src', served);
  });

  it('shows a picture that was only just chosen', () => {
    render(<BusinessLogo src="blob:https://itemize.cloud/1" alt="New logo" />);
    expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:https://itemize.cloud/1');
  });

  it('gives way to its fallback without a logo, or when the file is gone', () => {
    const { rerender } = render(<BusinessLogo src={undefined} fallback="No logo" />);
    expect(screen.getByText('No logo')).toBeInTheDocument();
    rerender(<BusinessLogo src={`/uploads/logos/${NAME}`} alt="Alder" fallback="No logo" />);
    fireEvent.error(screen.getByRole('img'));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('No logo')).toBeInTheDocument();
  });
});
