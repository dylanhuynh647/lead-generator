import { apiGet, apiPost, apiDelete, apiPatch } from './api';

export type ListSummary = {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
};

export type ListItem = {
  id: string;
  listId: string;
  leadId: string;
  notes: string | null;
  addedAt: string;
  lead: {
    id: string;
    companyName: string;
    productName: string | null;
    score: number | null;
    status: string;
  };
};

export type CreatedListItem = {
  id: string;
  listId: string;
  leadId: string;
  notes: string | null;
  addedAt: string;
};

export type ListDetail = {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  items: ListItem[];
};

// List CRUD
export function createList(name: string, description?: string) {
  return apiPost<ListSummary>('/lists', { name, description: description || null });
}

export function getLists() {
  return apiGet<ListSummary[]>('/lists');
}

export function getList(listId: string) {
  return apiGet<ListDetail>(`/lists/${listId}`);
}

export function updateList(listId: string, name?: string, description?: string) {
  const body: { name?: string; description?: string | null } = {};
  if (name !== undefined) body.name = name;
  if (description !== undefined) body.description = description;
  return apiPatch<ListSummary>(`/lists/${listId}`, body);
}

export function deleteList(listId: string) {
  return apiDelete(`/lists/${listId}`);
}

// List items
export function addItemsToList(listId: string, leadIds: string[]) {
  return apiPost<CreatedListItem[]>(`/lists/${listId}/items`, { leadIds });
}

export function removeItemFromList(listId: string, leadId: string) {
  return apiDelete(`/lists/${listId}/items/${leadId}`);
}

export function updateListItemNotes(listId: string, leadId: string, notes: string | null) {
  return apiPatch(`/lists/${listId}/items/${leadId}`, { notes });
}

// Get lists containing a lead
export function getListsForLead(leadId: string) {
  return apiGet<ListSummary[]>(`/lists/lead/${leadId}`);
}
