"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getLists, deleteList, updateList, ListSummary } from "@/lib/lists-api";

function PlusIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10.5 1.5a.75.75 0 0 0-1.5 0v7.25H1.75a.75.75 0 0 0 0 1.5h7.25v7.25a.75.75 0 0 0 1.5 0v-7.25h7.25a.75.75 0 0 0 0-1.5h-7.25V1.5Z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="h-4 w-4 fill-none stroke-current"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4.5 5.25h11" />
      <path d="M8.25 5.25V3.9c0-.5.4-.9.9-.9h1.7c.5 0 .9.4.9.9v1.35" />
      <path d="m6.15 7.75.55 7.15c.07.9.82 1.6 1.73 1.6h3.14c.91 0 1.66-.7 1.73-1.6l.55-7.15" />
      <path d="M8.8 9.25v4.5" />
      <path d="M11.2 9.25v4.5" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5 fill-current">
      <path d="M9.1 2.36a1 1 0 0 1 1.8 0l7.02 13.55A1.45 1.45 0 0 1 16.64 18H3.36a1.45 1.45 0 0 1-1.28-2.09L9.1 2.36ZM10 6a.75.75 0 0 0-.75.75v4.25a.75.75 0 0 0 1.5 0V6.75A.75.75 0 0 0 10 6Zm0 8.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M5.28 4.22a.75.75 0 0 0-1.06 1.06L8.94 10l-4.72 4.72a.75.75 0 1 0 1.06 1.06L10 11.06l4.72 4.72a.75.75 0 1 0 1.06-1.06L11.06 10l4.72-4.72a.75.75 0 1 0-1.06-1.06L10 8.94 5.28 4.22Z" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M14.7 1.88a2.4 2.4 0 0 1 3.4 3.4L7.24 16.14a.75.75 0 0 1-.34.2l-4.25 1.2a.75.75 0 0 1-.93-.93l1.2-4.25a.75.75 0 0 1 .2-.34L14.7 1.88Zm2.34 1.06a.9.9 0 0 0-1.28 0l-.72.72 1.3 1.3.72-.72a.9.9 0 0 0 0-1.28l-.02-.02ZM15.28 6.02l-1.3-1.3-9.66 9.66-.47 1.67 1.67-.47 9.76-9.56Z" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5 fill-current">
      <path d="M7.21 14.77a.75.75 0 0 1 0-1.06L11.5 10 7.21 5.71a.75.75 0 1 1 1.06-1.06l4.75 4.75a.75.75 0 0 1 0 1.06l-4.75 4.75a.75.75 0 0 1-1.06 0Z" />
    </svg>
  );
}

