"use client";

import * as React from "react";
import { Copy, Eye, FolderLock, RefreshCw, Trash2, UploadCloud, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { Group, GroupMember, GroupVisibility } from "@/lib/types";

interface GroupSettingsModalProps {
  group: Group;
  members: GroupMember[];
  currentUserId: string;
  onClose: () => void;
  onUpdated: () => void;
}

export function GroupSettingsModal({
  group,
  members,
  currentUserId,
  onClose,
  onUpdated,
}: GroupSettingsModalProps) {
  const [inviteIdent, setInviteIdent] = React.useState("");
  const [inviteRole, setInviteRole] = React.useState<"editor" | "viewer">("editor");
  const [pinInput, setPinInput] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const guestUrl = `${origin}/s/${group.public_token}`;
  const memberInviteUrl = `${origin}/join/${group.invite_token}`;
  const isOwner = group.my_role === "owner";

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function setVisibility(vis: GroupVisibility) {
    if (!isOwner) return;
    setBusy(true);
    try {
      await api.updateGroup(group.id, { visibility: vis });
      toast.success(`Режим доступа обновлён`);
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось обновить режим доступа");
    } finally {
      setBusy(false);
    }
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteIdent.trim()) return;
    setBusy(true);
    try {
      await api.inviteMember(group.id, { identifier: inviteIdent.trim(), role: inviteRole });
      setInviteIdent("");
      toast.success("Участник добавлен");
      onUpdated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось добавить участника");
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} скопирована`);
    } catch {
      toast.error("Не удалось скопировать");
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${group.name} — Доступ и участники`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">{group.name} — Доступ и участники</h2>
            <p className="text-xs text-muted-foreground">
              Настройте права участников или откройте гостевой доступ без регистрации.
            </p>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Закрыть">
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Visibility Modes */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-muted-foreground">
            Режим доступа к группе
          </h3>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {[
              {
                id: "private" as GroupVisibility,
                icon: FolderLock,
                title: "Private",
                desc: "Members only. Hidden from guests.",
              },
              {
                id: "public_view" as GroupVisibility,
                icon: Eye,
                title: "Public View",
                desc: "Guests with link can view & download.",
              },
              {
                id: "public_drop" as GroupVisibility,
                icon: UploadCloud,
                title: "Public Drop",
                desc: "Guests can view AND drop without login.",
              },
            ].map((m) => {
              const Icon = m.icon;
              const active = group.visibility === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={!isOwner || busy}
                  onClick={() => setVisibility(m.id)}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    active ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border hover:bg-accent/50"
                  } ${!isOwner ? "opacity-75 cursor-not-allowed" : ""}`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Icon className={`h-4 w-4 ${active ? "text-primary" : "text-muted-foreground"}`} />
                    {m.title}
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">{m.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Allow Save to Collections + Allow Download + Group PIN */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 p-3.5">
            <div className="pr-4">
              <p className="text-xs font-semibold">Разрешить сохранять в личные подборки</p>
              <p className="text-[11px] text-muted-foreground">
                Если выключено, участники не смогут забирать файлы группы в свои подборки (защищённые файлы запрещены всегда).
              </p>
            </div>
            <input
              type="checkbox"
              disabled={!isOwner || busy}
              checked={group.allow_save}
              onChange={async (e) => {
                setBusy(true);
                try {
                  await api.updateGroup(group.id, { allow_save: e.target.checked });
                  toast.success(e.target.checked ? "Сохранение в подборки разрешено" : "Сохранение в подборки запрещено");
                  onUpdated();
                } finally {
                  setBusy(false);
                }
              }}
              className="h-4 w-4 accent-primary cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 p-3.5">
            <div className="pr-4">
              <p className="text-xs font-semibold">Разрешить скачивание файлов (allow_download)</p>
              <p className="text-[11px] text-muted-foreground">
                Если выключено, фото, PDF и аудио можно смотреть только внутри DropVault без кнопки «Скачать».
              </p>
            </div>
            <input
              type="checkbox"
              disabled={!isOwner || busy}
              checked={group.allow_download !== false}
              onChange={async (e) => {
                setBusy(true);
                try {
                  await api.updateGroup(group.id, { allow_download: e.target.checked });
                  toast.success(e.target.checked ? "Скачивание разрешено" : "Скачивание запрещено (только просмотр)");
                  onUpdated();
                } finally {
                  setBusy(false);
                }
              }}
              className="h-4 w-4 accent-primary cursor-pointer"
            />
          </div>

          {isOwner && (
            <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold">
                  PIN-код для гостевой ссылки {group.has_pin ? "• Включён 🔒" : "• Отключён"}
                </p>
                {group.has_pin && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await api.updateGroup(group.id, { clear_pin: true });
                        toast.success("PIN-код группы снят");
                        onUpdated();
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Снять PIN
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Input
                  type="password"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder={group.has_pin ? "Новый PIN для замены..." : "Задать PIN-код (например 4321)"}
                  className="h-8 text-xs"
                  maxLength={32}
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || !pinInput.trim()}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api.updateGroup(group.id, { pin: pinInput.trim() });
                      setPinInput("");
                      toast.success("PIN-код группы сохранён");
                      onUpdated();
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Сохранить PIN
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Guest Link (for unregistered users) */}
        {group.visibility !== "private" && (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-primary">
                Guest Link (No Registration Required)
              </span>
              {isOwner && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await api.regeneratePublicLink(group.id);
                    toast.success("Guest link regenerated");
                    onUpdated();
                  }}
                >
                  <RefreshCw className="h-3 w-3" /> Reset
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Input readOnly value={guestUrl} className="font-mono text-xs" />
              <Button type="button" size="sm" onClick={() => copyText(guestUrl, "Guest link")}>
                <Copy className="h-3.5 w-3.5" /> Copy
              </Button>
            </div>
          </div>
        )}

        {/* Member Invite Link */}
        <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Member Invite Link (Registered Users)</span>
            {isOwner && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={async () => {
                  await api.regenerateInvite(group.id);
                  toast.success("Invite link regenerated");
                  onUpdated();
                }}
              >
                <RefreshCw className="h-3 w-3" /> Reset
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Input readOnly value={memberInviteUrl} className="font-mono text-xs" />
            <Button type="button" size="sm" variant="secondary" onClick={() => copyText(memberInviteUrl, "Invite link")}>
              <Copy className="h-3.5 w-3.5" /> Copy
            </Button>
          </div>
        </div>

        {/* Direct Invite by Username / Email */}
        {isOwner && (
          <form onSubmit={handleInvite} className="space-y-2">
            <label className="text-xs font-semibold text-muted-foreground">
              Добавить участника по логину или email
            </label>
            <div className="flex flex-wrap gap-2">
              <Input
                value={inviteIdent}
                onChange={(e) => setInviteIdent(e.target.value)}
                placeholder="username or email@example.com"
                className="flex-1 min-w-[200px]"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as "editor" | "viewer")}
                className="h-9 rounded-lg border border-input bg-background px-3 text-xs"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
              <Button type="submit" disabled={busy || !inviteIdent.trim()}>
                <UserPlus className="h-4 w-4" /> Add
              </Button>
            </div>
          </form>
        )}

        {/* Members List */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-muted-foreground">
            Участники ({members.length})
          </h3>
          <div className="divide-y divide-border rounded-xl border border-border">
            {members.map((m) => (
              <div key={m.id} className="flex items-center justify-between px-3 py-2.5 text-sm">
                <div>
                  <p className="font-medium text-xs">{m.display_name || m.username}</p>
                  <p className="text-[11px] text-muted-foreground">
                    @{m.username} · {m.email}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {isOwner && m.role !== "owner" ? (
                    <>
                      <select
                        value={m.role}
                        onChange={async (e) => {
                          await api.updateMemberRole(group.id, m.user_id, e.target.value as "editor" | "viewer");
                          toast.success("Role updated");
                          onUpdated();
                        }}
                        className="h-7 rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="editor">editor</option>
                        <option value="viewer">viewer</option>
                      </select>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={async () => {
                          await api.removeMember(group.id, m.user_id);
                          toast.success("Member removed");
                          onUpdated();
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    </>
                  ) : (
                    <span className="rounded-md bg-secondary px-2 py-0.5 text-xs font-medium">
                      {m.role}
                      {m.user_id === currentUserId ? " (you)" : ""}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
