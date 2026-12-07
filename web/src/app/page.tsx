"use client";

import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckSquare, Loader2, Search, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { ItemCard } from "@/components/item-card";
import { QuickDropBox } from "@/components/quick-drop-box";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, getStoredTokens } from "@/lib/api";
import type { ItemType } from "@/lib/types";

function DashboardInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const qc = useQueryClient();
  const tab = searchParams.get("tab") === "favorites" ? "favorites" : "vault";

  const [query, setQuery] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState<ItemType | "all">("all");
  const [tagFilter, setTagFilter] = React.useState<string>("");
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const searchRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const { access } = getStoredTokens();
    if (!access) {
      router.replace("/login");
    }
  }, [router]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const userQ = useQuery({ queryKey: ["me"], queryFn: api.me });
  const groupsQ = useQuery({ queryKey: ["groups"], queryFn: api.listGroups, enabled: !!userQ.data });

  const itemsQ = useQuery({
    queryKey: ["items", tab, query, typeFilter, tagFilter],
    enabled: !!userQ.data,
    queryFn: () => {
      if (tab === "favorites") return api.listFavorites();
      return api.listItems({
        scope: "personal",
        type: typeFilter === "all" ? undefined : typeFilter,
        tag: tagFilter || undefined,
        q: query || undefined,
      });
    },
  });

  React.useEffect(() => {
    if (userQ.isError) {
      router.replace("/login");
    }
  }, [userQ.isError, router]);

  if (!userQ.data) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const items = itemsQ.data ?? [];
  const allTags = Array.from(new Set(items.flatMap((it) => it.tags || [])));

  function refreshAll() {
    qc.invalidateQueries({ queryKey: ["items"] });
    qc.invalidateQueries({ queryKey: ["me"] });
    qc.invalidateQueries({ queryKey: ["groups"] });
  }

  return (
    <AppShell user={userQ.data} groups={groupsQ.data ?? []} onRefreshGroups={() => qc.invalidateQueries({ queryKey: ["groups"] })}>
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
              {tab === "favorites" ? (
                <>
                  <Star className="h-5 w-5 text-amber-400 fill-amber-400" /> Favorites
                </>
              ) : (
                "Personal Vault"
              )}
            </h1>
            <p className="text-xs text-muted-foreground">
              {tab === "favorites"
                ? "Starred notes, links, and files from your Personal Vault and Shared Groups."
                : "Instant drop & sync across Computer, iPhone, and Android."}
            </p>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search... (⌘K)"
              className="pl-9"
            />
          </div>
        </div>

        {tab === "vault" && <QuickDropBox onDropped={refreshAll} />}

        {/* Filters & Bulk Delete */}
        {tab === "vault" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {(["all", "text", "link", "file"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    typeFilter === t
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-secondary-foreground hover:bg-accent"
                  }`}
                >
                  {t === "all" ? "Все" : t.toUpperCase()}
                </button>
              ))}
              {allTags.map((tg) => (
                <button
                  key={tg}
                  type="button"
                  onClick={() => setTagFilter(tagFilter === tg ? "" : tg)}
                  className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
                    tagFilter === tg
                      ? "bg-primary/20 text-primary border border-primary"
                      : "border border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  #{tg}
                </button>
              ))}
            </div>

            {items.length > 0 && (
              <div className="flex items-center gap-2">
                {selectionMode && selectedIds.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={async () => {
                      const res = await api.bulkDeleteItems(selectedIds);
                      toast.success(`Удалено записей: ${res.deleted}`);
                      setSelectedIds([]);
                      setSelectionMode(false);
                      refreshAll();
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Удалить ({selectedIds.length})
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant={selectionMode ? "secondary" : "ghost"}
                  onClick={() => {
                    setSelectionMode(!selectionMode);
                    setSelectedIds([]);
                  }}
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  {selectionMode ? "Отмена" : "Выбрать"}
                </Button>
              </div>
            )}
          </div>
        )}

        {itemsQ.isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : items.length === 0 ? (
          <div className="surface-card p-12 text-center">
            <p className="text-sm font-medium">Nothing here yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {tab === "favorites"
                ? "Click the star icon on any item to save it to Favorites."
                : "Paste text, drop a link, or drag a file above to sync it everywhere."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                selectionMode={selectionMode}
                selected={selectedIds.includes(item.id)}
                onToggleSelect={(id) =>
                  setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
                }
                onChanged={refreshAll}
              />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      }
    >
      <DashboardInner />
    </Suspense>
  );
}
