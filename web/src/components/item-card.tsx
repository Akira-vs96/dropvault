"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  Check,
  Clock,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileAudio,
  FileText,
  Flame,
  FolderMinus,
  FolderPlus,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  QrCode,
  Send,
  SmilePlus,
  Star,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useProtectedPreview } from "@/components/protected-preview-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Item } from "@/lib/types";
import { formatBytes, formatRelativeTime, isSafeHttpUrl } from "@/lib/utils";

const QrModal = dynamic(() => import("@/components/qr-modal").then((m) => m.QrModal), {
  ssr: false,
});

interface ItemCardProps {
  item: Item;
  publicToken?: string | null;
  groupPin?: string | null;
  allowGuestComment?: boolean;
  canEdit?: boolean;
  showFavorite?: boolean;
  activeCollectionId?: string | null;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onChanged: () => void;
}

const REACTION_CHOICES = ["👍", "❤️", "🔥", "✅", "👀", "😂"];

function looksLikeCode(content: string): boolean {
  if (content.includes("```")) return true;
  const lines = content.split("\n");
  if (lines.length < 2) return false;
  return /(const |let |var |function |def |class |import |from |export |return |SELECT |CREATE |<\/?[a-z]+>|=>|\{\s*$)/i.test(
    content
  );
}

function getHostname(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, "");
  } catch {
    return urlStr;
  }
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

function isPreviewableMime(mime?: string | null): boolean {
  if (!mime) return false;
  return (
    mime.startsWith("image/") ||
    mime.startsWith("audio/") ||
    mime.startsWith("video/") ||
    mime === "application/pdf"
  );
}

