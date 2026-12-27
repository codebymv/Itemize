import { Context, Query, Resolver } from '@nestjs/graphql';
import { OrganizationScoped, Public } from '../common/metadata';
import { itemizeGraphqlError } from '../common/graphql-error';
import { RequestContextService } from '../request-context/request-context.service';
import { LaunchAccess } from './launch-access.service';
import { projection, signupMode } from './policy';

@Resolver()
export class LaunchResolver {
  constructor(private readonly access: LaunchAccess, private readonly context: RequestContextService) {}

  /** Lets the registration page say up front that an invitation is needed. */
  @Public()
  @Query(() => String)
  registrationMode(): string {
    return signupMode();
  }

  /**
   * What the interface may show for the selected organization. Names only.
   * Every operation is still checked on the server.
   *   legacy     nothing is fenced for this organization
   *   invited    the caller may start a trial, create an organization or buy
   *   name:card  enrolled, and waiting only for a card on file
   *   membersSend  a member may send estimates and invoices here
   */
  @OrganizationScoped()
  @Query(() => [String])
  async workspaceCapabilities(@Context() graphql: { req: object }): Promise<string[]> {
    const identity = this.context.current().identity;
    const organization = this.context.current().organization;
    if (!identity || !organization) throw itemizeGraphqlError('Select an organization to continue', 'ORGANIZATION_REQUIRED');
    const state = await this.access.state(graphql.req, identity.userId, organization.organizationId);
    if (!state) throw itemizeGraphqlError('Select an organization to continue', 'ORGANIZATION_REQUIRED');
    return projection(state);
  }
}
