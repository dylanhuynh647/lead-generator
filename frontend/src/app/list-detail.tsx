"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { getList, removeItemFromList, updateList, ListDetail } from "@/lib/lists-api";

function BackIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10.78 16.78a.75.75 0 0 1-1.06 0l-6-6a.75.75 0 0 1 0-1.06l6-6a.75.75 0 0 1 1.06 1.06L5.81 9.5h12.69a.75.75 0 0 1 0 1.5H5.81l4.97 4.97a.75.75 0 0 1 0 1.06Z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M7.75 2.75A1.75 1.75 0 0 1 9.5 1h1a1.75 1.75 0 0 1 1.75 1.75V3H16a.75.75 0 0 1 0 1.5h-.58l-.74 11.02A2.5 2.5 0 0 1 12.18 18H7.82a2.5 2.5 0 0 1-2.5-2.48L4.58 4.5H4a.75.75 0 1 1 0-1.5h3.75v-.25Zm1.5.25h1.5v-.25a.25.25 0 0 0-.25-.25h-1a.25.25 0 0 0-.25.25V3Zm-2.42 1.5.72 10.92c.02.53.46.95.99.95h4.36c.53 0 .97-.42.99-.95l.72-10.92H6.83ZM8.75 7a.75.75 0 0 1 .75.75v5a.75.75 0 0 1-1.5 0v-5A.75.75 0 0 1 8.75 7Zm2.5 0a.75.75 0 0 1 .75.75v5a.75.75 0 0 1-1.5 0v-5a.75.75 0 0 1 .75-.75Z" />
    </svg>
  );
}

export default function ListDetailPage() {
  const params = useParams();
  const router = useRouter();
  const listId = params.id as string;

  const [list, setList] = useState<ListDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await getList(listId);
      setList(data);
      setEditName(data.name);
      setEditDesc(data.description || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load list");
    } finally {
      setLoading(false);
    }
  }, [listId]);

  async function handleSaveChanges() {
    try {
      await updateList(listId, editName, editDesc);
      setList(
        list ? { ...list, name: editName, description: editDesc || null } : null,
      );
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update list");
    }
  }

  async function handleRemoveItem(leadId: string) {
    try {
      setRemoving(leadId);
      await removeItemFromList(listId, leadId);
      setList(
        list
          ? { ...list, items: list.items.filter((item) => item.leadId !== leadId) }
          : null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove item");
    } finally {
      setRemoving(null);
    }
  }

  useEffect(() => {
    void loadList();
  }, [loadList]);

  if (loading) {
    return (
      <section className="rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.88)] p-6">
        <div className="text-center text-white/60">Loading list...</div>
      </section>
    );
  }

  if (!list) {
    return (
      <section className="rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.88)] p-6">
        <div className="text-center text-rose-300">List not found</div>
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.88)] shadow-[0_24px_90px_rgba(3,8,20,0.22)]">
      <div className="border-b border-white/10 p-5 sm:p-6">
        <div className="flex items-center gap-3 pb-4">
          <button
            onClick={() => router.push("/lists")}
            className="rounded-full p-2 transition hover:bg-white/10"
          >
            <BackIcon />
          </button>
          {!editing ? (
            <div className="flex-1">
              <h1 className="text-2xl font-semibold text-white">{list.name}</h1>
              {list.description && (
                <p className="mt-1 text-sm text-white/60">{list.description}</p>
              )}
            </div>
          ) : (
            <div className="flex-1 space-y-2">
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-white focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
              />
              <input
                type="text"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="Add description"
                className="w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs text-white/60">{list.items.length} leads</span>
          <div className="flex gap-2">
            {editing ? (
              <>
                <button
                  onClick={() => setEditing(false)}
                  className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs transition hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveChanges}
                  className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-3 py-1 text-xs font-semibold text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.24)]"
                >
                  Save
                </button>
              </>
            ) : (
              <button
                onClick={() => setEditing(true)}
                className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs transition hover:bg-white/10"
              >
                Edit
              </button>
            )}
          </div>
        </div>
      </div>

      {error && <p className="p-4 text-sm text-rose-300">{error}</p>}

      {list.items.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
          <p className="text-white/70">No leads in this list yet.</p>
        </div>
      ) : (
        <div className="divide-y divide-white/10">
          {list.items.map((item) => (
            <div
              key={item.id}
              className="group flex items-center justify-between border-t border-white/10 p-4 transition hover:bg-white/5"
            >
              <div className="flex-1">
                <h3 className="font-semibold text-white">
                  {item.lead.companyName}
                </h3>
                {item.lead.productName && (
                  <p className="mt-1 text-sm text-white/60">
                    Product: {item.lead.productName}
                  </p>
                )}
                {item.notes && (
                  <p className="mt-1 text-sm italic text-white/50">
                    Note: {item.notes}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-3 pl-4">
                {item.lead.score !== null && (
                  <span className="rounded-full border border-[rgba(245,184,0,0.4)] bg-[rgba(245,184,0,0.12)] px-2 py-1 text-xs text-[var(--accent)]">
                    Score: {item.lead.score}
                  </span>
                )}
                <button
                  onClick={() => handleRemoveItem(item.leadId)}
                  disabled={removing === item.leadId}
                  className="opacity-0 transition group-hover:opacity-100 disabled:cursor-not-allowed"
                >
                  <TrashIcon />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
