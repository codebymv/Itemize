import { CallHandler, ExecutionContext, ForbiddenException, Injectable, NestInterceptor } from '@nestjs/common';
import { RequestContextService } from '../request-context/request-context.service';
import { LaunchAccess } from './launch-access.service';
import { httpRule, requires } from './operations';
import { preserving } from './policy';

const refused = () => new ForbiddenException('This feature is unavailable for this workspace.');

/**
 * Applies the product boundary to HTTP routes that carry a session. It runs
 * after the route's own guard has resolved the caller and the organization.
 */
@Injectable()
export class LaunchInterceptor implements NestInterceptor {
  constructor(private readonly access: LaunchAccess, private readonly context: RequestContextService) {}

  async intercept(execution: ExecutionContext, next: CallHandler) {
    if (execution.getType() !== 'http') return next.handle();
    const controller = execution.getClass().name;
    const rule = httpRule(controller, execution.getHandler().name);
    if (rule === undefined) {
      if (preserving()) return next.handle();
      throw refused();
    }
    if (rule === 'open' || rule === 'retained' || !requires(rule)) return next.handle();

    const request = execution.switchToHttp().getRequest<{ method: string }>();
    // Starting an OAuth connection is a GET that changes something.
    const write = request.method !== 'GET' || controller.endsWith('OAuthController');
    const early = LaunchAccess.withoutState(rule, write);
    if (early === true) return next.handle();
    if (early === false) throw refused();

    const { identity, organization } = this.context.current();
    if (!identity || !organization) throw refused();
    const state = await this.access.state(request, identity.userId, organization.organizationId);
    if (!state || !LaunchAccess.permits(state, rule, write)) throw refused();
    return next.handle();
  }
}
