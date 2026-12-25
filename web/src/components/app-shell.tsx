"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BellOff,
  Eye,
  FolderHeart,
  FolderLock,
  Globe,
  HardDrive,
  Inbox,
  LogOut,
  Menu,
  Pencil,
  Plus,
  Star,
  UploadCloud,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InstallPwaButton } from "@/components/install-pwa-button";
import { api, clearStoredTokens } from "@/lib/api";
import type { Collection, Group, GroupVisibility, User } from "@/lib/types";
import { formatBytes } from "@/lib/utils";

interface AppShellProps {
  user: User;
  groups: Group[];
  onRefreshGroups: () => void;
  children: React.ReactNode;
}

const COLL_COLORS = ["#6366F1", "#10B981", "#F59E0B", "#EC4899", "#0EA5E9", "#8B5CF6"];

export function VisibilityIcon({ visibility }: { visibility: GroupVisibility }) {
  if (visibility === "private") return <FolderLock className="h-3.5 w-3.5 text-muted-foreground" />;
  if (visibility === "public_view") return <Eye className="h-3.5 w-3.5 text-emerald-500" />;
  return <UploadCloud className="h-3.5 w-3.5 text-primary" />;
}

export function AppShell({ user, groups, onRefreshGroups, children }: AppShellProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeTab = searchParams.get("tab");
  const activeCollection = searchParams.get("collection");
  const router = useRouter();
  const qc = useQueryClient();
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newDesc, setNewDesc] = React.useState("");
  const [newVis, setNewVis] = React.useState<GroupVisibility>("private");
  const [newAllowSave, setNewAllowSave] = React.useState(true);
  const [newAllowDownload, setNewAllowDownload] = React.useState(true);
  const [creating, setCreating] = React.useState(false);

  const [collModalOpen, setCollModalOpen] = React.useState(false);
  const [editingColl, setEditingColl] = React.useState<Collection | null>(null);
  const [collName, setCollName] = React.useState("");
  const [collColor, setCollColor] = React.useState(COLL_COLORS[0]);
  const [creatingColl, setCreatingColl] = React.useState(false);
  const [notifEnabled, setNotifEnabled] = React.useState(false);

  React.useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotifEnabled(Notification.permission === "granted");
    }
  }, []);

  async function toggleNotifications() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      toast.error("Браузер не поддерживает уведомления");
      return;
    }
    const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (perm !== "granted") {
      toast.error("Разрешите уведомления в настройках браузера");
      return;
    }
    setNotifEnabled(true);
    try {
      const vapid = await api.getVapidPublicKey();
      if (vapid.enabled && vapid.public_key && "serviceWorker" in navigator && "PushManager" in window) {
        const reg = await navigator.serviceWorker.ready;
        const padding = "=".repeat((4 - (vapid.public_key.length % 4)) % 4);
        const raw = window.atob((vapid.public_key + padding).replace(/-/g, "+").replace(/_/g, "/"));
        const appKey = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) appKey[i] = raw.charCodeAt(i);
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
        const j = sub.toJSON();
        if (sub.endpoint && j.keys?.p256dh && j.keys?.auth) {
          await api.subscribePush({ endpoint: sub.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
        }
      }
    } catch {
      // Fallback gracefully to live SSE browser notifications when VAPID push isn't configured
    }
    toast.success("Уведомления о новых дропах включены");
  }

  const collectionsQ = useQuery({ queryKey: ["collections"], queryFn: api.listCollections });
  const collections = collectionsQ.data ?? [];

  const usedPct = Math.min(100, Math.round((user.storage_used_bytes / Math.max(1, user.storage_quota_bytes)) * 100));

  React.useEffect(() => {
    if (!createOpen && !collModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCreateOpen(false);
        setCollModalOpen(false);
        setEditingColl(null);
        setCollName("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createOpen, collModalOpen]);

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const created = await api.createGroup({
        name: newName.trim(),
        description: newDesc.trim() || undefined,
        visibility: newVis,
        allow_save: newAllowSave,
        allow_download: newAllowDownload,
        default_invite_role: "editor",
      });
      toast.success(`Группа «${created.name}» создана`);
      setNewName("");
      setNewDesc("");
      setCreateOpen(false);
      onRefreshGroups();
      router.push(`/groups/${created.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create group");
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveCollection(e: React.FormEvent) {
    e.preventDefault();
    if (!collName.trim()) return;
    setCreatingColl(true);
    try {
      if (editingColl) {
        const updated = await api.updateCollection(editingColl.id, { name: collName.trim(), color: collColor });
        toast.success(`Подборка «${updated.name}» обновлена`);
        setCollName("");
        setEditingColl(null);
        setCollModalOpen(false);
        qc.invalidateQueries({ queryKey: ["collections"] });
      } else {
        const created = await api.createCollection({ name: collName.trim(), color: collColor });
        toast.success(`Подборка «${created.name}» создана`);
        setCollName("");
        setCollModalOpen(false);
        qc.invalidateQueries({ queryKey: ["collections"] });
        router.push(`/?collection=${created.id}`);
        setMobileOpen(false);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось сохранить подборку");
    } finally {
      setCreatingColl(false);
    }
  }

  function handleLogout() {
    clearStoredTokens();
    router.push("/login");
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between overflow-y-auto p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between px-1">
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <BrandMark />
            <span className="text-[15px] font-semibold">DropVault</span>
          </Link>
          <div className="flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={toggleNotifications}
              title={notifEnabled ? "Уведомления включены" : "Включить уведомления"}
            >
              {notifEnabled ? <Bell className="h-4 w-4 text-primary" /> : <BellOff className="h-4 w-4 text-muted-foreground" />}
            </Button>
            <ThemeToggle />
          </div>
        </div>

        <nav className="space-y-1">
          <Link
            href="/"
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
              pathname === "/" && !activeTab && !activeCollection
                ? "bg-accent font-medium text-accent-foreground"
                : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
            }`}
          >
            <Inbox className="h-4 w-4 shrink-0" />
            Личный Vault
          </Link>
          <Link
            href="/?tab=favorites"
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
              pathname === "/" && activeTab === "favorites"
                ? "bg-accent font-medium text-accent-foreground"
                : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
            }`}
          >
            <Star className="h-4 w-4 shrink-0" />
            Избранное
          </Link>
        </nav>

        {/* Named Collections */}
        <div>
          <div className="mb-1.5 flex items-center justify-between px-3">
            <span className="text-xs font-medium text-muted-foreground">
              Подборки
            </span>
            <button
              type="button"
              onClick={() => setCollModalOpen(true)}
              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              title="Новая подборка"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-1">
            {collections.length === 0 ? (
              <button
                type="button"
                onClick={() => setCollModalOpen(true)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted/70 hover:text-foreground transition-colors"
              >
                <FolderHeart className="h-3.5 w-3.5" /> Создать подборку
              </button>
            ) : (
              collections.map((c) => {
                const active = activeCollection === c.id;
                return (
                  <div
                    key={c.id}
                    className={`group flex items-center justify-between rounded-lg px-2 py-1.5 text-sm transition-colors ${
                      active ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    }`}
                  >
                    <Link
                      href={`/?collection=${c.id}`}
                      onClick={() => setMobileOpen(false)}
                      className="flex min-w-0 flex-1 items-center gap-2 truncate px-1"
                    >
                      <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                      <span className="truncate">{c.name}</span>
                    </Link>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingColl(c);
                          setCollName(c.name);
                          setCollColor(c.color);
                          setCollModalOpen(true);
                        }}
                        className="rounded p-1 opacity-70 hover:bg-background hover:opacity-100"
                        title="Редактировать подборку"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <span className="text-[11px] tabular-nums text-muted-foreground min-w-[14px] text-right">{c.item_count}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Shared Groups */}
        <div>
          <div className="mb-1.5 flex items-center justify-between px-3">
            <span className="text-xs font-medium text-muted-foreground">
              Общие группы
            </span>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              title="Новая группа"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-1">
            {groups.length === 0 ? (
              <p className="px-3 text-xs text-muted-foreground">Пока нет групп</p>
            ) : (
              groups.map((g) => {
                const active = pathname === `/groups/${g.id}`;
                return (
                  <Link
                    key={g.id}
                    href={`/groups/${g.id}`}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors ${
                      active ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2 truncate">
                      <Users className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{g.name}</span>
                    </span>
                    <VisibilityIcon visibility={g.visibility} />
                  </Link>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div className="space-y-3 border-t border-border pt-4 mt-4">
        <InstallPwaButton compact />
        <div className="rounded-lg border border-border bg-muted/50 p-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium">
              <HardDrive className="h-3.5 w-3.5 text-primary" /> Память
            </span>
            <span className="tabular-nums text-muted-foreground">{usedPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${usedPct}%` }} />
          </div>
          <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground">
            {formatBytes(user.storage_used_bytes)} / {formatBytes(user.storage_quota_bytes)}
          </p>
        </div>

        <div className="flex items-center justify-between px-1">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium">{user.display_name || user.username}</p>
            <p className="truncate text-[11px] text-muted-foreground">@{user.username}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={handleLogout} title="Выйти">
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop sidebar */}
      <aside className="hidden sticky top-0 h-screen w-64 shrink-0 border-r border-border bg-card md:block">
        {sidebarContent}
      </aside>

      {/* Mobile header & drawer */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-card/90 backdrop-blur-md px-4 py-3 md:hidden">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <BrandMark className="h-7 w-7" />
            <span className="text-sm font-semibold">DropVault</span>
          </Link>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={toggleNotifications}
              title="Уведомления"
            >
              {notifEnabled ? <Bell className="h-4 w-4 text-primary" /> : <BellOff className="h-4 w-4 text-muted-foreground" />}
            </Button>
            <ThemeToggle />
            <Button type="button" variant="ghost" size="icon" onClick={() => setMobileOpen(!mobileOpen)} aria-label="Меню">
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
          </div>
        </header>

        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex md:hidden">
            <div className="w-72 bg-card border-r border-border">{sidebarContent}</div>
            <div className="flex-1 bg-black/50 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
          </div>
        )}

        <main className="flex-1 px-3.5 py-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>

      {/* Create Group Modal */}
      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Создать общую группу"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreateGroup}
            onClick={(e) => e.stopPropagation()}
            className="surface-card w-full max-w-md space-y-4 p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Создать общую группу</h2>
              <Button type="button" variant="ghost" size="icon" onClick={() => setCreateOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium">Название группы</label>
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Например: Экзамены или Клиенты"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Описание (необязательно)</label>
                <Input value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Для чего эта группа?" />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium">Режим доступа</label>
                <div className="space-y-2">
                  {[
                    { id: "private" as GroupVisibility, title: "Приватная (только участники)", desc: "Доступ только добавленным пользователям" },
                    { id: "public_view" as GroupVisibility, title: "Публичная (просмотр без логина)", desc: "Любой по ссылке может смотреть и скачивать" },
                    { id: "public_drop" as GroupVisibility, title: "Открытая (отправка без логина)", desc: "Гости без регистрации могут смотреть И отправлять" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNewVis(opt.id)}
                      className={`w-full rounded-xl border p-3 text-left transition-colors ${
                        newVis === opt.id ? "border-primary bg-primary/10" : "border-border hover:bg-accent/50"
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Globe className="h-3.5 w-3.5 text-primary" />
                        {opt.title}
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{opt.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between rounded-xl border border-border p-3 cursor-pointer">
                <div>
                  <p className="text-xs font-medium">Разрешить сохранять в подборки</p>
                  <p className="text-[11px] text-muted-foreground">Участники смогут забирать файлы в свои личные подборки</p>
                </div>
                <input
                  type="checkbox"
                  checked={newAllowSave}
                  onChange={(e) => setNewAllowSave(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl border border-border p-3 cursor-pointer">
                <div>
                  <p className="text-xs font-medium">Разрешить скачивание файлов</p>
                  <p className="text-[11px] text-muted-foreground">Если выключено — только просмотр внутри DropVault</p>
                </div>
                <input
                  type="checkbox"
                  checked={newAllowDownload}
                  onChange={(e) => setNewAllowDownload(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
                Отмена
              </Button>
              <Button type="submit" disabled={creating || !newName.trim()}>
                {creating ? "Создаём..." : "Создать"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Collection Modal */}
      {collModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingColl ? "Редактировать подборку" : "Новая подборка"}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => {
            setCollModalOpen(false);
            setEditingColl(null);
            setCollName("");
          }}
        >
          <form
            onSubmit={handleSaveCollection}
            onClick={(e) => e.stopPropagation()}
            className="surface-card w-full max-w-sm space-y-4 p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                {editingColl ? "Редактировать подборку" : "Новая подборка"}
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => {
                  setCollModalOpen(false);
                  setEditingColl(null);
                  setCollName("");
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium">Название</label>
                <Input
                  value={collName}
                  onChange={(e) => setCollName(e.target.value)}
                  placeholder="Например: Экзамены, Конспекты, Важное"
                  required
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium">Цвет метки</label>
                <div className="flex gap-2">
                  {COLL_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCollColor(c)}
                      className={`h-7 w-7 rounded-full transition-transform ${
                        collColor === c ? "scale-110 ring-2 ring-foreground ring-offset-2 ring-offset-background" : ""
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setCollModalOpen(false);
                  setEditingColl(null);
                  setCollName("");
                }}
              >
                Отмена
              </Button>
              <Button type="submit" disabled={creatingColl || !collName.trim()}>
                {creatingColl ? "..." : editingColl ? "Сохранить" : "Создать"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