export function ItemCard({
  item,
  publicToken = null,
  groupPin = null,
  allowGuestComment = false,
  canEdit = true,
  showFavorite = true,
  activeCollectionId = null,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onChanged,
}: ItemCardProps) {
  const qc = useQueryClient();
  const [copied, setCopied] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [ogImageFailed, setOgImageFailed] = React.useState(false);
  const [faviconFailed, setFaviconFailed] = React.useState(false);
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    };
  }, []);
  const [editing, setEditing] = React.useState(false);
  const [editTitle, setEditTitle] = React.useState(item.title || "");
  const [editContent, setEditContent] = React.useState(item.content || "");
  const [editTags, setEditTags] = React.useState((item.tags || []).join(", "));
  const [editExpiry, setEditExpiry] = React.useState<string>("keep");
  const [saving, setSaving] = React.useState(false);

  // Save-to-Collection modal
  const [collPickerOpen, setCollPickerOpen] = React.useState(false);
  const [quickCollName, setQuickCollName] = React.useState("");
  const collectionsQ = useQuery({
    queryKey: ["collections"],
    queryFn: api.listCollections,
    enabled: collPickerOpen && !publicToken,
  });

  // Inline viewer / PIN / max-views / view-once reveal modal
  const { openPreview } = useProtectedPreview();
  const [loadingPreview, setLoadingPreview] = React.useState(false);
  const [pinPromptOpen, setPinPromptOpen] = React.useState(false);
  const [itemPin, setItemPin] = React.useState("");
  const [pinError, setPinError] = React.useState("");

  // QR Modal
  const [qrOpen, setQrOpen] = React.useState(false);

  // Reactions & Comments
  const [emojiMenuOpen, setEmojiMenuOpen] = React.useState(false);
  const [commentsOpen, setCommentsOpen] = React.useState(false);
  const [commentBody, setCommentBody] = React.useState("");
  const [postingComment, setPostingComment] = React.useState(false);
  const commentsQ = useQuery({
    queryKey: ["comments", item.id, publicToken, groupPin],
    queryFn: () =>
      publicToken
        ? api.guestListComments(publicToken, item.id, groupPin || undefined)
        : api.listComments(item.id),
    enabled: commentsOpen,
  });

  async function handleCopy() {
    const val = item.content || item.file_name || item.title || "";
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopied(true);
      toast.success("Скопировано в буфер");
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Не удалось скопировать в буфер");
    }
  }

  async function handleDownload() {
    try {
      const res = publicToken
        ? await api.guestDownloadUrl(publicToken, item.id, false, groupPin || undefined)
        : await api.getDownloadUrl(item.id, false);
      if (res.download_url.includes("storage.local.dropvault")) {
        toast.info("Storage key ready (configure R2 keys for live file download)");
        return;
      }
      window.open(res.download_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Download failed");
    }
  }

  async function revealWithPin(pinVal?: string) {
    setLoadingPreview(true);
    setPinError("");
    try {
      const revealed = publicToken
        ? await api.guestRevealItem(publicToken, item.id, pinVal, groupPin || undefined)
        : await api.revealItem(item.id, pinVal);
      setPinPromptOpen(false);
      setItemPin("");
      if (revealed.view_url?.includes("storage.local.dropvault")) {
        toast.info("Файл доступен только при подключенном R2");
        return;
      }
      openPreview(revealed, {
        viewerLabel: item.author_name || "DropVault",
        onClosed: onChanged,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg === "PIN_REQUIRED") {
        setPinPromptOpen(true);
      } else if (msg === "INVALID_PIN") {
        setPinPromptOpen(true);
        setPinError("Неверный PIN-код");
      } else {
        toast.error(msg || "Запись уже удалена или недоступна");
        setPinPromptOpen(false);
        onChanged();
      }
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleOpenPreview() {
    if (item.has_pin && !itemPin) {
      setPinError("");
      setPinPromptOpen(true);
      return;
    }
    await revealWithPin(itemPin || undefined);
  }

  async function handleToggleReaction(emoji: string) {
    if (publicToken) return;
    setEmojiMenuOpen(false);
    try {
      await api.toggleReaction(item.id, emoji);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка реакции");
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentBody.trim()) return;
    setPostingComment(true);
    try {
      if (publicToken) {
        await api.guestAddComment(publicToken, item.id, commentBody.trim(), "Guest", groupPin || undefined);
      } else {
        await api.addComment(item.id, commentBody.trim());
      }
      setCommentBody("");
      qc.invalidateQueries({ queryKey: ["comments", item.id] });
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось отправить комментарий");
    } finally {
      setPostingComment(false);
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
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = setTimeout(() => setConfirmDelete(false), 3000);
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

  const isAudio = item.file_mime?.startsWith("audio/");
  const isProtected = Boolean(item.view_once || item.has_pin || item.max_views);
  const canDownloadFile = item.can_download !== false && !isProtected;
  const isCodeBlock = item.type === "text" && item.content ? looksLikeCode(item.content) : false;

  return (
    <>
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
                {isAudio
                  ? "ГС / Аудио"
                  : isCodeBlock
                    ? "Код"
                    : item.type === "link"
                      ? "Ссылка"
                      : item.type === "file"
                        ? "Файл"
                        : "Текст"}
              </Badge>
              {item.view_once && (
                <Badge variant="warning">
                  <Flame className="h-3 w-3" /> 1 просмотр
                  {item.view_once_after_audio
                    ? item.view_once_duration_sec
                      ? ` · После ГС (${item.view_once_duration_sec}с)`
                      : " · После ГС"
                    : item.view_once_duration_sec
                      ? ` · ${item.view_once_duration_sec >= 60 ? `${item.view_once_duration_sec / 60}м` : `${item.view_once_duration_sec}с`}`
                      : " · ∞"}
                </Badge>
              )}
              {!item.view_once && item.max_views && (
                <Badge variant="warning">
                  <Eye className="h-3 w-3" /> {item.view_count || 0}/{item.max_views}
                </Badge>
              )}
              {item.has_pin && (
                <Badge variant="outline" className="border-amber-500/40 text-amber-500">
                  <Lock className="h-3 w-3" /> PIN
                </Badge>
              )}
              {item.can_download === false && item.type === "file" && (
                <Badge variant="outline" title="Скачивание запрещено владельцем группы">
                  Без скачивания
                </Badge>
              )}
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

          {isProtected ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-center space-y-2.5 my-1">
              {item.has_pin ? (
                <Lock className="mx-auto h-6 w-6 text-amber-500" />
              ) : (
                <Flame className="mx-auto h-6 w-6 text-amber-500" />
              )}
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-foreground">
                  {item.title || (item.has_pin ? "Защищено PIN-кодом" : "Ограниченный доступ")}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {item.group_id && item.is_author
                    ? `Вы автор — можете просматривать повторно и управлять записью (просмотров участниками: ${item.view_count || 0}). Для остальных — ${item.view_once ? "одноразовый просмотр" : "доступ по лимиту"}.`
                    : item.view_once
                      ? item.view_once_after_audio
                        ? item.view_once_duration_sec
                          ? `Одноразовый просмотр — удалится${item.group_id ? " для вас" : ""} через ${item.view_once_duration_sec} сек после окончания ГС (скриншоты заблокированы).`
                          : `Одноразовый просмотр — удалится${item.group_id ? " для вас" : ""} после полного прослушивания ГС (скриншоты заблокированы).`
                        : item.view_once_duration_sec
                          ? `Одноразовый просмотр — таймер ${item.view_once_duration_sec >= 60 ? `${item.view_once_duration_sec / 60} мин` : `${item.view_once_duration_sec} сек`}${item.group_id ? " (удалится только для вас)" : ""} (скриншоты заблокированы).`
                          : `Одноразовый просмотр — время просмотра не ограничено, удалится${item.group_id ? " для вас" : ""} после закрытия (скриншоты заблокированы).`
                      : item.max_views
                        ? `Осталось открытий: ${Math.max(0, item.max_views - (item.view_count || 0))} из ${item.max_views}`
                        : "Требуется ввод PIN-кода для просмотра."}
                </p>
              </div>
              <Button type="button" size="sm" onClick={handleOpenPreview} disabled={loadingPreview}>
                {loadingPreview ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : item.has_pin ? (
                  <KeyRound className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                {item.has_pin ? "Ввести PIN и открыть" : "Открыть"}
              </Button>
            </div>
          ) : editing ? (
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
                <div className="relative rounded-lg border border-border bg-muted/50 overflow-hidden">
                  {isCodeBlock && (
                    <div className="flex items-center justify-between border-b border-border bg-card/80 px-3 py-1.5 text-[11px] text-muted-foreground">
                      <span className="flex items-center gap-1 font-mono">
                        <Code2 className="h-3 w-3 text-primary" /> code
                      </span>
                      <button
                        type="button"
                        onClick={handleCopy}
                        className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
                      >
                        {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                        {copied ? "Скопировано" : "Копировать"}
                      </button>
                    </div>
                  )}
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-xs text-foreground/90">
                    {item.content}
                  </pre>
                </div>
              )}

              {item.type === "link" && item.content && (
                <a
                  href={isSafeHttpUrl(item.content) ? item.content : "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block rounded-lg border border-border bg-muted/40 p-2.5 space-y-2 hover:border-primary/50 transition-colors"
                >
                  {item.og_image && isSafeHttpUrl(item.og_image) && !ogImageFailed && (
                    <img
                      src={item.og_image}
                      alt={item.og_title || "Превью ссылки"}
                      onError={() => setOgImageFailed(true)}
                      className="h-32 w-full rounded-lg border border-border object-cover"
                    />
                  )}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="flex items-center gap-1.5 truncate">
                        {item.og_favicon && isSafeHttpUrl(item.og_favicon) && !faviconFailed ? (
                          <img
                            src={item.og_favicon}
                            alt=""
                            onError={() => setFaviconFailed(true)}
                            className="h-3.5 w-3.5 rounded-sm shrink-0"
                          />
                        ) : (
                          <Globe className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate font-medium">{getHostname(item.content)}</span>
                      </span>
                      <ExternalLink className="h-3 w-3 shrink-0 text-primary" />
                    </div>
                    {item.og_description && (
                      <p className="line-clamp-2 text-xs text-muted-foreground">{item.og_description}</p>
                    )}
                    <p className="truncate text-xs text-primary">{item.content}</p>
                  </div>
                </a>
              )}

              {item.type === "file" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 p-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                        {isAudio ? <FileAudio className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">{item.file_name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {formatBytes(item.file_size)} · {item.file_mime || "file"}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isPreviewableMime(item.file_mime) && (
                        <Button
                          type="button"
                          size="icon"
                          variant="secondary"
                          onClick={handleOpenPreview}
                          disabled={loadingPreview}
                          title="Просмотр без скачивания"
                        >
                          {loadingPreview ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                        </Button>
                      )}
                      {canDownloadFile && (
                        <Button type="button" size="icon" variant="secondary" onClick={handleDownload} title="Скачать">
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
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

        {/* Reactions Row (group or interactive) */}
        {((item.reactions && item.reactions.length > 0) || !publicToken) && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 relative">
            {(item.reactions ?? []).map((r) => (
              <button
                key={r.emoji}
                type="button"
                disabled={Boolean(publicToken)}
                onClick={() => handleToggleReaction(r.emoji)}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                  r.reacted_by_me
                    ? "border-primary/60 bg-primary/15 text-primary font-medium"
                    : "border-border/70 bg-muted/40 text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{r.emoji}</span>
                <span>{r.count}</span>
              </button>
            ))}
            {!publicToken && (
              <button
                type="button"
                onClick={() => setEmojiMenuOpen(!emojiMenuOpen)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-border/80 text-muted-foreground hover:border-primary/50 hover:text-foreground"
                title="Поставить реакцию"
              >
                <SmilePlus className="h-3.5 w-3.5" />
              </button>
            )}
            {emojiMenuOpen && (
              <div className="absolute bottom-7 left-0 z-20 flex items-center gap-1 rounded-xl border border-border bg-card p-1.5 shadow-lg">
                {REACTION_CHOICES.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => handleToggleReaction(em)}
                    className="rounded-lg px-1.5 py-1 text-sm hover:bg-accent"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/80 dark:border-border/40 pt-2.5">
          <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
            <UserIcon className="h-3 w-3 shrink-0" />
            <span className="truncate">{item.guest_author_name ? `${item.guest_author_name} (Гость)` : item.author_name || "Вы"}</span>
          </span>

          <div className="flex flex-wrap items-center gap-0.5 ml-auto">
            {!isProtected && item.type === "link" && item.content && (
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => setQrOpen(true)} title="QR-код ссылки" aria-label="QR-код ссылки">
                <QrCode className="h-3.5 w-3.5" />
              </Button>
            )}
            {!isProtected && item.type !== "file" && (
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={handleCopy} title="Копировать" aria-label="Копировать">
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setCommentsOpen(!commentsOpen)}
              title="Комментарии"
              aria-label="Комментарии"
              className={`h-7 px-1.5 gap-1 text-[11px] ${commentsOpen ? "bg-accent text-foreground" : "text-muted-foreground"}`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {(item.comment_count ?? 0) > 0 && <span>{item.comment_count}</span>}
            </Button>
            {!isProtected && showFavorite && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={toggleFavorite}
                title={item.is_favorite ? "Убрать из избранного" : "В избранное"}
                aria-label={item.is_favorite ? "Убрать из избранного" : "В избранное"}
              >
                <Star className={`h-3.5 w-3.5 ${item.is_favorite ? "fill-amber-400 text-amber-400" : ""}`} />
              </Button>
            )}
            {!publicToken && !isProtected && item.can_save !== false && !activeCollectionId && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setCollPickerOpen(true)}
                title="Добавить в подборку"
                aria-label="Добавить в подборку"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </Button>
            )}
            {!publicToken && activeCollectionId && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={async () => {
                  await api.removeItemFromCollection(activeCollectionId, item.id);
                  toast.success("Убрано из подборки");
                  qc.invalidateQueries({ queryKey: ["collections"] });
                  onChanged();
                }}
                title="Убрать из подборки"
                aria-label="Убрать из подборки"
              >
                <FolderMinus className="h-3.5 w-3.5 text-muted-foreground" />
              </Button>
            )}
            {canEdit && (
              <>
                {!isProtected && (
                  <>
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => setEditing(!editing)} title="Редактировать" aria-label="Редактировать">
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={togglePin} title="Закрепить" aria-label="Закрепить">
                      <Pin className={`h-3.5 w-3.5 ${item.is_pinned ? "text-primary" : ""}`} />
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  variant={confirmDelete ? "destructive" : "ghost"}
                  size={confirmDelete ? "sm" : "icon"}
                  onClick={handleDelete}
                  title="Удалить"
                  aria-label="Удалить"
                  className={confirmDelete ? "h-7 px-2 text-xs" : "h-7 w-7 hover:text-destructive"}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {confirmDelete && <span>Удалить?</span>}
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Comments Drawer */}
        {commentsOpen && (
          <div className="mt-2.5 border-t border-border/60 pt-2.5 space-y-2">
            {commentsQ.isLoading ? (
              <p className="text-[11px] text-muted-foreground">Загрузка комментариев...</p>
            ) : (commentsQ.data ?? []).length === 0 ? (
              <p className="text-[11px] text-muted-foreground">Пока нет комментариев.</p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {(commentsQ.data ?? []).map((c) => (
                  <div key={c.id} className="flex items-start justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold text-[11px]">{c.author_name}: </span>
                      <span className="break-words text-foreground/90">{c.body}</span>
                    </div>
                    {c.can_delete && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteComment(item.id, c.id);
                          qc.invalidateQueries({ queryKey: ["comments", item.id] });
                          onChanged();
                        }}
                        className="text-muted-foreground hover:text-destructive shrink-0 pt-0.5"
                        title="Удалить"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {(!publicToken || allowGuestComment) && (
              <form onSubmit={handleAddComment} className="flex gap-1.5">
                <Input
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Написать комментарий..."
                  className="h-8 text-xs"
                  maxLength={500}
                />
                <Button type="submit" size="icon" className="h-8 w-8 shrink-0" disabled={postingComment || !commentBody.trim()}>
                  <Send className="h-3.5 w-3.5" />
                </Button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Save to Collection Modal */}
      {collPickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="surface-card w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Добавить в подборку</h3>
              <Button type="button" variant="ghost" size="icon" onClick={() => setCollPickerOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {(collectionsQ.data ?? []).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={async () => {
                    try {
                      await api.addItemToCollection(c.id, item.id);
                      toast.success(`Сохранено в «${c.name}»`);
                      qc.invalidateQueries({ queryKey: ["collections"] });
                      setCollPickerOpen(false);
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : "Нельзя сохранить");
                    }
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-border px-3 py-2.5 text-left text-xs hover:bg-accent"
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                    {c.name}
                  </span>
                  <span className="text-muted-foreground">{c.item_count}</span>
                </button>
              ))}
              {collectionsQ.data?.length === 0 && (
                <p className="text-xs text-muted-foreground py-2 text-center">У вас пока нет подборок</p>
              )}
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!quickCollName.trim()) return;
                try {
                  const created = await api.createCollection({ name: quickCollName.trim() });
                  await api.addItemToCollection(created.id, item.id);
                  toast.success(`Создана подборка «${created.name}» и запись сохранена`);
                  setQuickCollName("");
                  qc.invalidateQueries({ queryKey: ["collections"] });
                  setCollPickerOpen(false);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Ошибка");
                }
              }}
              className="flex gap-2 border-t border-border/60 pt-3"
            >
              <Input
                value={quickCollName}
                onChange={(e) => setQuickCollName(e.target.value)}
                placeholder="Новая подборка..."
                className="h-8 text-xs"
              />
              <Button type="submit" size="sm" disabled={!quickCollName.trim()}>
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* PIN Unlock Modal for Protected Items */}
      {pinPromptOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              revealWithPin(itemPin.trim());
            }}
            className="surface-card w-full max-w-xs p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Lock className="h-4 w-4 text-amber-500" /> Введите PIN-код
              </h3>
              <Button type="button" variant="ghost" size="icon" onClick={() => setPinPromptOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <Input
              type="password"
              autoFocus
              value={itemPin}
              onChange={(e) => setItemPin(e.target.value)}
              placeholder="PIN / пароль..."
            />
            {pinError && <p className="text-xs text-destructive">{pinError}</p>}
            <Button type="submit" className="w-full" disabled={loadingPreview || !itemPin.trim()}>
              {loadingPreview ? <Loader2 className="h-4 w-4 animate-spin" /> : "Открыть"}
            </Button>
          </form>
        </div>
      )}

      {/* QR Code Modal for Links */}
      {qrOpen && item.type === "link" && item.content && (
        <QrModal
          open={qrOpen}
          onClose={() => setQrOpen(false)}
          title={item.title || "QR-код ссылки"}
          url={item.content}
          subtitle="Отсканируйте на телефоне или другом устройстве"
        />
      )}
    </>
  );
}
