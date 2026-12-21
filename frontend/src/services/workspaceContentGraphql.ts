import type { CanvasPositionUpdate } from './api';
import type { FlowData, Whiteboard, Wireframe, WorkspaceReference } from '@/types';
import { graphqlMutationRequest, graphqlRequest } from './graphqlClient';
import { rememberWorkspaceWhiteboardRevision } from './workspaceWhiteboardRevision';
import { rememberWorkspaceWireframeRevision } from './workspaceWireframeRevision';

export type GraphqlPageInfo = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
};

export type WorkspaceContentIdentityType = CanvasPositionUpdate['type'];

export const workspaceContentExistsViaGraphql = async (
  type: WorkspaceContentIdentityType,
  id: number,
): Promise<boolean> => {
  const variables = { type, id };
  const data = await graphqlRequest<
    { workspaceContentExists: boolean },
    typeof variables
  >(
    `query WorkspaceContentExists($type: String!, $id: Int!) {
      workspaceContentExists(type: $type, id: $id)
    }`,
    variables,
  );
  return data.workspaceContentExists;
};

export type GraphqlWorkspaceList = {
  id: number;
  userId: number;
  title: string;
  category: string;
  categoryId: number | null;
  items: Array<{ id: string; text: string; completed: boolean }>;
  colorValue: string | null;
  positionX: number;
  positionY: number;
  width: number | null;
  height: number | null;
  zIndex: number;
  contactId: number | null;
  contactName: string | null;
  references: WorkspaceReference[];
  shareToken: string | null;
  isPublic: boolean;
  sharedAt: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
};

export type GraphqlWorkspaceNote = {
  id: number;
  userId: number;
  title: string;
  content: string;
  category: string;
  categoryId: number | null;
  colorValue: string | null;
  positionX: number;
  positionY: number;
  width: number | null;
  height: number | null;
  zIndex: number;
  contactId: number | null;
  contactName: string | null;
  references: WorkspaceReference[];
  shareToken: string | null;
  isPublic: boolean;
  sharedAt: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
};

export type GraphqlWorkspaceWhiteboard = {
  id: number;
  userId: number;
  title: string;
  category: string;
  categoryId: number | null;
  canvasData: string;
  canvasWidth: number;
  canvasHeight: number;
  backgroundColor: string;
  positionX: number;
  positionY: number;
  zIndex: number;
  colorValue: string | null;
  contactId: number | null;
  contactName: string | null;
  references: WorkspaceReference[];
  shareToken: string | null;
  isPublic: boolean;
  sharedAt: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
};

export type GraphqlWorkspaceWireframe = {
  id: number;
  userId: number;
  title: string;
  category: string;
  categoryId: number | null;
  flowData: string;
  positionX: number;
  positionY: number;
  width: number;
  height: number;
  zIndex: number;
  colorValue: string;
  contactId: number | null;
  contactName: string | null;
  references: WorkspaceReference[];
  shareToken: string | null;
  isPublic: boolean;
  sharedAt: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
};

