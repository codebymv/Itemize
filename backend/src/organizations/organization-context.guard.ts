import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { GqlExecutionContext } from '@nestjs/graphql';
import { Reflector } from '@nestjs/core';
import { GraphQLResolveInfo } from 'graphql';
import { ORGANIZATION_SCOPED_KEY } from '../common/metadata';
import { AuthenticatedGraphqlRequest } from '../auth/graphql-auth.guard';
import { itemizeGraphqlError } from '../common/graphql-error';
import { RequestContextService } from '../request-context/request-context.service';
import { OrganizationContextService } from './organization-context.service';
import { READ_ONLY_MEMBER, READ_ONLY_MESSAGE, refusedToReadOnly } from './read-only-member';

@Injectable()
export class OrganizationContextGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly organizations: OrganizationContextService,
    private readonly requestContext: RequestContextService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType<string>() !== 'graphql') return true;

    const isOrganizationScoped =
      this.reflector.getAllAndOverride<boolean>(ORGANIZATION_SCOPED_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
    if (!isOrganizationScoped) return true;

    const graphql = GqlExecutionContext.create(context);
    const request = graphql.getContext<{
      req: AuthenticatedGraphqlRequest;
    }>().req;
    const userId = request.user?.id;
    if (!userId) return false;

    const organization = await this.organizations.resolve(
      userId,
      request.headers['x-organization-id'],
    );
    this.requestContext.setOrganization(organization);
    // Here, because the role is known here first: before the plan is asked, and whatever the workspace's age.
    const { fieldName, operation } = graphql.getInfo<GraphQLResolveInfo>();
    if (operation.operation === 'mutation' && refusedToReadOnly(organization.organizationRole, fieldName)) {
      throw itemizeGraphqlError(READ_ONLY_MESSAGE, 'FORBIDDEN', { reason: READ_ONLY_MEMBER });
    }
    return true;
  }
}
