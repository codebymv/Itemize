import type { CreateNotePayload, NotePayload } from './api';
import { graphqlMutationRequest } from './graphqlClient';
import {
  type GraphqlWorkspaceNote,
  type LegacyWorkspaceNote,
  getWorkspaceNoteViaGraphql,
  noteFields,
  mapNote,
} from './workspaceContentGraphql';
import { reconcileWorkspaceUpdate } from './workspaceMutationReconciliation';

const createNoteMutation = `
  mutation CreateWorkspaceNote($input: CreateWorkspaceNoteInput!) {
    createWorkspaceNote(input: $input) { ${noteFields} }
  }
`;

const updateNoteMutation = `
  mutation UpdateWorkspaceNote($id: Int!, $input: UpdateWorkspaceNoteInput!) {
    updateWorkspaceNote(id: $id, input: $input) { ${noteFields} }
  }
`;

const deleteNoteMutation = `
  mutation DeleteWorkspaceNote($id: Int!, $mutationId: String!) {
    deleteWorkspaceNote(id: $id, mutationId: $mutationId) { deletedId }
  }
`;

const mapInput = (input: CreateNotePayload | NotePayload) => ({
  ...(input.title === undefined ? {} : { title: input.title }),
  ...(input.content === undefined ? {} : { content: input.content }),
  ...(input.category === undefined ? {} : { category: input.category }),
  ...(input.color_value === undefined
    ? {}
    : { colorValue: input.color_value }),
  ...(input.position_x === undefined
    ? {}
    : { positionX: input.position_x }),
  ...(input.position_y === undefined
    ? {}
    : { positionY: input.position_y }),
  ...(input.width === undefined ? {} : { width: input.width }),
  ...(input.height === undefined ? {} : { height: input.height }),
  ...(input.z_index === undefined ? {} : { zIndex: input.z_index }),
  ...(input.contact_id === undefined ? {} : { contactId: input.contact_id }),
});

export const createWorkspaceNoteViaGraphql = async (
  input: CreateNotePayload,
  idempotencyKey: string,
): Promise<LegacyWorkspaceNote> => {
  const variables = { input: { idempotencyKey, ...mapInput(input) } };
  const data = await graphqlMutationRequest<
    { createWorkspaceNote: GraphqlWorkspaceNote },
    typeof variables
  >(createNoteMutation, variables);
  return mapNote(data.createWorkspaceNote);
};

export const updateWorkspaceNoteViaGraphql = async (
  id: number,
  input: NotePayload,
): Promise<LegacyWorkspaceNote> => {
  const variables = {
    id,
    input: {
      mutationId: crypto.randomUUID(),
      ...mapInput(input),
    },
  };
  try {
    const data = await graphqlMutationRequest<
      { updateWorkspaceNote: GraphqlWorkspaceNote },
      typeof variables
    >(updateNoteMutation, variables);
    return mapNote(data.updateWorkspaceNote);
  } catch (error) {
    return reconcileWorkspaceUpdate(
      error,
      () => getWorkspaceNoteViaGraphql(id),
      input,
    );
  }
};

export const deleteWorkspaceNoteViaGraphql = async (
  id: number,
): Promise<{ message: string }> => {
  const variables = { id, mutationId: crypto.randomUUID() };
  const data = await graphqlMutationRequest<
    { deleteWorkspaceNote: { deletedId: number } },
    typeof variables
  >(deleteNoteMutation, variables);
  if (data.deleteWorkspaceNote.deletedId !== id) {
    throw new Error('GraphQL note deletion returned an unexpected identity');
  }
  return { message: 'Note deleted successfully' };
};
