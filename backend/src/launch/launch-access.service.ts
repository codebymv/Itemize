import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module';
import { Capability } from './capabilities';
import { enabled, loadPolicy, PolicyState, preserving, readable, switchedOff } from './policy';

/** Answers "may this caller use these capabilities?" for the guard, the interceptor and the projection. */
@Injectable()
export class LaunchAccess {
  private readonly perRequest = new WeakMap<object, Map<string, Promise<PolicyState | undefined>>>();

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The caller's standing in one organization. Read once per request. */
  state(request: object, userId: number, organizationId?: number): Promise<PolicyState | undefined> {
    const key = `${userId}:${organizationId ?? 'default'}`;
    const cache = this.perRequest.get(request) ?? new Map<string, Promise<PolicyState | undefined>>();
    this.perRequest.set(request, cache);
    const cached = cache.get(key);
    if (cached) return cached;
    const loaded = loadPolicy(this.pool, userId, organizationId);
    cache.set(key, loaded);
    return loaded;
  }

  async email(userId: number): Promise<string | undefined> {
    const result = await this.pool.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId]);
    return result.rows[0]?.email;
  }

  /**
   * Decides without a database read when every organization is treated as it
   * was before the policy. Returns undefined when the caller's standing is needed.
   */
  static withoutState(required: readonly Capability[], write: boolean): boolean | undefined {
    if (!preserving()) return undefined;
    return !write || !required.some(switchedOff);
  }

  static permits(state: PolicyState, required: readonly Capability[], write: boolean): boolean {
    return required.every((capability) =>
      write ? enabled(state, capability, { write }) : readable(state, capability));
  }
}
