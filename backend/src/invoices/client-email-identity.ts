import { TransactionalEmailSender } from '../common/branded-transactional-email';
import { publicLogoUrl, storedLogo } from '../invoice-logo-cleanup/invoice-logo-file';

/** Whose name and logo stand at the top of an email to a client. Undefined leaves the app's own. */
export const clientEmailIdentity = (
  businessName: unknown,
  logoUrl: unknown,
): TransactionalEmailSender | undefined => {
  const name = typeof businessName === 'string' ? businessName.trim() : '';
  if (!name) return undefined;
  const logo = storedLogo(logoUrl);
  return { name, logo: logo ? { url: publicLogoUrl(logo), width: logo.width, height: logo.height } : null };
};
