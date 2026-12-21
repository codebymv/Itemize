import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCanvasListsViaGraphql,
  getWorkspaceListsViaGraphql,
  getWorkspaceNoteViaGraphql,
  getWorkspaceNotesViaGraphql,
  getWorkspaceWhiteboardViaGraphql,
  getWorkspaceWhiteboardsViaGraphql,
  getWorkspaceWireframeViaGraphql,
  getWorkspaceWireframesViaGraphql,
  updateCanvasPositionsViaGraphql,
  workspaceContentExistsViaGraphql,
} from './workspaceContentGraphql';

vi.mock('@/lib/api', () => ({
  fetchCsrfToken: vi.fn(),
  getApiUrl: vi.fn(() => 'https://api.test.itemize'),
  refreshAuthenticatedSession: vi.fn(),
}));

const list = {
  id: 4,
  userId: 7,
  title: 'Tasks',
  category: 'Work',
  categoryId: 2,
  items: [{ id: 'one', text: 'Ship', completed: false }],
  colorValue: '#3B82F6',
  positionX: 10,
  positionY: 20,
  width: 340,
  height: 265,
  zIndex: 1,
  shareToken: null,
  isPublic: false,
  sharedAt: null,
  createdAt: '2026-07-18T12:00:00.000Z',
  updatedAt: '2026-07-18T12:01:00.000Z',
};

const note = {
  id: 5,
  userId: 7,
  title: 'Plan',
  content: 'Details',
  category: 'Work',
  categoryId: 2,
  colorValue: '#FFFFE0',
  positionX: 30,
  positionY: 40,
  width: 200,
  height: 200,
  zIndex: 2,
  shareToken: null,
  isPublic: false,
  sharedAt: null,
  createdAt: '2026-07-18T12:00:00.000Z',
  updatedAt: '2026-07-18T12:01:00.000Z',
};

const whiteboard = {
  id: 6,
  userId: 7,
  title: 'Sketch',
  category: 'Work',
  categoryId: 2,
  canvasData: '[{"drawMode":true,"paths":[]}]',
  canvasWidth: 750,
  canvasHeight: 620,
  backgroundColor: '#FFFFFF',
  positionX: 50,
  positionY: 60,
  zIndex: 3,
  colorValue: '#3B82F6',
  shareToken: null,
  isPublic: false,
  sharedAt: null,
  createdAt: '2026-07-18T12:00:00.000Z',
  updatedAt: '2026-07-18T12:01:00.000Z',
};