export default function ListsPage() {
  const [lists, setLists] = useState<ListSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [newListDesc, setNewListDesc] = useState("");
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ListSummary | null>(null);
  const [editingList, setEditingList] = useState<ListSummary | null>(null);
  const [editListName, setEditListName] = useState("");
  const [editListDesc, setEditListDesc] = useState("");
  const [updating, setUpdating] = useState(false);

  async function loadLists() {
    try {
      setLoading(true);
      setError(null);
      const data = await getLists();
      setLists(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load lists");
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateList() {
    if (!newListName.trim()) return;

    try {
      setCreating(true);
      const { createList } = await import("@/lib/lists-api");
      const newList = await createList(newListName, newListDesc);
      setLists([newList, ...lists]);
      setNewListName("");
      setNewListDesc("");
      setShowCreateModal(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create list");
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteList(listId: string) {
    try {
      setDeleting(listId);
      await deleteList(listId);
      setLists(lists.filter((l) => l.id !== listId));
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete list");
    } finally {
      setDeleting(null);
    }
  }

  function openEditList(list: ListSummary) {
    setEditingList(list);
    setEditListName(list.name);
    setEditListDesc(list.description ?? "");
  }

  async function handleUpdateList() {
    if (!editingList || !editListName.trim()) return;

    try {
      setUpdating(true);
      const updated = await updateList(editingList.id, editListName, editListDesc);
      setLists((current) =>
        current.map((list) =>
          list.id === editingList.id
            ? {
                ...list,
                name: updated.name,
                description: updated.description,
                updatedAt: updated.updatedAt,
              }
            : list,
        ),
      );
      setEditingList(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename list");
    } finally {
      setUpdating(false);
    }
  }

  useEffect(() => {
    void loadLists();
  }, []);

  return (
    <section className="overflow-hidden rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.88)] p-5 shadow-[0_24px_90px_rgba(3,8,20,0.22)] sm:p-6">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.26em] text-[var(--accent)]">
            Organization
          </p>
          <h2 className="mt-2 text-xl font-semibold text-white sm:text-2xl">
            Lead lists
          </h2>
          <p className="mt-2 text-sm text-white/65">
            Create and organize leads into collections for targeted outreach.
          </p>
        </div>

        <Button
          onClick={() => setShowCreateModal(true)}
        >
          <PlusIcon />
          New list
        </Button>
      </div>

      {error && <p className="mt-4 text-sm text-rose-300">{error}</p>}

      {loading ? (
        <div className="mt-6 text-center text-white/60">Loading lists...</div>
      ) : lists.length === 0 ? (
        <Card className="mt-6 p-8 text-center">
          <p className="text-white/70">No lists yet. Create one to get started.</p>
        </Card>
      ) : (
        <div className="mt-6 space-y-2">
          {lists.map((list) => (
            <Card
              key={list.id}
              className="group flex items-center justify-between p-4 transition hover:border-[rgba(245,184,0,0.22)] hover:bg-white/[0.075]"
            >
              <a
                href={`/lists/${list.id}`}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold text-white">{list.name}</h3>
                  {list.description && (
                    <p className="mt-1 truncate text-sm text-white/60">
                      {list.description}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Badge>
                    {list.itemCount} leads
                  </Badge>
                  <ChevronRightIcon />
                </div>
              </a>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => openEditList(list)}
                aria-label={`Rename ${list.name}`}
                title="Rename list"
                className="ml-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              >
                <PencilIcon />
              </Button>
              <Button
                variant="danger"
                size="icon"
                onClick={() => setDeleteTarget(list)}
                disabled={deleting === list.id}
                aria-label={`Delete ${list.name}`}
                title="Delete list"
                className="ml-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              >
                <TrashIcon />
              </Button>
            </Card>
          ))}
        </div>
      )}

      {deleteTarget && (
        <div
          className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!deleting) setDeleteTarget(null);
          }}
        >
          <div
            className="animate-modal-card w-full max-w-md overflow-hidden rounded-3xl border border-rose-300/20 bg-[rgba(7,14,31,0.98)] shadow-[0_30px_120px_rgba(0,0,0,0.55)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-b border-white/10 px-6 py-5">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-rose-300/25 bg-rose-300/10 text-rose-100">
                  <WarningIcon />
                </span>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.24em] text-rose-200">
                    Delete list
                  </p>
                  <h3 className="mt-2 text-xl font-semibold text-white">
                    Delete "{deleteTarget.name}"?
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-white/65">
                    The saved list will be removed, but its leads will stay in the main inventory.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 px-6 py-4">
              <Button
                variant="secondary"
                onClick={() => setDeleteTarget(null)}
                disabled={!!deleting}
              >
                <CloseIcon />
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => void handleDeleteList(deleteTarget.id)}
                disabled={!!deleting}
              >
                <TrashIcon />
                {deleting === deleteTarget.id ? "Deleting..." : "Delete list"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="rounded-2xl border border-white/20 bg-[rgba(8,18,41,0.95)] p-6 shadow-lg">
            <h3 className="text-lg font-semibold text-white">Create new list</h3>
            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="text-sm text-white/60">List name</span>
                <input
                  type="text"
                  value={newListName}
                  onChange={(e) => setNewListName(e.target.value)}
                  placeholder="e.g., SaaS Founders Canada"
                  className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
                />
              </label>
              <label className="block">
                <span className="text-sm text-white/60">Description (optional)</span>
                <input
                  type="text"
                  value={newListDesc}
                  onChange={(e) => setNewListDesc(e.target.value)}
                  placeholder="e.g., Q2 outreach targets"
                  className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
                />
              </label>
            </div>
            <div className="mt-6 flex gap-3">
              <Button
                variant="secondary"
                onClick={() => setShowCreateModal(false)}
                className="flex-1"
              >
                Cancel
              </Button>
              <Button
                onClick={handleCreateList}
                disabled={creating || !newListName.trim()}
                className="flex-1"
              >
                {creating ? "Creating..." : "Create"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {editingList && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-md rounded-2xl border border-white/20 bg-[rgba(8,18,41,0.96)] p-6 shadow-lg">
            <h3 className="text-lg font-semibold text-white">Rename list</h3>
            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="text-sm text-white/60">List name</span>
                <input
                  type="text"
                  value={editListName}
                  onChange={(e) => setEditListName(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
                />
              </label>
              <label className="block">
                <span className="text-sm text-white/60">Description</span>
                <input
                  type="text"
                  value={editListDesc}
                  onChange={(e) => setEditListDesc(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
                />
              </label>
            </div>
            <div className="mt-6 flex gap-3">
              <Button variant="secondary" onClick={() => setEditingList(null)} className="flex-1">
                Cancel
              </Button>
              <Button onClick={handleUpdateList} disabled={updating || !editListName.trim()} className="flex-1">
                {updating ? "Saving..." : "Save"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
