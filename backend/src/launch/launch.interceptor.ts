import { CallHandler, ExecutionContext, ForbiddenException, Injectable, NestInterceptor } from '@nestjs/common';
import { READ_ONLY_MEMBER, READ_ONLY_MESSAGE, refusedToReadOnly } from '../organizations/read-only-member';
import { RequestContextService } from '../request-context/request-context.service';
import { LaunchAccess } from './launch-access.service';
import { httpRule, requires } from './operations';
import { preserving } from './policy';

/** Starting an OAuth connection is a GET that changes something. */
export const changesOverHttp = (method: string, controller: string): boolean =>
  method !== 'GET' || controller.endsWith('OAuthController');

const refused = () => new ForbiddenException('This feature is unavailable for this workspace.');

/**
 * Applies the product boundary to HTTP routes that carry a session. It runs
 * after the route's own guard has resolved the caller and the organization, so it
 * is also where a member who may only look is stopped (see read-only-member.ts).
 */
@Injectable()
export class LaunchInterceptor implements NestInterceptor {
  constructor(private readonly access: LaunchAccess, private readonly context: RequestContextService) {}

  async intercept(execution: ExecutionContext, next: CallHandler) {
    if (execution.getType() !== 'http') return next.handle();
    const controller = execution.getClass().name;
    const handler = execution.getHandler().name;
    const request = execution.switchToHttp().getRequest<{ method: string }>();
    const write = changesOverHttp(request.method, controller);
    const { identity, organization } = this.context.current();
    if (write && refusedToReadOnly(organization?.organizationRole, handler)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', reason: READ_ONLY_MEMBER, message: READ_ONLY_MESSAGE });
    }

    const rule = httpRule(controller, handler);
    if (rule === undefined) {
      if (preserving()) return next.handle();
      throw refused();
    }
    if (rule === 'open' || rule === 'retained' || !requires(rule)) return next.handle();

    const early = LaunchAccess.withoutState(rule, write);
    if (early === true) return next.handle();
    if (early === false) throw refused();

    if (!identity || !organization) throw refused();
    const state = await this.access.state(request, identity.userId, organization.organizationId);
    if (!state || !LaunchAccess.permits(state, rule, write)) throw refused();
    return next.handle();
  }
}
