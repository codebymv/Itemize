import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { itemizeGraphqlError } from '../common/graphql-error';
import { PG_POOL } from '../database/database.module';
import { isCapability, isPilot } from './capabilities';
import { LaunchEnrollment, LaunchOrganization, SetLaunchEnrollmentInput } from './launch.types';
import { canApprove, cardOnFileSql } from './policy';

const invalid = (message: string, field: string) => itemizeGraphqlError(message, 'BAD_USER_INPUT', { field });

type Db = Pick<Pool | PoolClient, 'query'>;
type OrganizationRow = {
  id: number;
  name: string;
  launch_legacy: boolean;
  plan: string | null;
  subscription_status: string | null;
  card_on_file: boolean;
  owner_email: string | null;
};

const ORGANIZATION = `o.id, o.name, o.launch_legacy, o.plan, o.subscription_status,
  ${cardOnFileSql('o')} AS card_on_file,
  (SELECT u.email FROM organization_members m JOIN users u ON u.id = m.user_id
    WHERE m.organization_id = o.id AND m.role = 'owner' ORDER BY m.user_id LIMIT 1) AS owner_email`;

/** Enrolls one organization in one pilot, and records who did it and why. */
@Injectable()
export class LaunchEnrollmentService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async organization(organizationId: number, db: Db = this.pool): Promise<LaunchOrganization> {
    const found = await db.query<OrganizationRow>(`SELECT ${ORGANIZATION} FROM organizations o WHERE o.id = $1`, [organizationId]);
    if (!found.rows[0]) throw itemizeGraphqlError('Organization not found', 'NOT_FOUND');
    return (await this.withEnrollments(found.rows, db))[0];
  }

  /** Finds organizations by id, name, or the email address of anyone in them. Twenty at most. */
  async search(term: string): Promise<LaunchOrganization[]> {
    const text = term?.trim() ?? '';
    const id = /^\d{1,9}$/.test(text) ? Number(text) : null;
    const length = Array.from(text).length;
    if (length > 200 || (id === null && length < 2)) {
      throw invalid('Search by organization id, name or member email', 'search');
    }
    const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
    const found = await this.pool.query<OrganizationRow>(
      `SELECT ${ORGANIZATION} FROM organizations o
        WHERE o.id = $2 OR o.name ILIKE $1 OR o.slug ILIKE $1
           OR EXISTS (SELECT 1 FROM organization_members m JOIN users u ON u.id = m.user_id
                       WHERE m.organization_id = o.id AND u.email ILIKE $1)
        ORDER BY (o.id = $2) DESC NULLS LAST, o.id DESC LIMIT 20`,
      [pattern, id],
    );
    return this.withEnrollments(found.rows, this.pool);
  }

  async set(actorUserId: number, input: SetLaunchEnrollmentInput): Promise<LaunchOrganization> {
    if (input.enabled && !canApprove(actorUserId)) {
      throw itemizeGraphqlError('Only the designated approver can grant access', 'FORBIDDEN');
    }
    if (!isCapability(input.capability) || !isPilot(input.capability)) {
      throw invalid('Only a pilot can be enrolled. The launch set is configured for the environment.', 'capability');
    }
    const reason = input.reason?.trim() ?? '';
    const length = Array.from(reason).length;
    if (length < 8 || length > 500) throw invalid('Give a reason of 8 to 500 characters', 'reason');
    const expiresAt = input.expiresAt ?? null;
    if (expiresAt && !(expiresAt.getTime() > Date.now())) throw invalid('The expiry must be in the future', 'expiresAt');

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query('SELECT id FROM organizations WHERE id = $1 FOR UPDATE', [input.organizationId]);
      if (!locked.rows[0]) throw itemizeGraphqlError('Organization not found', 'NOT_FOUND');
      await client.query(
        `INSERT INTO launch_enrollments (organization_id, capability, enabled, expires_at, reason, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (organization_id, capability) DO UPDATE
           SET enabled = EXCLUDED.enabled, expires_at = EXCLUDED.expires_at, reason = EXCLUDED.reason,
               updated_by = EXCLUDED.updated_by, updated_at = CURRENT_TIMESTAMP`,
        [input.organizationId, input.capability, input.enabled, expiresAt, reason, actorUserId],
      );
      await client.query(
        `INSERT INTO launch_enrollment_audit (organization_id, capability, enabled, expires_at, reason, actor_user_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [input.organizationId, input.capability, input.enabled, expiresAt, reason, actorUserId],
      );
      const result = await this.organization(input.organizationId, client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async withEnrollments(organizations: OrganizationRow[], db: Db): Promise<LaunchOrganization[]> {
    if (organizations.length === 0) return [];
    const enrollments = await db.query<LaunchEnrollment & { organization_id: number }>(
      `SELECT organization_id, capability, enabled, expires_at AS "expiresAt", reason, updated_at AS "updatedAt",
              (enabled AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)) AS active
         FROM launch_enrollments WHERE organization_id = ANY($1::int[]) ORDER BY capability`,
      [organizations.map((organization) => organization.id)],
    );
    return organizations.map((organization) => ({
      organizationId: organization.id,
      name: organization.name,
      ownerEmail: organization.owner_email,
      grandfathered: organization.launch_legacy,
      plan: organization.plan ?? 'free',
      subscriptionStatus: organization.subscription_status ?? 'none',
      cardOnFile: organization.card_on_file === true,
      enrollments: enrollments.rows
        .filter((enrollment) => Number(enrollment.organization_id) === Number(organization.id))
        .map(({ organization_id: _organization, ...enrollment }) => enrollment),
    }));
  }
}
