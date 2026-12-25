"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckSquare,
  Copy,
  Eye,
  FolderLock,
  Loader2,
  Lock,
  QrCode,
  RotateCcw,
  Search,
  Settings2,
  Share2,
  Trash2,
  UploadCloud,
  Wifi,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { ItemCard } from "@/components/item-card";
import { ItemCardSkeletonGrid } from "@/components/item-card-skeleton";
import { QuickDropBox } from "@/components/quick-drop-box";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError, getStoredTokens } from "@/lib/api";
import { useRealtimeSync } from "@/lib/use-realtime";

const QrModal = dynamic(() => import("@/components/qr-modal").then((m) => m.QrModal), {
  ssr: false,
});
const GroupSettingsModal = dynamic(
  () => import("@/components/group-settings-modal").then((m) => m.GroupSettingsModal),
  { ssr: false }
);

type GroupFilter = "all" | "text" | "link" | "image" | "video" | "audio" | "document" | "protected";
const GROUP_FILTERS: Array<{ id: GroupFilter; label: string }> = [
  { id: "all", label: "Все" },
  { id: "text", label: "Текст" },
  { id: "link", label: "Ссылки" },
  { id: "image", label: "Фото" },
  { id: "video", label: "Видео" },
  { id: "audio", label: "ГС" },
  { id: "document", label: "Документы" },
  { id: "protected", label: "Защита" },
];

