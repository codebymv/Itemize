import { eligibleOrganization } from '../launch/policy';
import { contactCapacity, lockContactCreation } from '../contacts/contact-capacity';
import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../database/database.module';
import {
  ContactExportFilter,
  ContactExportRow,
  NormalizedImportContact,
} from './contact-transfer.contract';

export type ContactImportDatabaseResult =
  | {
      kind: 'imported';
      imported: number;
      skipped: number;
      skippedRows: number[];
      replayed: boolean;
    }
  | { kind: 'idempotency_conflict' }
  | {
      kind: 'limit';
      current: number;
      limit: number;
      attempted: number;
    };

type PersonDetails = {
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  phone: string | null;
  street: string | null;
};

/**
 * Without an email, two contacts are the same person only when their name,
 * company, phone and street all match. Two people can share a name.
 */
const personKey = (person: PersonDetails): string => JSON.stringify([
  person.firstName, person.lastName, person.company,
  person.phone?.replace(/\D/g, ''), person.street,
].map((value) => (value ?? '').trim().toLowerCase()));

@Injectable()
export class ContactTransfersRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async exportRows(
    organizationId: number,
    filter: ContactExportFilter,
    limit: number,
  ): Promise<ContactExportRow[]> {
    const clauses = ['organization_id = $1'];
    const parameters: unknown[] = [organizationId];
    const bind = (value: unknown): string => {
      parameters.push(value);
      return `$${parameters.length}`;
    };
    if (filter.status) clauses.push(`status = ${bind(filter.status)}`);
    if (filter.tags?.length) {
      clauses.push(`tags && ${bind(filter.tags)}::text[]`);
    }
    parameters.push(limit);

    const result = await this.pool.query<ContactExportRow>(
      `SELECT
         first_name, last_name, email, phone, company, job_title,
         address->>'street' AS street,
         address->>'city' AS city,
         address->>'state' AS state,
         address->>'zip' AS zip,
         address->>'country' AS country,
         status, source, array_to_string(tags, ';') AS tags, created_at
       FROM contacts
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT $${parameters.length}`,
      parameters,
    );
    return result.rows;
  }

  async importRows(
    organizationId: number,
    userId: number,
    contacts: NormalizedImportContact[],
    skipDuplicates: boolean,
    idempotencyKey: string,
    requestFingerprint: string,
  ): Promise<ContactImportDatabaseResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Each contact looks up its tags. A plan made while those tables were small
      // reads them end to end, so every batch of a long list would take longer.
      await client.query('DISCARD PLANS');
      await client.query('SET LOCAL enable_seqscan = off');
      await lockContactCreation(client, organizationId);
      const receipt = await client.query<{
        request_fingerprint: string;
        imported: number | null;
        skipped: number | null;
        completed_at: Date | null;
      }>(
        `SELECT request_fingerprint, imported, skipped, completed_at
         FROM contact_import_receipts
         WHERE organization_id = $1
           AND requested_by_user_id = $2
           AND idempotency_key = $3`,
        [organizationId, userId, idempotencyKey],
      );
      const existingReceipt = receipt.rows[0];
      if (existingReceipt) {
        if (existingReceipt.request_fingerprint !== requestFingerprint) {
          await client.query('ROLLBACK');
          return { kind: 'idempotency_conflict' };
        }
        if (
          existingReceipt.imported === null
          || existingReceipt.skipped === null
          || existingReceipt.completed_at === null
        ) {
          throw new Error('Contact import receipt is incomplete');
        }
        await client.query('COMMIT');
        return {
          kind: 'imported',
          imported: existingReceipt.imported,
          skipped: existingReceipt.skipped,
          skippedRows: [],
          replayed: true,
        };
      }

      await client.query(
        `INSERT INTO contact_import_receipts (
           organization_id, requested_by_user_id, idempotency_key,
           request_fingerprint
         ) VALUES ($1, $2, $3, $4)`,
        [organizationId, userId, idempotencyKey, requestFingerprint],
      );
      const filtered = await this.filterDuplicates(
        client,
        organizationId,
        contacts,
        skipDuplicates,
      );
      const { limit, current, allowed } = await contactCapacity(client, organizationId, filtered.contacts.length);
      if (!allowed) {
        await client.query('ROLLBACK');
        return {
          kind: 'limit',
          current,
          limit,
          attempted: filtered.contacts.length,
        };
      }

      const insertedIds: number[] = [];
      for (let start = 0; start < filtered.contacts.length; start += 500) {
        const batch = filtered.contacts.slice(start, start + 500);
        const values: unknown[] = [];
        const placeholders = batch.map((contact) => {
          const offset = values.length;
          values.push(
            organizationId,
            contact.firstName,
            contact.lastName,
            contact.email,
            contact.phone,
            contact.company,
            contact.jobTitle,
            JSON.stringify(contact.address),
            contact.status,
            contact.tags,
            userId,
          );
          return `(
            $${offset + 1}, $${offset + 2}, $${offset + 3},
            $${offset + 4}, $${offset + 5}, $${offset + 6},
            $${offset + 7}, $${offset + 8}::jsonb, 'import',
            $${offset + 9}, $${offset + 10}::text[], $${offset + 11}
          )`;
        });
        const inserted = await client.query<{ id: number }>(
          `INSERT INTO contacts (
             organization_id, first_name, last_name, email, phone,
             company, job_title, address, source, status, tags, created_by
           ) VALUES ${placeholders.join(', ')}
           RETURNING id`,
          values,
        );
        insertedIds.push(...inserted.rows.map((row) => Number(row.id)));
      }

      await this.recordDomainEffects(
        client,
        organizationId,
        userId,
        insertedIds,
      );
      await client.query(
        `UPDATE contact_import_receipts
         SET imported = $4, skipped = $5, completed_at = CURRENT_TIMESTAMP
         WHERE organization_id = $1
           AND requested_by_user_id = $2
           AND idempotency_key = $3`,
        [
          organizationId,
          userId,
          idempotencyKey,
          insertedIds.length,
          filtered.skippedRows.length,
        ],
      );
      await client.query('COMMIT');
      return {
        kind: 'imported',
        imported: insertedIds.length,
        skipped: filtered.skippedRows.length,
        skippedRows: filtered.skippedRows,
        replayed: false,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async filterDuplicates(
    client: PoolClient,
    organizationId: number,
    contacts: NormalizedImportContact[],
    skipDuplicates: boolean,
  ): Promise<{ contacts: NormalizedImportContact[]; skippedRows: number[] }> {
    if (!skipDuplicates) return { contacts, skippedRows: [] };
    const emails = contacts
      .map((contact) => contact.email)
      .filter((email): email is string => email !== null);
    const existing = emails.length
      ? await client.query<{ email: string }>(
          `SELECT DISTINCT email
           FROM contacts
           WHERE organization_id = $1 AND email = ANY($2::text[])`,
          [organizationId, emails],
        )
      : { rows: [] };
    const withoutEmail = contacts.some((contact) => contact.email === null)
      ? await client.query<PersonDetails>(
          `SELECT first_name AS "firstName", last_name AS "lastName", company,
                  phone, address->>'street' AS street
           FROM contacts
           WHERE organization_id = $1 AND email IS NULL`,
          [organizationId],
        )
      : { rows: [] };
    const seen = new Set([
      ...existing.rows.map((row) => row.email),
      ...withoutEmail.rows.map(personKey),
    ]);
    const accepted: NormalizedImportContact[] = [];
    const skippedRows: number[] = [];
    for (const contact of contacts) {
      const key = contact.email
        ?? personKey({ ...contact, street: contact.address.street ?? null });
      if (seen.has(key)) {
        skippedRows.push(contact.rowNumber);
        continue;
      }
      accepted.push(contact);
      seen.add(key);
    }
    return { contacts: accepted, skippedRows };
  }

  private async recordDomainEffects(
    client: PoolClient,
    organizationId: number,
    userId: number,
    contactIds: number[],
  ): Promise<void> {
    if (contactIds.length === 0) return;
    await client.query(
      `INSERT INTO workflow_triggers (
         workflow_id, organization_id, contact_id, trigger_type,
         entity_type, entity_id, payload, status, event_key,
         source, occurred_at, next_attempt_at
       )
       SELECT
         NULL, $1, contact_id, 'contact_added',
         'contact', contact_id, '{"source":"import"}'::jsonb, 'queued',
         'domain:contact_added:' || contact_id,
         'domain', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       FROM unnest($2::int[]) AS contact_id CROSS JOIN (SELECT $1::int id) scope WHERE ${eligibleOrganization('scope.id','workflows')}
       ON CONFLICT DO NOTHING`,
      [organizationId, contactIds],
    );
    await client.query(
      `INSERT INTO contact_activities (
         contact_id, user_id, type, title, content
       )
       SELECT
         contact_id, $1, 'system', 'Contact Created',
         jsonb_build_object(
           'action', 'created',
           'source', 'import',
           'by', (SELECT COALESCE(name, email) FROM users WHERE id = $1)
         )
       FROM unnest($2::int[]) AS contact_id`,
      [userId, contactIds],
    );
  }

}
