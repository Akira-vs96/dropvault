"use client";

import * as React from "react";
import {
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Pencil,
  Pin,
  Star,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { Item } from "@/lib/types";
import { formatBytes, formatRelativeTime } from "@/lib/utils";

interface ItemCardProps {
  item: Item;
  publicToken?: string | null;
  canEdit?: boolean;
  showFavorite?: boolean;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onChanged: () => void;
}

function formatExpiryRemaining(expiresAt: string): string {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return "Истекло";
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `${mins} мин`;
  const hrs = Math.ceil(mins / 60);
  if (hrs < 24) return `${hrs} ч`;
  return `${Math.ceil(hrs / 24)} д`;
}

export function ItemCard({
  item,
  publicToken = null,
  canEdit = true,
  showFavorite = true,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onChanged,
}: ItemCardProps) {
  const [copied, setCopied] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [editTitle, setEditTitle] = React.useState(item.title || "");
  const [editContent, setEditContent] = React.useState(item.content || "");
  const [editTags, setEditTags] = React.useState((item.tags || []).join(", "));
  const [editExpiry, setEditExpiry] = React.useState<string>("keep");
  const [saving, setSaving] = React.useState(false);

  async function handleCopy() {
    const val = item.content || item.file_name || item.title || "";
    if (!val) return;
    await navigator.clipboard.writeText(val);
    setCopied(true);
    toast.success("Скопировано в буфер");
    setTimeout(() => setCopied(false), 1500);
  }

  async function handleDownload() {
    try {
      const res = publicToken
        ? await api.guestDownloadUrl(publicToken, item.id)
        : await api.getDownloadUrl(item.id);
      if (res.download_url.includes("storage.local.dropvault")) {
        toast.info("Storage key ready (configure R2 keys for live file download)");
        return;
      }
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed");
    }
  }

  async function togglePin() {
    try {
      await api.updateItem(item.id, { is_pinned: !item.is_pinned });
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update pin");
    }
  }

  async function toggleFavorite() {
    try {
      if (item.is_favorite) {
        await api.removeFavorite(item.id);
        toast.success("Убрано из избранного");
      } else {
        await api.addFavorite(item.id);
        toast.success("Добавлено в избранное");
      }
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update favorite");
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        title: editTitle.trim() || "",
        content: editContent.trim(),
        tags: editTags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      };
      if (editExpiry === "clear") {
        body.clear_expiration = true;
      } else if (editExpiry !== "keep") {
        body.expires_in_minutes = Number(editExpiry);
      }

      await api.updateItem(item.id, body);
      setEditing(false);
      setEditExpiry("keep");
      toast.success("Сохранено");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось сохранить");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    try {
      await api.deleteItem(item.id);
      toast.success("Удалено");
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  }

  return (
    <div
      className={`surface-card group flex min-w-0 flex-col justify-between p-4 transition-all ${
        selected ? "border-primary ring-2 ring-primary/25" : "hover:border-primary/40"
      }`}
    >
      <div>
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {selectionMode && onToggleSelect && (
              <input
                type="checkbox"
                checked={selected}
                onChange={() => onToggleSelect(item.id)}
                className="h-4 w-4 accent-primary cursor-pointer rounded"
                aria-label="Выбрать запись"
              />
            )}
            <Badge variant={item.type === "link" ? "default" : item.type === "file" ? "success" : "secondary"}>
              {item.type.toUpperCase()}
            </Badge>
            {item.is_pinned && (
              <Badge variant="warning">
                <Pin className="h-3 w-3" /> Закреплено
              </Badge>
            )}
            {item.expires_at && (
              <Badge variant="outline" title={`Автоудаление: ${new Date(item.expires_at).toLocaleString()}`}>
                <Clock className="h-3 w-3 text-amber-500" /> {formatExpiryRemaining(item.expires_at)}
              </Badge>
            )}
            {item.group_name && <Badge variant="outline">{item.group_name}</Badge>}
          </div>
          <span className="text-xs text-muted-foreground shrink-0">{formatRelativeTime(item.created_at)}</span>
        </div>

        {editing ? (
          <form onSubmit={handleSaveEdit} className="space-y-2 my-1">
            <Input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Название / Тема"
              className="h-8 text-xs font-medium"
            />
            <textarea
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              placeholder={item.type === "file" ? "Описание файла или фото..." : "Текст или ссылка..."}
              rows={3}
              className="w-full rounded-lg border border-input bg-background p-2 text-xs outline-none focus:border-primary"
            />
            <Input
              value={editTags}
              onChange={(e) => setEditTags(e.target.value)}
              placeholder="Теги через запятую"
              className="h-8 text-xs"
            />
            <select
              value={editExpiry}
              onChange={(e) => setEditExpiry(e.target.value)}
              className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none"
            >
              <option value="keep">Срок автоудаления: не менять</option>
              <option value="clear">Убрать автоудаление</option>
              <option value="15">Удалить через 15 мин</option>
              <option value="60">Удалить через 1 час</option>
              <option value="1440">Удалить через 24 часа</option>
              <option value="10080">Удалить через 7 дней</option>
            </select>
            <div className="flex justify-end gap-1.5">
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                <X className="h-3.5 w-3.5" /> Отмена
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                <Check className="h-3.5 w-3.5" /> Сохранить
              </Button>
            </div>
          </form>
        ) : (
          <>
            {(item.title || item.og_title || item.file_name) && (
              <h3 className="mb-1.5 line-clamp-2 text-sm font-semibold text-foreground break-words">
                {item.title || item.og_title || item.file_name}
              </h3>
            )}

            {item.type === "text" && item.content && (
              <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 font-mono text-xs text-foreground/90">
                {item.content}
              </pre>
            )}

            {item.type === "link" && item.content && (
              <div className="space-y-2">
                {item.og_image && (
                  <img
                    src={item.og_image}
                    alt={item.og_title || "Link preview"}
                    className="h-36 w-full rounded-lg border border-border object-cover"
                  />
                )}
                {item.og_description && (
                  <p className="line-clamp-2 text-xs text-muted-foreground">{item.og_description}</p>
                )}
                <a
                  href={item.content}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex max-w-full items-center gap-1.5 truncate text-xs text-primary hover:underline"
                >
                  {item.og_favicon ? (
                    <img src={item.og_favicon} alt="" className="h-3.5 w-3.5 rounded-sm" />
                  ) : (
                    <Globe className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="truncate">{item.content}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </div>
            )}

            {item.type === "file" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-xl border border-border/70 dark:border-transparent bg-muted/50 p-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{item.file_name}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {formatBytes(item.file_size)} · {item.file_mime || "file"}
                      </p>
                    </div>
                  </div>
                  <Button type="button" size="sm" variant="secondary" onClick={handleDownload}>
                    <Download className="h-3.5 w-3.5" />
                  </Button>
                </div>
                {item.content && (
                  <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground px-1">
                    {item.content}
                  </p>
                )}
              </div>
            )}

            {item.tags?.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1">
                {item.tags.map((t) => (
                  <span key={t} className="rounded-md bg-secondary px-2 py-0.5 text-[11px] text-secondary-foreground">
                    #{t}
                  </span>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between border-t border-border/80 dark:border-border/40 pt-2.5">
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground truncate">
          <UserIcon className="h-3 w-3 shrink-0" />
          {item.guest_author_name ? `${item.guest_author_name} (Guest)` : item.author_name || "You"}
        </span>

        <div className="flex items-center gap-1">
          {item.type !== "file" && (
            <Button type="button" variant="ghost" size="icon" onClick={handleCopy} title="Копировать">
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
          )}
          {showFavorite && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={toggleFavorite}
              title={item.is_favorite ? "Убрать из избранного" : "В избранное"}
            >
              <Star className={`h-3.5 w-3.5 ${item.is_favorite ? "fill-amber-400 text-amber-400" : ""}`} />
            </Button>
          )}
          {canEdit && (
            <>
              <Button type="button" variant="ghost" size="icon" onClick={() => setEditing(!editing)} title="Редактировать">
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" variant="ghost" size="icon" onClick={togglePin} title="Закрепить">
                <Pin className={`h-3.5 w-3.5 ${item.is_pinned ? "text-primary" : ""}`} />
              </Button>
              <Button
                type="button"
                variant={confirmDelete ? "destructive" : "ghost"}
                size={confirmDelete ? "sm" : "icon"}
                onClick={handleDelete}
                title="Удалить"
                className={confirmDelete ? "h-7 px-2 text-xs" : "hover:text-destructive"}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {confirmDelete && <span>Удалить?</span>}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
