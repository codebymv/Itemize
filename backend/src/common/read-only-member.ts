import { RequestContextService } from '../request-context/request-context.service';
import { itemizeGraphqlError } from './graphql-error';

/**
 * Somebody who may only look changes nothing. The launch policy never fences an operation that
 * stops or removes something, for any member, so such an operation has to ask this itself.
 */
export function refuseReadOnlyMember(context: RequestContextService): void {
  if (context.current().organization?.organizationRole !== 'viewer') return;
  throw itemizeGraphqlError('You can look at this workspace, but not change it', 'FORBIDDEN', { reason: 'READ_ONLY_MEMBER' });
}