export function GroupClientPage() {
  const params = useParams<{ id: string }>();
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const groupId = (segments[0] === "groups" && segments[1] && segments[1] !== "_") ? segments[1] : params.id;
  const router = useRouter();
  const qc = useQueryClient();
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [qrOpen, setQrOpen] = React.useState(false);
  const [selectionMode, setSelectionMode] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [mediaFilter, setMediaFilter] = React.useState<GroupFilter>("all");
  const [authorFilter, setAuthorFilter] = React.useState<string>("");
  const [query, setQuery] = React.useState("");
  const [hasToken, setHasToken] = React.useState(false);

  React.useEffect(() => {
    if (!getStoredTokens().access) {
      router.replace("/login");
    } else {
      setHasToken(true);
    }
  }, [router]);

  const userQ = useQuery({ queryKey: ["me"], queryFn: api.me, enabled: hasToken });
  const groupsQ = useQuery({ queryKey: ["groups"], queryFn: api.listGroups, enabled: hasToken });
  const groupQ = useQuery({
    queryKey: ["group", groupId],
    queryFn: () => api.getGroup(groupId),
    enabled: hasToken && !!groupId && groupId !== "_",
  });
  const membersQ = useQuery({
    queryKey: ["group-members", groupId],
    queryFn: () => api.listMembers(groupId),
    enabled: hasToken && !!groupId && groupId !== "_",
  });
  const itemsQ = useQuery({
    queryKey: ["items", "group-items", groupId, mediaFilter, authorFilter, query],
    queryFn: () => {
      const apiType = mediaFilter === "text" || mediaFilter === "link" ? mediaFilter : undefined;
      const apiMedia =
        mediaFilter === "image" ||
        mediaFilter === "video" ||
        mediaFilter === "audio" ||
        mediaFilter === "document" ||
        mediaFilter === "protected"
          ? mediaFilter
          : undefined;
      return api.listItems({
        scope: "group",
        group_id: groupId,
        type: apiType,
        media_kind: apiMedia,
        author_id: authorFilter || undefined,
        q: query || undefined,
      });
    },
    enabled: hasToken && !!groupId && groupId !== "_",
  });

  const liveConnected = useRealtimeSync({
    groupId: groupId && groupId !== "_" ? groupId : null,
    currentUserId: userQ.data?.id,
  });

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

  if (!userQ.data || groupQ.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!groupQ.data) {
    return (
      <AppShell user={userQ.data} groups={groupsQ.data ?? []} onRefreshGroups={() => qc.invalidateQueries({ queryKey: ["groups"] })}>
        <div className="surface-card p-12 text-center space-y-2">
          <p className="text-sm font-medium">Группа не найдена или доступ закрыт</p>
          <p className="text-xs text-muted-foreground">Проверьте ссылку или попросите владельца добавить вас в участники.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => router.push("/")}>
            В личный Vault
          </Button>
        </div>
      </AppShell>
    );
  }

  const group = groupQ.data;
  const canEdit = group.my_role === "owner" || group.my_role === "editor";
  const items = itemsQ.data ?? [];

  function refreshAll() {
    qc.invalidateQueries({ queryKey: ["group", groupId] });
    qc.invalidateQueries({ queryKey: ["items"] });
    qc.invalidateQueries({ queryKey: ["group-members", groupId] });
    qc.invalidateQueries({ queryKey: ["groups"] });
    qc.invalidateQueries({ queryKey: ["me"] });
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const shareUrl = group.visibility !== "private" ? `${origin}/s/${group.public_token}` : `${origin}/join/${group.invite_token}`;

  async function copyGuestLink() {
    const url = `${window.location.origin}/s/${group.public_token}`;
    await navigator.clipboard.writeText(url);
    toast.success("Guest link copied!");
  }

  return (
    <AppShell user={userQ.data} groups={groupsQ.data ?? []} onRefreshGroups={() => qc.invalidateQueries({ queryKey: ["groups"] })}>
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">{group.name}</h1>
              {group.visibility === "private" && (
                <Badge variant="secondary">
                  <FolderLock className="h-3 w-3" /> Private
                </Badge>
              )}
              {group.visibility === "public_view" && (
                <Badge variant="success">
                  <Eye className="h-3 w-3" /> Public View (No Login)
                </Badge>
              )}
              {group.visibility === "public_drop" && (
                <Badge variant="default">
                  <UploadCloud className="h-3 w-3" /> Public Drop (Guest Upload)
                </Badge>
              )}
              {group.has_pin && (
                <Badge variant="outline" className="border-amber-500/40 text-amber-500">
                  <Lock className="h-3 w-3" /> PIN
                </Badge>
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
            </div>
            <p className="text-xs text-muted-foreground">
              {group.description || `${group.member_count} members · Your role: ${group.my_role}`}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            {canEdit && items.length > 0 && (
              <>
                {selectionMode && selectedIds.length > 0 && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    className="col-span-2 sm:col-span-1"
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
                  variant={selectionMode ? "secondary" : "outline"}
                  size="sm"
                  className="w-full sm:w-auto justify-center"
                  onClick={() => {
                    setSelectionMode(!selectionMode);
                    setSelectedIds([]);
                  }}
                >
                  <CheckSquare className="h-3.5 w-3.5 shrink-0" />
                  <span>{selectionMode ? "Отмена" : "Выбрать"}</span>
                </Button>
              </>
            )}
            {group.visibility !== "private" && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="w-full sm:w-auto justify-center"
                onClick={copyGuestLink}
              >
                <Copy className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Ссылка</span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto justify-center"
              onClick={() => setQrOpen(true)}
            >
              <QrCode className="h-3.5 w-3.5 shrink-0" />
              <span>QR-код</span>
            </Button>
            <Button
              type="button"
              size="sm"
              className={`w-full sm:w-auto justify-center ${
                group.visibility !== "private" && (!canEdit || items.length === 0)
                  ? "col-span-2 sm:col-span-1"
                  : group.visibility === "private" && canEdit && items.length > 0
                    ? "col-span-2 sm:col-span-1"
                    : ""
              }`}
              onClick={() => setSettingsOpen(true)}
            >
              <Settings2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Доступ и участники</span>
            </Button>
          </div>
        </div>

        {canEdit ? (
          <QuickDropBox groupId={group.id} onDropped={refreshAll} />
        ) : (
          <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
            You have <strong>viewer</strong> access in this group. You can view, copy, download, and favorite items.
          </div>
        )}

        {/* Search + Media Type Filter + Author Filter */}
        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск в группе..."
                className="pl-9 h-9 text-sm"
              />
            </div>
            {(membersQ.data ?? []).length > 1 && (
              <select
                value={authorFilter}
                onChange={(e) => setAuthorFilter(e.target.value)}
                className="h-9 rounded-xl border border-input bg-card px-3 text-xs font-medium"
              >
                <option value="">Все авторы</option>
                {(membersQ.data ?? []).map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.display_name || m.username}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {GROUP_FILTERS.map((gf) => (
              <button
                key={gf.id}
                type="button"
                onClick={() => setMediaFilter(gf.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  mediaFilter === gf.id
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "border border-border bg-card text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                }`}
              >
                {gf.label}
              </button>
            ))}
          </div>
        </div>

        {itemsQ.isLoading ? (
          <ItemCardSkeletonGrid count={3} />
        ) : items.length === 0 ? (
          (() => {
            const hasFilters = Boolean(query.trim() || mediaFilter !== "all" || authorFilter);
            return (
              <div className="surface-card border-dashed p-12 text-center space-y-3">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                  {hasFilters ? <Search className="h-5 w-5" /> : <Share2 className="h-5 w-5" />}
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-medium">
                    {hasFilters ? "Ничего не найдено" : "В этой группе пока пусто"}
                  </p>
                  <p className="mx-auto max-w-sm text-xs text-muted-foreground leading-relaxed">
                    {hasFilters
                      ? "Попробуйте изменить запрос или сбросить активные фильтры."
                      : "Отправьте файл, ссылку или заметку выше — либо поделитесь ссылкой в разделе «Доступ и участники»."}
                  </p>
                </div>
                {hasFilters && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setQuery("");
                      setMediaFilter("all");
                      setAuthorFilter("");
                    }}
                  >
                    Сбросить фильтры
                  </Button>
                )}
              </div>
            );
          })()
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                canEdit={canEdit}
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

      {qrOpen && (
        <QrModal
          open={qrOpen}
          onClose={() => setQrOpen(false)}
          title={`QR-код: ${group.name}`}
          url={shareUrl}
          subtitle={group.visibility !== "private" ? "Публичная ссылка (без входа)" : "Ссылка-приглашение для участников"}
        />
      )}

      {settingsOpen && (
        <GroupSettingsModal
          group={group}
          members={membersQ.data ?? []}
          currentUserId={userQ.data.id}
          onClose={() => setSettingsOpen(false)}
          onUpdated={refreshAll}
        />
      )}
    </AppShell>
  );
}
