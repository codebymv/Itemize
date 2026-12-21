import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchCsrfToken } from '@/lib/api';
import {
  createWorkspaceNoteViaGraphql,
  deleteWorkspaceNoteViaGraphql,
  updateWorkspaceNoteViaGraphql,
} from './workspaceNoteMutationsGraphql';

vi.mock('@/lib/api', () => ({
  fetchCsrfToken: vi.fn(),
  getApiUrl: vi.fn(() => 'https://api.test.itemize'),
  refreshAuthenticatedSession: vi.fn(),
}));

const mutationId = 'e1ccf127-fbea-4c3f-a3d5-c6d6ee993e0c';
const note = {
  id: 9,
  userId: 7,
  title: 'Plan',
  content: 'Details',
  category: 'General',
  categoryId: 1,
  colorValue: '#3B82F6',
  positionX: 20,
  positionY: 30,
  width: 570,
  height: 350,
  zIndex: 0,
  shareToken: null,
  isPublic: false,
  sharedAt: null,
  createdAt: '2026-07-18T12:00:00.000Z',
  updatedAt: '2026-07-18T12:01:00.000Z',
};

const response = (payload: unknown): Response =>
  ({
    ok: true,
    status: 200,
    json: vi.fn().mockResolvedValue(payload),
  }) as unknown as Response;

describe('workspace note GraphQL mutation consumer', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_GRAPHQL_URL', 'https://graphql.test.itemize/graphql');
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('crypto', { randomUUID: vi.fn(() => mutationId) });
    vi.mocked(fetchCsrfToken).mockResolvedValue('note-csrf');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('maps mutation casing, stable IDs, CSRF, and legacy responses', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        response({ data: { createWorkspaceNote: note } }),
      )
      .mockResolvedValueOnce(
        response({
          data: {
            updateWorkspaceNote: { ...note, content: 'Changed' },
          },
        }),
      )
      .mockResolvedValueOnce(
        response({ data: { deleteWorkspaceNote: { deletedId: 9 } } }),
      );

    await expect(
      createWorkspaceNoteViaGraphql({
        title: 'Plan',
        color_value: '#3B82F6',
        position_x: 20,
        position_y: 30,
      }, mutationId),
    ).resolves.toMatchObject({
      id: 9,
      user_id: 7,
      color_value: '#3B82F6',
      position_x: 20,
      category_id: 1,
    });
    await updateWorkspaceNoteViaGraphql(9, { content: 'Changed' });
    await expect(deleteWorkspaceNoteViaGraphql(9)).resolves.toEqual({
      message: 'Note deleted successfully',
    });

    const bodies = vi.mocked(fetch).mock.calls.map((call) =>
      JSON.parse(String((call[1] as RequestInit).body)),
    );
    expect(bodies[0].variables).toEqual({
      input: {
        idempotencyKey: mutationId,
        title: 'Plan',
        colorValue: '#3B82F6',
        positionX: 20,
        positionY: 30,
      },
    });
    expect(bodies[1].variables).toEqual({
      id: 9,
      input: { mutationId, content: 'Changed' },
    });
    expect(bodies[2].variables).toEqual({ id: 9, mutationId });
    expect(fetchCsrfToken).toHaveBeenCalledTimes(3);
  });

  it('confirms a lost update response from the exact note record', async () => {
    const lostResponse = new TypeError('connection lost');
    vi.mocked(fetch)
      .mockRejectedValueOnce(lostResponse)
      .mockResolvedValueOnce(response({
        data: {
          workspaceNote: { ...note, title: 'Confirmed' },
        },
      }));

    await expect(
      updateWorkspaceNoteViaGraphql(9, { title: 'Confirmed' }),
    ).resolves.toMatchObject({ id: 9, title: 'Confirmed' });
    const reconciliation = JSON.parse(String(
      (vi.mocked(fetch).mock.calls[1][1] as RequestInit).body,
    ));
    expect(reconciliation.variables).toEqual({ id: 9 });
    expect(reconciliation.query).toContain('workspaceNote(id: $id)');
  });
  it('carries the client binding through the update document and response', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      response({
        data: {
          updateWorkspaceNote: {
            ...note,
            contactId: 3,
            contactName: 'Casey Sanchez',
            references: [{ entityType: 'invoice', entityId: 23, label: 'INV-23' }],
            archivedAt: null,
          },
        },
      }),
    );

    await expect(
      updateWorkspaceNoteViaGraphql(9, { contact_id: 3 }),
    ).resolves.toMatchObject({
      contact_id: 3, contact_name: 'Casey Sanchez',
      references: [{ entityType: 'invoice', entityId: 23, label: 'INV-23' }],
      archived_at: null,
    });

    const body = JSON.parse(
      String((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body),
    );
    expect(body.query).toContain('contactId contactName');
    expect(body.variables.input.contactId).toBe(3);
  });
});