export type LegacyWorkspaceList = {
  id: number;
  user_id: number;
  title: string;
  category: string;
  type: string;
  category_id: number | null;
  items: Array<{ id: string; text: string; completed: boolean }>;
  color_value: string | null;
  position_x: number;
  position_y: number;
  width: number | null;
  height: number | null;
  z_index: number;
  contact_id: number | null;
  contact_name: string | null;
  references: WorkspaceReference[];
  share_token: string | null;
  is_public: boolean;
  shared_at: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type LegacyWorkspaceNote = {
  id: number;
  user_id: number;
  title: string;
  content: string;
  category: string;
  category_id: number | null;
  color_value: string | null;
  position_x: number;
  position_y: number;
  width: number | null;
  height: number | null;
  z_index: number;
  contact_id: number | null;
  contact_name: string | null;
  references: WorkspaceReference[];
  share_token: string | null;
  is_public: boolean;
  shared_at: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type LegacyWorkspaceWhiteboard = {
  id: number;
  user_id: number;
  title: string;
  category: string;
  category_id: number | null;
  canvas_data: Whiteboard['canvas_data'];
  canvas_width: number;
  canvas_height: number;
  background_color: string;
  position_x: number;
  position_y: number;
  z_index: number;
  color_value: string | null;
  contact_id: number | null;
  contact_name: string | null;
  references: WorkspaceReference[];
  share_token: string | null;
  is_public: boolean;
  shared_at: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type LegacyWorkspaceWireframe = {
  id: number;
  user_id: number;
  title: string;
  category: string;
  category_id: number | null;
  flow_data: Wireframe['flow_data'];
  position_x: number;
  position_y: number;
  width: number;
  height: number;
  z_index: number;
  color_value: string;
  contact_id: number | null;
  contact_name: string | null;
  references: WorkspaceReference[];
  share_token: string | null;
  is_public: boolean;
  shared_at: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type LegacyPageInfo = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
};

export const listFields = `
  id userId title category categoryId
  items { id text completed }
  colorValue positionX positionY width height zIndex
  contactId contactName
  references { entityType entityId label status total currency sentAt viewedAt paidAt acceptedAt declinedAt }
  shareToken isPublic sharedAt createdAt updatedAt archivedAt
`;

export const noteFields = `
  id userId title content category categoryId
  colorValue positionX positionY width height zIndex
  contactId contactName
  references { entityType entityId label status total currency sentAt viewedAt paidAt acceptedAt declinedAt }
  shareToken isPublic sharedAt createdAt updatedAt archivedAt
`;

export const whiteboardFields = `
  id userId title category categoryId canvasData
  canvasWidth canvasHeight backgroundColor
  positionX positionY zIndex colorValue
  contactId contactName
  references { entityType entityId label status total currency sentAt viewedAt paidAt acceptedAt declinedAt }
  shareToken isPublic sharedAt createdAt updatedAt archivedAt
`;

export const wireframeFields = `
  id userId title category categoryId flowData
  positionX positionY width height zIndex colorValue
  contactId contactName
  references { entityType entityId label status total currency sentAt viewedAt paidAt acceptedAt declinedAt }
  shareToken isPublic sharedAt createdAt updatedAt archivedAt
`;

const listsQuery = `
  query WorkspaceLists($page: PageInput) {
    workspaceLists(page: $page) {
      nodes { ${listFields} }
      pageInfo {
        page pageSize total totalPages hasNextPage hasPreviousPage
      }
    }
  }
`;

const notesQuery = `
  query WorkspaceNotes($page: PageInput) {
    workspaceNotes(page: $page) {
      nodes { ${noteFields} }
      pageInfo {
        page pageSize total totalPages hasNextPage hasPreviousPage
      }
    }
  }
`;

const whiteboardsQuery = `
  query WorkspaceWhiteboards($page: PageInput) {
    workspaceWhiteboards(page: $page) {
      nodes { ${whiteboardFields} }
      pageInfo {
        page pageSize total totalPages hasNextPage hasPreviousPage
      }
    }
  }
`;

const wireframesQuery = `
  query WorkspaceWireframes($page: PageInput) {
    workspaceWireframes(page: $page) {
      nodes { ${wireframeFields} }
      pageInfo {
        page pageSize total totalPages hasNextPage hasPreviousPage
      }
    }
  }
`;

const noteQuery = `
  query WorkspaceNote($id: Int!) {
    workspaceNote(id: $id) { ${noteFields} }
  }
`;

const whiteboardQuery = `
  query WorkspaceWhiteboard($id: Int!) {
    workspaceWhiteboard(id: $id) { ${whiteboardFields} }
  }
`;

const wireframeQuery = `
  query WorkspaceWireframe($id: Int!) {
    workspaceWireframe(id: $id) { ${wireframeFields} }
  }
`;

const mapPage = (page: GraphqlPageInfo): LegacyPageInfo => ({
  page: page.page,
  limit: page.pageSize,
  total: page.total,
  totalPages: page.totalPages,
  hasNext: page.hasNextPage,
  hasPrev: page.hasPreviousPage,
});

export const mapList = (list: GraphqlWorkspaceList): LegacyWorkspaceList => ({
  id: list.id,
  user_id: list.userId,
  title: list.title,
  category: list.category,
  type: list.category,
  category_id: list.categoryId,
  items: list.items,
  color_value: list.colorValue,
  position_x: list.positionX,
  position_y: list.positionY,
  width: list.width,
  height: list.height,
  z_index: list.zIndex,
  contact_id: list.contactId,
  contact_name: list.contactName,
  references: list.references ?? [],
  share_token: list.shareToken,
  is_public: list.isPublic,
  shared_at: list.sharedAt,
  created_at: list.createdAt,
  updated_at: list.updatedAt,
  archived_at: list.archivedAt ?? null,
});

export const mapNote = (note: GraphqlWorkspaceNote): LegacyWorkspaceNote => ({
  id: note.id,
  user_id: note.userId,
  title: note.title,
  content: note.content,
  category: note.category,
  category_id: note.categoryId,
  color_value: note.colorValue,
  position_x: note.positionX,
  position_y: note.positionY,
  width: note.width,
  height: note.height,
  z_index: note.zIndex,
  contact_id: note.contactId,
  contact_name: note.contactName,
  references: note.references ?? [],
  share_token: note.shareToken,
  is_public: note.isPublic,
  shared_at: note.sharedAt,
  created_at: note.createdAt,
  updated_at: note.updatedAt,
  archived_at: note.archivedAt ?? null,
});

export const mapWhiteboard = (
  whiteboard: GraphqlWorkspaceWhiteboard,
): LegacyWorkspaceWhiteboard => {
  let canvasData: Whiteboard['canvas_data'] = [];
  try {
    const value: unknown = JSON.parse(whiteboard.canvasData);
    if (Array.isArray(value)) {
      canvasData = value;
    } else if (value && typeof value === 'object' && 'paths' in value && Array.isArray(value.paths)) {
      canvasData = { ...value, paths: value.paths };
    } else if (typeof value === 'string') {
      canvasData = value;
    } else if (value && typeof value === 'object') {
      canvasData = whiteboard.canvasData;
    }
  } catch {
    canvasData = [];
  }
  rememberWorkspaceWhiteboardRevision(
    whiteboard.id,
    whiteboard.updatedAt,
  );
  return {
    id: whiteboard.id,
    user_id: whiteboard.userId,
    title: whiteboard.title,
    category: whiteboard.category,
    category_id: whiteboard.categoryId,
    canvas_data: canvasData,
    canvas_width: whiteboard.canvasWidth,
    canvas_height: whiteboard.canvasHeight,
    background_color: whiteboard.backgroundColor,
    position_x: whiteboard.positionX,
    position_y: whiteboard.positionY,
    z_index: whiteboard.zIndex,
    contact_id: whiteboard.contactId,
    contact_name: whiteboard.contactName,
    references: whiteboard.references ?? [],
    color_value: whiteboard.colorValue,
    share_token: whiteboard.shareToken,
    is_public: whiteboard.isPublic,
    shared_at: whiteboard.sharedAt,
    created_at: whiteboard.createdAt,
    updated_at: whiteboard.updatedAt,
    archived_at: whiteboard.archivedAt ?? null,
  };
};

// Older diagrams omit the viewport. Keep their exact shape for save reconciliation.
function isFlowData(value: unknown): value is FlowData {
  if (!value || typeof value !== 'object' ||
      !('nodes' in value) || !Array.isArray(value.nodes) ||
      !('edges' in value) || !Array.isArray(value.edges)) return false;
  if (!('viewport' in value)) return true;
  const view = value.viewport;
  return !!view && typeof view === 'object' &&
    'x' in view && typeof view.x === 'number' &&
    'y' in view && typeof view.y === 'number' &&
    'zoom' in view && typeof view.zoom === 'number';
}

export const mapWireframe = (
  wireframe: GraphqlWorkspaceWireframe,
): LegacyWorkspaceWireframe => {
  let flowData: Wireframe['flow_data'] = {
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
  try {
    const value: unknown = JSON.parse(wireframe.flowData);
    if (typeof value === 'string' || isFlowData(value)) {
      flowData = value;
    } else if (value && typeof value === 'object') {
      flowData = wireframe.flowData;
    }
  } catch {
    // Preserve a safe, renderable empty diagram if persisted legacy JSON is bad.
  }
  rememberWorkspaceWireframeRevision(wireframe.id, wireframe.updatedAt);
  return {
    id: wireframe.id,
    user_id: wireframe.userId,
    title: wireframe.title,
    category: wireframe.category,
    category_id: wireframe.categoryId,
    flow_data: flowData,
    position_x: wireframe.positionX,
    position_y: wireframe.positionY,
    width: wireframe.width,
    height: wireframe.height,
    z_index: wireframe.zIndex,
    contact_id: wireframe.contactId,
    contact_name: wireframe.contactName,
    references: wireframe.references ?? [],
    color_value: wireframe.colorValue,
    share_token: wireframe.shareToken,
    is_public: wireframe.isPublic,
    shared_at: wireframe.sharedAt,
    created_at: wireframe.createdAt,
    updated_at: wireframe.updatedAt,
    archived_at: wireframe.archivedAt ?? null,
  };
};

export const getWorkspaceNoteViaGraphql = async (
  id: number,
): Promise<LegacyWorkspaceNote | null> => {
  const variables = { id };
  const data = await graphqlRequest<{
    workspaceNote: GraphqlWorkspaceNote | null;
  }, typeof variables>(noteQuery, variables);
  return data.workspaceNote ? mapNote(data.workspaceNote) : null;
};

export const getWorkspaceWhiteboardViaGraphql = async (
  id: number,
): Promise<LegacyWorkspaceWhiteboard | null> => {
  const variables = { id };
  const data = await graphqlRequest<{
    workspaceWhiteboard: GraphqlWorkspaceWhiteboard | null;
  }, typeof variables>(whiteboardQuery, variables);
  return data.workspaceWhiteboard ? mapWhiteboard(data.workspaceWhiteboard) : null;
};

export const getWorkspaceWireframeViaGraphql = async (
  id: number,
): Promise<LegacyWorkspaceWireframe | null> => {
  const variables = { id };
  const data = await graphqlRequest<{
    workspaceWireframe: GraphqlWorkspaceWireframe | null;
  }, typeof variables>(wireframeQuery, variables);
  return data.workspaceWireframe ? mapWireframe(data.workspaceWireframe) : null;
};

const listPage = async (page: number, pageSize: number) => {
  const variables = { page: { page, pageSize } };
  const data = await graphqlRequest<{
    workspaceLists: {
      nodes: GraphqlWorkspaceList[];
      pageInfo: GraphqlPageInfo;
    };
  }, typeof variables>(listsQuery, variables);
  return data.workspaceLists;
};

export const getWorkspaceListsViaGraphql = async (
  page = 1,
  limit = 50,
): Promise<{ lists: LegacyWorkspaceList[]; pagination: LegacyPageInfo }> => {
  const result = await listPage(page, limit);
  return {
    lists: result.nodes.map(mapList),
    pagination: mapPage(result.pageInfo),
  };
};

export const getCanvasListsViaGraphql =
  async (): Promise<LegacyWorkspaceList[]> => {
    const first = await listPage(1, 100);
    const lists = first.nodes.map(mapList);
    for (let page = 2; page <= first.pageInfo.totalPages; page += 1) {
      const result = await listPage(page, 100);
      lists.push(...result.nodes.map(mapList));
    }
    return lists;
  };

export const getWorkspaceNotesViaGraphql = async (
  page = 1,
  limit = 50,
): Promise<{ notes: LegacyWorkspaceNote[]; pagination: LegacyPageInfo }> => {
  const variables = { page: { page, pageSize: limit } };
  const data = await graphqlRequest<{
    workspaceNotes: {
      nodes: GraphqlWorkspaceNote[];
      pageInfo: GraphqlPageInfo;
    };
  }, typeof variables>(notesQuery, variables);
  return {
    notes: data.workspaceNotes.nodes.map(mapNote),
    pagination: mapPage(data.workspaceNotes.pageInfo),
  };
};

export const getWorkspaceWhiteboardsViaGraphql = async (
  page = 1,
  limit = 50,
): Promise<{
  whiteboards: LegacyWorkspaceWhiteboard[];
  pagination: LegacyPageInfo;
}> => {
  const variables = { page: { page, pageSize: limit } };
  const data = await graphqlRequest<{
    workspaceWhiteboards: {
      nodes: GraphqlWorkspaceWhiteboard[];
      pageInfo: GraphqlPageInfo;
    };
  }, typeof variables>(whiteboardsQuery, variables);
  return {
    whiteboards: data.workspaceWhiteboards.nodes.map(mapWhiteboard),
    pagination: mapPage(data.workspaceWhiteboards.pageInfo),
  };
};

export const getWorkspaceWireframesViaGraphql = async (
  page = 1,
  limit = 50,
): Promise<{
  wireframes: LegacyWorkspaceWireframe[];
  pagination: LegacyPageInfo;
}> => {
  const variables = { page: { page, pageSize: limit } };
  const data = await graphqlRequest<{
    workspaceWireframes: {
      nodes: GraphqlWorkspaceWireframe[];
      pageInfo: GraphqlPageInfo;
    };
  }, typeof variables>(wireframesQuery, variables);
  return {
    wireframes: data.workspaceWireframes.nodes.map(mapWireframe),
    pagination: mapPage(data.workspaceWireframes.pageInfo),
  };
};

type GraphqlCanvasPositionResult = {
  type: CanvasPositionUpdate['type'];
  id: number;
  positionX: number;
  positionY: number;
  width: number | null;
  height: number | null;
};

type GraphqlCanvasPositionFailure = {
  type: string | null;
  id: number | null;
  error: string;
};

export const updateCanvasPositionsViaGraphql = async (
  updates: CanvasPositionUpdate[],
  mutationId: string,
): Promise<{
  updated: Array<{
    type: string;
    id: number;
    position_x: number;
    position_y: number;
    width?: number;
    height?: number;
  }>;
  failed: GraphqlCanvasPositionFailure[];
}> => {
  const variables = {
    input: {
      mutationId,
      updates: updates.map((update) => ({
        type: update.type,
        id: Number(update.id),
        positionX: update.position_x,
        positionY: update.position_y,
        ...(update.width === undefined ? {} : { width: update.width }),
        ...(update.height === undefined ? {} : { height: update.height }),
      })),
    },
  };
  const data = await graphqlMutationRequest<{
    batchCanvasPositions: {
      updated: GraphqlCanvasPositionResult[];
      failed: GraphqlCanvasPositionFailure[];
    };
  }, typeof variables>(
    `mutation BatchCanvasPositions($input: BatchCanvasPositionsInput!) {
      batchCanvasPositions(input: $input) {
        updated { type id positionX positionY width height }
        failed { type id error }
      }
    }`,
    variables,
  );
  return {
    updated: data.batchCanvasPositions.updated.map((update) => ({
      type: update.type,
      id: update.id,
      position_x: update.positionX,
      position_y: update.positionY,
      ...(update.width === null ? {} : { width: update.width }),
      ...(update.height === null ? {} : { height: update.height }),
    })),
    failed: data.batchCanvasPositions.failed,
  };
};
