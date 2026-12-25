"use client";

import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckSquare, Inbox, Loader2, RotateCcw, Search, Star, Trash2, Wifi } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { ItemCard } from "@/components/item-card";
import { ItemCardSkeletonGrid } from "@/components/item-card-skeleton";
import { QuickDropBox } from "@/components/quick-drop-box";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError, getStoredTokens } from "@/lib/api";
import { useRealtimeSync } from "@/lib/use-realtime";

type VaultFilter = "all" | "text" | "link" | "image" | "video" | "audio" | "document" | "protected";

const FILTER_CHIPS: Array<{ id: VaultFilter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "text", label: "Текст" },
  { id: "link", label: "Ссылки" },
  { id: "image", label: "Фото" },
  { id: "video", label: "Видео" },
  { id: "audio", label: "ГС" },
  { id: "document", label: "Документы" },
  { id: "protected", label: "Защита" },
];

function DashboardInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const qc = useQueryClient();
  const collectionId = searchParams.get("collection");
  const tab = collectionId ? "collection" : searchParams.get("tab") === "favorites" ? "favorites" : "vault";

  const [query, setQuery] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState<VaultFilter>("all");
  const [tagFilter, setTagFilter] = React.useState<string>("");
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [hasToken, setHasToken] = React.useState(false);
  const searchRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const { access } = getStoredTokens();
    if (!access) {
      router.replace("/login");
    } else {
      setHasToken(true);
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

  const userQ = useQuery({ queryKey: ["me"], queryFn: api.me, enabled: hasToken });
  const groupsQ = useQuery({ queryKey: ["groups"], queryFn: api.listGroups, enabled: hasToken });
  const collectionsQ = useQuery({ queryKey: ["collections"], queryFn: api.listCollections, enabled: hasToken });

  const itemsQ = useQuery({
    queryKey: ["items", tab, collectionId, query, typeFilter, tagFilter],
    enabled: hasToken,
    queryFn: () => {
      if (tab === "collection" && collectionId) return api.listCollectionItems(collectionId);
      if (tab === "favorites") return api.listFavorites();
      const apiType = typeFilter === "text" || typeFilter === "link" ? typeFilter : undefined;
      const apiMedia =
        typeFilter === "image" ||
        typeFilter === "video" ||
        typeFilter === "audio" ||
        typeFilter === "document" ||
        typeFilter === "protected"
          ? typeFilter
          : undefined;
      return api.listItems({
        scope: "personal",
        type: apiType,
        media_kind: apiMedia,
        tag: tagFilter || undefined,
        q: query || undefined,
      });
    },
  });

  const liveConnected = useRealtimeSync({ currentUserId: userQ.data?.id });

  React.useEffect(() => {
    if (userQ.isError && userQ.error instanceof ApiError && userQ.error.status === 401) {
      router.replace("/login");
    }
  }, [userQ.isError, userQ.error, router]);

  if (userQ.isError && !(userQ.error instanceof ApiError && userQ.error.status === 401)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <div className="surface-card max-w-md space-y-4 p-7 text-center">
          <p className="text-base font-semibold">Сервер недоступен или просыпается</p>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {userQ.error instanceof Error ? userQ.error.message : "Повторите попытку через несколько секунд."}
          </p>
          <Button type="button" onClick={() => userQ.refetch()}>
            <RotateCcw className="h-4 w-4" /> Повторить
          </Button>
        </div>
      </div>
    );
  }

  if (!userQ.data) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const activeCollection = (collectionsQ.data ?? []).find((c) => c.id === collectionId);
  let items = itemsQ.data ?? [];
  if ((tab === "collection" || tab === "favorites") && query.trim()) {
    const ql = query.trim().toLowerCase();
    items = items.filter(
      (it) =>
        it.title?.toLowerCase().includes(ql) ||
        it.content?.toLowerCase().includes(ql) ||
        it.file_name?.toLowerCase().includes(ql)
    );
  }
  const allTags = Array.from(new Set(items.flatMap((it) => it.tags || [])));

  function refreshAll() {
    qc.invalidateQueries({ queryKey: ["items"] });
    qc.invalidateQueries({ queryKey: ["me"] });
    qc.invalidateQueries({ queryKey: ["groups"] });
    qc.invalidateQueries({ queryKey: ["collections"] });
  }

  return (
    <AppShell user={userQ.data} groups={groupsQ.data ?? []} onRefreshGroups={() => qc.invalidateQueries({ queryKey: ["groups"] })}>
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2.5">
              {tab === "collection" && activeCollection ? (
                <>
                  <span className="h-3.5 w-3.5 rounded-full shrink-0" style={{ backgroundColor: activeCollection.color }} />
                  {activeCollection.name}
                </>
              ) : tab === "favorites" ? (
                <>
                  <Star className="h-5 w-5 text-amber-400 fill-amber-400" /> Избранное
                </>
              ) : (
                "Личный Vault"
              )}
              {liveConnected && (
                <span
                  title="Мгновенная синхронизация активна"
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/25 bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <Wifi className="h-3 w-3" /> Live
                </span>
              )}
            </h1>
            <p className="text-xs text-muted-foreground">
              {tab === "collection"
                ? "Персональная подборка файлов, ссылок и заметок из Vault и общих групп."
                : tab === "favorites"
                  ? "Отмеченные звёздочкой записи из личного пространства и групп."
                  : "Мгновенный обмен заметками, ссылками, ГС и файлами между устройствами."}
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-72">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск... (⌘K)"
                className="pl-9"
              />
            </div>
            {tab === "collection" && activeCollection && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                title="Удалить подборку"
                onClick={async () => {
                  await api.deleteCollection(activeCollection.id);
                  toast.success("Подборка удалена");
                  qc.invalidateQueries({ queryKey: ["collections"] });
                  router.push("/");
                }}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            )}
          </div>
        </div>

        {tab === "vault" && <QuickDropBox onDropped={refreshAll} />}

        {/* Filters & Bulk Delete */}
        {tab === "vault" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {FILTER_CHIPS.map((fc) => (
                <button
                  key={fc.id}
                  type="button"
                  onClick={() => setTypeFilter(fc.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    typeFilter === fc.id
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "border border-border bg-card text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                  }`}
                >
                  {fc.label}
                </button>
              ))}
              {allTags.map((tg) => (
                <button
                  key={tg}
                  type="button"
                  onClick={() => setTagFilter(tagFilter === tg ? "" : tg)}
                  className={`rounded-md px-2.5 py-1 text-xs transition-colors ${
                    tagFilter === tg
                      ? "bg-accent text-accent-foreground border border-primary/40 font-medium"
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
          <ItemCardSkeletonGrid count={3} />
        ) : items.length === 0 ? (
          (() => {
            const hasFilters = Boolean(query.trim() || (tab === "vault" && (typeFilter !== "all" || tagFilter)));
            return (
              <div className="surface-card border-dashed p-12 text-center space-y-3">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                  {hasFilters ? (
                    <Search className="h-5 w-5" />
                  ) : tab === "favorites" ? (
                    <Star className="h-5 w-5" />
                  ) : (
                    <Inbox className="h-5 w-5" />
                  )}
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium">
                    {hasFilters ? "Ничего не найдено" : tab === "favorites" ? "В избранном пока пусто" : "Пока пусто"}
                  </p>
                  <p className="mx-auto max-w-sm text-xs text-muted-foreground leading-relaxed">
                    {hasFilters
                      ? "Попробуйте изменить запрос или сбросить активные фильтры."
                      : tab === "collection"
                        ? "Нажмите иконку папки на любой записи в Vault или группе (если разрешено), чтобы добавить сюда."
                        : tab === "favorites"
                          ? "Нажмите звёздочку на любой записи, чтобы добавить её в Избранное."
                          : "Отправьте текст, ссылку, голосовое или файл выше."}
                  </p>
                </div>
                {hasFilters ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setQuery("");
                      setTypeFilter("all");
                      setTagFilter("");
                    }}
                  >
                    Сбросить фильтры
                  </Button>
                ) : tab === "favorites" ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => router.push("/")}>
                    Перейти в Vault
                  </Button>
                ) : null}
              </div>
            );
          })()
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                canEdit={tab === "vault"}
                activeCollectionId={tab === "collection" ? collectionId : null}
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