const wireframe = {
  id: 7,
  userId: 7,
  title: 'Flow',
  category: 'Work',
  categoryId: 2,
  flowData:
    '{"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}',
  positionX: 70,
  positionY: 80,
  width: 600,
  height: 600,
  zIndex: 4,
  colorValue: '#3B82F6',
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

describe('workspace content GraphQL consumer', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_GRAPHQL_URL', 'https://graphql.test.itemize/graphql');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('maps whiteboard JSON and casing into the REST envelope', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      response({
        data: {
          workspaceWhiteboards: {
            nodes: [whiteboard],
            pageInfo: {
              page: 1,
              pageSize: 50,
              total: 1,
              totalPages: 1,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        },
      }),
    );
    await expect(getWorkspaceWhiteboardsViaGraphql()).resolves.toMatchObject({
      whiteboards: [{
        id: 6,
        user_id: 7,
        canvas_data: [{ drawMode: true, paths: [] }],
        canvas_width: 750,
        background_color: '#FFFFFF',
        updated_at: whiteboard.updatedAt,
      }],
      pagination: { page: 1, limit: 50, total: 1 },
    });
  });

  it('maps wireframe flow JSON and geometry into the legacy UI envelope', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      response({
        data: {
          workspaceWireframes: {
            nodes: [wireframe],
            pageInfo: {
              page: 1,
              pageSize: 50,
              total: 1,
              totalPages: 1,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        },
      }),
    );
    await expect(getWorkspaceWireframesViaGraphql()).resolves.toMatchObject({
      wireframes: [{
        id: 7,
        user_id: 7,
        flow_data: {
          nodes: [],
          edges: [],
          viewport: { x: 0, y: 0, zoom: 1 },
        },
        position_x: 70,
        width: 600,
        updated_at: wireframe.updatedAt,
      }],
      pagination: { page: 1, limit: 50, total: 1 },
    });
  });

  it('maps list and note pages into the existing REST envelopes', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        response({
          data: {
            workspaceLists: {
              nodes: [list],
              pageInfo: {
                page: 1,
                pageSize: 50,
                total: 1,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        response({
          data: {
            workspaceNotes: {
              nodes: [note],
              pageInfo: {
                page: 1,
                pageSize: 50,
                total: 1,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false,
              },
            },
          },
        }),
      );

    await expect(getWorkspaceListsViaGraphql()).resolves.toMatchObject({
      lists: [{
        id: 4,
        user_id: 7,
        category: 'Work',
        type: 'Work',
        category_id: 2,
        position_x: 10,
        created_at: list.createdAt,
      }],
      pagination: { page: 1, limit: 50, total: 1, hasNext: false },
    });
    await expect(getWorkspaceNotesViaGraphql()).resolves.toMatchObject({
      notes: [{
        id: 5,
        user_id: 7,
        content: 'Details',
        category_id: 2,
        position_y: 40,
        updated_at: note.updatedAt,
      }],
      pagination: { page: 1, limit: 50, total: 1, hasPrev: false },
    });
  });

  it('walks every bounded list page for the canvas surface', async () => {
    const pageInfo = {
      pageSize: 100,
      total: 2,
      totalPages: 2,
      hasPreviousPage: false,
    };
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        response({
          data: {
            workspaceLists: {
              nodes: [list],
              pageInfo: {
                ...pageInfo,
                page: 1,
                hasNextPage: true,
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        response({
          data: {
            workspaceLists: {
              nodes: [{ ...list, id: 6, title: 'Second' }],
              pageInfo: {
                ...pageInfo,
                page: 2,
                hasNextPage: false,
                hasPreviousPage: true,
              },
            },
          },
        }),
      );

    const result = await getCanvasListsViaGraphql();
    expect(result.map((entry) => entry.id)).toEqual([4, 6]);
    const bodies = vi.mocked(fetch).mock.calls.map((call) =>
      JSON.parse(String((call[1] as RequestInit).body)),
    );
    expect(bodies.map((body) => body.variables.page.page)).toEqual([1, 2]);
  });

  it('uses the caller-owned mutation ID for canvas position batches', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({
      data: {
        batchCanvasPositions: {
          updated: [{
            type: 'list',
            id: 4,
            positionX: 12,
            positionY: 20,
            width: 340,
            height: 265,
          }],
          failed: [],
        },
      },
    }));

    await updateCanvasPositionsViaGraphql([{
      type: 'list',
      id: 4,
      position_x: 12,
      position_y: 20,
      width: 340,
      height: 265,
    }], 'position-attempt-1');

    const body = JSON.parse(String(
      (vi.mocked(fetch).mock.calls[0][1] as RequestInit).body,
    ));
    expect(body.variables.input.mutationId).toBe('position-attempt-1');
  });

  it('checks one user-scoped workspace identity for delete reconciliation', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({
      data: { workspaceContentExists: false },
    }));

    await expect(
      workspaceContentExistsViaGraphql('wireframe', 7),
    ).resolves.toBe(false);
    const body = JSON.parse(String(
      (vi.mocked(fetch).mock.calls[0][1] as RequestInit).body,
    ));
    expect(body.variables).toEqual({ type: 'wireframe', id: 7 });
  });

  it('keeps erasers and legacy diagrams unchanged when reading a saved edit', async () => {
    const sketch = {
      paths: [{ drawMode: false, strokeWidth: 4, strokeColor: '#000', paths: [{ x: 2, y: 5 }] }],
      shapes: [],
    };
    const diagram = { nodes: [], edges: [] };
    vi.mocked(fetch)
      .mockResolvedValueOnce(response({
        data: { workspaceWhiteboard: { ...whiteboard, canvasData: JSON.stringify(sketch) } },
      }))
      .mockResolvedValueOnce(response({
        data: { workspaceWireframe: { ...wireframe, flowData: JSON.stringify(diagram) } },
      }));

    expect((await getWorkspaceWhiteboardViaGraphql(6))?.canvas_data).toEqual(sketch);
    expect((await getWorkspaceWireframeViaGraphql(7))?.flow_data).toEqual(diagram);
  });

  it('reads exact records for ambiguous update reconciliation', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(response({ data: { workspaceNote: note } }))
      .mockResolvedValueOnce(response({
        data: { workspaceWhiteboard: whiteboard },
      }))
      .mockResolvedValueOnce(response({
        data: { workspaceWireframe: wireframe },
      }));

    await expect(getWorkspaceNoteViaGraphql(5)).resolves.toMatchObject({
      id: 5,
      content: 'Details',
    });
    await expect(getWorkspaceWhiteboardViaGraphql(6)).resolves.toMatchObject({
      id: 6,
      canvas_data: [{ drawMode: true, paths: [] }],
    });
    await expect(getWorkspaceWireframeViaGraphql(7)).resolves.toMatchObject({
      id: 7,
      flow_data: { nodes: [], edges: [] },
    });
    const bodies = vi.mocked(fetch).mock.calls.map((call) =>
      JSON.parse(String((call[1] as RequestInit).body)),
    );
    expect(bodies.map((body) => body.variables)).toEqual([
      { id: 5 },
      { id: 6 },
      { id: 7 },
    ]);
  });
});
