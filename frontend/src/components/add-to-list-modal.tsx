"use client";

import { useEffect, useState } from "react";
import { getLists, addItemsToList, createList, ListSummary } from "@/lib/lists-api";
import ModernDropdown from "@/components/modern-dropdown";
import { FieldShell, ModernInput } from "@/components/ui/form-controls";
import { INPUT_LIMITS, getRequiredTextError, sanitizeTextInput } from "@/lib/input-sanitizers";

type AddToListModalProps = {
  isOpen: boolean;
  onClose: () => void;
  leadIds: string[];
  onSuccess?: (result: { listId: string; createdList?: ListSummary; addedCount: number }) => void;
};

export default function AddToListModal({
  isOpen,
  onClose,
  leadIds,
  onSuccess,
}: AddToListModalProps) {
  const [lists, setLists] = useState<ListSummary[]>([]);
  const [selectedListId, setSelectedListId] = useState("");
  const [showCreateNew, setShowCreateNew] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cleanListName = sanitizeTextInput(newListName, INPUT_LIMITS.mediumText).trim();
  const nameError = showCreateNew ? getRequiredTextError(cleanListName, "List name", 2) : null;

  async function loadLists() {
    try {
      const data = await getLists();
      setLists(data);
      if (data.length > 0) {
        setSelectedListId(data[0].id);
      }
    } catch (err) {
      console.error("Failed to load lists:", err);
    }
  }

  async function handleAddToList() {
    if (!selectedListId && nameError) return;

    try {
      setLoading(true);
      setError(null);

      let targetListId = selectedListId;
      let createdList: ListSummary | undefined;

      // Create new list if needed
      if (!targetListId && cleanListName) {
        const newList = await createList(cleanListName);
        targetListId = newList.id;
        createdList = newList;
        setLists((current) => [newList, ...current]);
      }

      if (targetListId) {
        const addedItems = await addItemsToList(targetListId, leadIds);
        onSuccess?.({ listId: targetListId, createdList, addedCount: addedItems.length });
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add leads to list");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (isOpen) {
      setShowCreateNew(false);
      setNewListName("");
      setSelectedListId("");
      setError(null);
      void loadLists();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const options = lists.map((list) => ({
    value: list.id,
    label: `${list.name} (${list.itemCount} leads)`,
  }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/72 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[rgba(8,18,41,0.96)] p-6 shadow-[0_24px_90px_rgba(0,0,0,0.46)]">
        <h3 className="text-lg font-semibold text-white">
          Add {leadIds.length} lead{leadIds.length !== 1 ? "s" : ""} to list
        </h3>

        {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}

        <div className="mt-4 space-y-3">
          {!showCreateNew ? (
            <>
              {lists.length > 0 ? (
                <>
                  <label className="block">
                    <span className="text-sm text-white/60">Select a list</span>
                    <div className="mt-2">
                      <ModernDropdown
                        value={selectedListId}
                        onChange={setSelectedListId}
                        options={options}
                        ariaLabel="Select list"
                      />
                    </div>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedListId("");
                      setShowCreateNew(true);
                    }}
                    className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm text-white/70 transition hover:bg-white/10"
                  >
                    Create new list
                  </button>
                </>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-white/60">No lists yet. Create one:</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedListId("");
                      setShowCreateNew(true);
                    }}
                    className="w-full rounded-xl border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-3 py-2 text-sm font-semibold text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.24)]"
                  >
                    Create new list
                  </button>
                </div>
              )}
            </>
          ) : (
            <FieldShell label="List name" required error={nameError}>
              <ModernInput
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(sanitizeTextInput(e.target.value, INPUT_LIMITS.mediumText))}
                minLength={2}
                maxLength={INPUT_LIMITS.mediumText}
                invalid={!!nameError}
                placeholder="e.g., SaaS Founders Canada"
              />
              <button
                type="button"
                onClick={() => {
                  setShowCreateNew(false);
                  setSelectedListId(lists[0]?.id ?? "");
                  setNewListName("");
                }}
                className="mt-2 w-full text-sm text-white/60 transition hover:text-white/80"
              >
                Back to list selection
              </button>
            </FieldShell>
          )}
        </div>

        <div className="mt-6 flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-full border border-white/15 bg-white/5 px-4 py-2 text-white transition hover:bg-white/10"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleAddToList}
            disabled={loading || leadIds.length === 0 || (!selectedListId && !!nameError)}
            className="flex-1 rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-4 py-2 text-sm font-semibold text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.24)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Adding..." : "Add to list"}
          </button>
        </div>
      </div>
    </div>
  );
}
