"use client";

import * as React from "react";
import { useDropzone } from "react-dropzone";
import { ClipboardPaste, Clock, FileText, FileUp, Link2, Loader2, Send, Type, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { formatBytes, looksLikeUrl } from "@/lib/utils";

interface QuickDropBoxProps {
  groupId?: string | null;
  publicToken?: string | null;
  onDropped: () => void;
}

interface StagedFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

const EXPIRATION_OPTIONS = [
  { label: "Без автоудаления", value: "" },
  { label: "Удалить через 15 мин", value: "15" },
  { label: "Удалить через 1 час", value: "60" },
  { label: "Удалить через 24 часа", value: "1440" },
  { label: "Удалить через 7 дней", value: "10080" },
];

export function QuickDropBox({ groupId = null, publicToken = null, onDropped }: QuickDropBoxProps) {
  const [text, setText] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [tagsRaw, setTagsRaw] = React.useState("");
  const [guestName, setGuestName] = React.useState("");
  const [expiresIn, setExpiresIn] = React.useState("");
  const [pendingFiles, setPendingFiles] = React.useState<StagedFile[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [uploadProgress, setUploadProgress] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const detectedUrl = looksLikeUrl(text);

  React.useEffect(() => {
    return () => {
      pendingFiles.forEach((pf) => {
        if (pf.previewUrl) URL.revokeObjectURL(pf.previewUrl);
      });
    };
  }, [pendingFiles]);

  const stageFiles = React.useCallback((files: File[]) => {
    if (!files.length) return;
    const added: StagedFile[] = files.map((file) => ({
      id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
      file,
      previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
    }));
    setPendingFiles((prev) => [...prev, ...added]);
    toast.info(`Прикреплено: ${files.length}. Укажите тему/таймер и нажмите «Отправить»`);
  }, []);

  function removeStagedFile(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  }

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: stageFiles,
    noClick: true,
    noKeyboard: true,
    disabled: submitting,
  });

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    const content = text.trim();
    if (!content && pendingFiles.length === 0) return;

    setSubmitting(true);
    try {
      const tags = tagsRaw
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const expMins = expiresIn ? Number(expiresIn) : null;

      if (pendingFiles.length > 0) {
        for (const staged of pendingFiles) {
          const file = staged.file;
          setUploadProgress(`Загрузка ${file.name}...`);
          const mime = file.type || "application/octet-stream";
          const presign = publicToken
            ? await api.guestPresignUpload(publicToken, {
                file_name: file.name,
                file_mime: mime,
                file_size: file.size,
              })
            : await api.presignUpload({
                file_name: file.name,
                file_mime: mime,
                file_size: file.size,
                group_id: groupId,
              });

          if (!presign.upload_url.includes("storage.local.dropvault")) {
            const putRes = await fetch(presign.upload_url, {
              method: "PUT",
              headers: { "Content-Type": mime },
              body: file,
            });
            if (!putRes.ok) {
              throw new Error(`Direct upload failed (${putRes.status})`);
            }
          }

          if (publicToken) {
            await api.guestCreateItem(publicToken, {
              type: "file",
              title: title.trim() || file.name,
              content: content || null,
              file_key: presign.file_key,
              file_name: file.name,
              file_mime: mime,
              file_size: file.size,
              tags,
              guest_author_name: guestName.trim() || "Guest",
              expires_in_minutes: expMins,
            });
          } else {
            await api.createItem({
              type: "file",
              title: title.trim() || file.name,
              content: content || null,
              group_id: groupId,
              file_key: presign.file_key,
              file_name: file.name,
              file_mime: mime,
              file_size: file.size,
              tags,
              expires_in_minutes: expMins,
            });
          }
        }
        pendingFiles.forEach((pf) => {
          if (pf.previewUrl) URL.revokeObjectURL(pf.previewUrl);
        });
        setPendingFiles([]);
        toast.success(
          pendingFiles.length > 1
            ? `Загружено файлов: ${pendingFiles.length}`
            : `Файл «${title.trim() || pendingFiles[0].file.name}» сохранён`
        );
      } else {
        const itemType = looksLikeUrl(content) ? "link" : "text";
        if (publicToken) {
          await api.guestCreateItem(publicToken, {
            type: itemType,
            title: title.trim() || null,
            content,
            tags,
            guest_author_name: guestName.trim() || "Guest",
            expires_in_minutes: expMins,
          });
        } else {
          await api.createItem({
            type: itemType,
            title: title.trim() || null,
            content,
            group_id: groupId,
            tags,
            expires_in_minutes: expMins,
          });
        }
        toast.success(itemType === "link" ? "Ссылка сохранена" : "Заметка сохранена");
      }

      setText("");
      setTitle("");
      setTagsRaw("");
      onDropped();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save drop");
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
    }
  }

  async function handlePasteClipboard() {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setText(clip);
        toast.success("Вставлено из буфера");
      } else {
        toast.info("Буфер обмена пуст");
      }
    } catch {
      toast.error("Нажмите на поле текста и вставьте вручную");
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      {...getRootProps()}
      className={`surface-card p-3.5 sm:p-4 transition-all ${
        isDragActive ? "border-primary/70 ring-2 ring-primary/25 bg-primary/5" : ""
      }`}
    >
      <input {...getInputProps()} />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length) stageFiles(files);
          e.target.value = "";
        }}
      />

      {publicToken && (
        <div className="mb-3 flex items-center gap-2">
          <Input
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="Ваше имя (необязательно)"
            className="max-w-xs h-9 text-sm"
          />
        </div>
      )}

      {/* Staged Files / Photos Preview */}
      {pendingFiles.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {pendingFiles.map((pf) => (
            <div
              key={pf.id}
              className="flex items-center gap-2.5 rounded-xl border border-primary/35 bg-primary/5 px-2.5 py-2 max-w-full"
            >
              {pf.previewUrl ? (
                <img src={pf.previewUrl} alt={pf.file.name} className="h-10 w-10 rounded-lg object-cover shrink-0" />
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <FileText className="h-4 w-4" />
                </div>
              )}
              <div className="min-w-0 max-w-[180px]">
                <p className="truncate text-xs font-medium">{pf.file.name}</p>
                <p className="text-[11px] text-muted-foreground">{formatBytes(pf.file.size)}</p>
              </div>
              <button
                type="button"
                onClick={() => removeStagedFile(pf.id)}
                className="rounded-md p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                title="Убрать файл"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Название / Тема (о чём файл, фото или заметка)..."
          className="h-9 text-sm font-medium"
        />

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              handleSubmit();
            }
          }}
          rows={pendingFiles.length > 0 ? 2 : 3}
          placeholder={
            isDragActive
              ? "Отпустите файлы здесь..."
              : pendingFiles.length > 0
                ? "Добавьте пояснение или комментарий к файлу/фото (необязательно)..."
                : "Напишите текст, код, заметку или вставьте ссылку (https://...)..."
          }
          className="w-full resize-y rounded-xl border border-input bg-white dark:border-border/70 dark:bg-muted/35 p-3 text-base sm:text-sm outline-none transition-all placeholder:text-muted-foreground/80 focus:border-primary focus:ring-2 focus:ring-primary/20"
        />

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            value={tagsRaw}
            onChange={(e) => setTagsRaw(e.target.value)}
            placeholder="Теги: работа, фото, чек, доки"
            className="h-9 text-sm sm:text-xs"
          />
          <div className="flex items-center gap-1.5 rounded-lg border border-input bg-white dark:border-border/70 dark:bg-muted/40 px-2.5 h-9">
            <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <select
              value={expiresIn}
              onChange={(e) => setExpiresIn(e.target.value)}
              className="w-full bg-transparent text-xs outline-none text-foreground"
              aria-label="Автоудаление"
            >
              {EXPIRATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-card text-foreground">
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/80 dark:border-border/40 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={submitting}
          >
            <FileUp className="h-3.5 w-3.5" />
            Файл / Фото
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={handlePasteClipboard} disabled={submitting}>
            <ClipboardPaste className="h-3.5 w-3.5" />
            Вставить
          </Button>
          <span className="hidden sm:inline-flex items-center gap-1 text-xs text-muted-foreground">
            {detectedUrl ? (
              <>
                <Link2 className="h-3 w-3 text-primary" /> Ссылка (OpenGraph)
              </>
            ) : (
              <>
                <Type className="h-3 w-3" /> Перетащите или выберите файлы
              </>
            )}
          </span>
        </div>

        <div className="flex items-center gap-2 ml-auto">
          {uploadProgress && (
            <span className="flex items-center gap-1.5 text-xs text-primary">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {uploadProgress}
            </span>
          )}
          <Button type="submit" size="sm" disabled={submitting || (!text.trim() && pendingFiles.length === 0)}>
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Отправить
          </Button>
        </div>
      </div>
    </form>
  );
}
