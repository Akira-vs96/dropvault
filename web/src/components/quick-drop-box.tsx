"use client";

import * as React from "react";
import { useDropzone } from "react-dropzone";
import {
  ChevronDown,
  ClipboardPaste,
  Clock,
  Eye,
  FileAudio,
  FileText,
  FileUp,
  Flame,
  Image as ImageIcon,
  KeyRound,
  Link2,
  Loader2,
  Mic,
  Minimize2,
  Send,
  ShieldCheck,
  Square,
  Timer,
  Volume2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { compressImageFile } from "@/lib/compress-image";
import { formatBytes, looksLikeUrl } from "@/lib/utils";

interface QuickDropBoxProps {
  groupId?: string | null;
  publicToken?: string | null;
  groupPin?: string | null;
  onDropped: () => void;
}

interface StagedFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

const EXPIRATION_PILLS = [
  { label: "∞", title: "Без автоудаления", value: "" },
  { label: "15м", title: "Удалить через 15 мин", value: "15" },
  { label: "1ч", title: "Удалить через 1 час", value: "60" },
  { label: "24ч", title: "Удалить через 24 часа", value: "1440" },
  { label: "7д", title: "Удалить через 7 дней", value: "10080" },
];

const VIEW_ONCE_TIMER_PILLS: Array<{ label: string; title: string; value: number | null }> = [
  { label: "∞", title: "Бесконечно (пока не закроешь)", value: null },
  { label: "5с", title: "Удалить через 5 секунд", value: 5 },
  { label: "15с", title: "Удалить через 15 секунд", value: 15 },
  { label: "30с", title: "Удалить через 30 секунд", value: 30 },
  { label: "1м", title: "Удалить через 1 минуту", value: 60 },
  { label: "3м", title: "Удалить через 3 минуты (макс.)", value: 180 },
];

export function QuickDropBox({ groupId = null, publicToken = null, groupPin = null, onDropped }: QuickDropBoxProps) {
  const [text, setText] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [tagsRaw, setTagsRaw] = React.useState("");
  const [guestName, setGuestName] = React.useState("");
  const [expiresIn, setExpiresIn] = React.useState("");
  const [viewOnce, setViewOnce] = React.useState(false);
  const [viewOnceDurationSec, setViewOnceDurationSec] = React.useState<number | null>(null);
  const [viewOnceAfterAudio, setViewOnceAfterAudio] = React.useState(false);
  const [maxViews, setMaxViews] = React.useState<number | null>(null);
  const [pin, setPin] = React.useState("");
  const [compressImages, setCompressImages] = React.useState(true);
  const [optionsOpen, setOptionsOpen] = React.useState(false);
  const [pendingFiles, setPendingFiles] = React.useState<StagedFile[]>([]);
  const [submitting, setSubmitting] = React.useState(false);
  const [uploadProgress, setUploadProgress] = React.useState<string | null>(null);

  // Voice recording (ГС)
  const [recording, setRecording] = React.useState(false);
  const [recordSecs, setRecordSecs] = React.useState(0);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const recordChunksRef = React.useRef<BlobPart[]>([]);
  const recordTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const recordStreamRef = React.useRef<MediaStream | null>(null);
  const pendingFilesRef = React.useRef<StagedFile[]>([]);

  const docInputRef = React.useRef<HTMLInputElement>(null);
  const mediaInputRef = React.useRef<HTMLInputElement>(null);

  const detectedUrl = looksLikeUrl(text);

  React.useEffect(() => {
    pendingFilesRef.current = pendingFiles;
  }, [pendingFiles]);

  React.useEffect(() => {
    return () => {
      pendingFilesRef.current.forEach((pf) => {
        if (pf.previewUrl) URL.revokeObjectURL(pf.previewUrl);
      });
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      }
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stageFiles = React.useCallback((files: File[]) => {
    if (!files.length) return;
    const added: StagedFile[] = files.map((file) => ({
      id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
      file,
      previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
    }));
    setPendingFiles((prev) => [...prev, ...added]);
    toast.info(`Прикреплено: ${files.length}. Нажмите «Отправить»`);
  }, []);

  function removeStagedFile(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  }

  async function toggleVoiceRecord() {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error("Запись голоса не поддерживается этим браузером");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/mp4")
          ? "audio/mp4"
          : "audio/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      recordChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;
        const ext = mimeType.includes("mp4") ? "m4a" : "webm";
        const cleanMime = mimeType.split(";")[0];
        const blob = new Blob(recordChunksRef.current, { type: cleanMime });
        const stamp = new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }).replace(":", "-");
        const voiceFile = new File([blob], `voice_${stamp}.${ext}`, { type: cleanMime });
        stageFiles([voiceFile]);
        setRecordSecs(0);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSecs(0);
      recordTimerRef.current = setInterval(() => {
        setRecordSecs((s) => s + 1);
      }, 1000);
    } catch {
      toast.error("Разрешите доступ к микрофону для записи ГС");
    }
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
          let file = staged.file;
          if (compressImages && file.type.startsWith("image/")) {
            const compressed = await compressImageFile(file);
            if (compressed.size < file.size) {
              file = compressed;
            }
          }
          setUploadProgress(`Загрузка ${file.name}...`);
          const mime = file.type || "application/octet-stream";
          const presign = publicToken
            ? await api.guestPresignUpload(
                publicToken,
                {
                  file_name: file.name,
                  file_mime: mime,
                  file_size: file.size,
                },
                groupPin || undefined
              )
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
            await api.guestCreateItem(
              publicToken,
              {
                type: "file",
                title: title.trim() || file.name,
                content: content || null,
                file_key: presign.file_key,
                file_name: file.name,
                file_mime: mime,
                file_size: file.size,
                tags,
                guest_author_name: guestName.trim() || "Guest",
                view_once: viewOnce,
                view_once_duration_sec: viewOnce ? viewOnceDurationSec : undefined,
                view_once_after_audio: viewOnce ? viewOnceAfterAudio : false,
                pin: pin.trim() || undefined,
                max_views: viewOnce ? undefined : maxViews ?? undefined,
                expires_in_minutes: expMins,
              },
              groupPin || undefined
            );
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
              view_once: viewOnce,
              view_once_duration_sec: viewOnce ? viewOnceDurationSec : undefined,
              view_once_after_audio: viewOnce ? viewOnceAfterAudio : false,
              pin: pin.trim() || undefined,
              max_views: viewOnce ? undefined : maxViews ?? undefined,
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
            : `Сохранено: ${title.trim() || pendingFiles[0].file.name}`
        );
      } else {
        const itemType = looksLikeUrl(content) ? "link" : "text";
        if (publicToken) {
          await api.guestCreateItem(
            publicToken,
            {
              type: itemType,
              title: title.trim() || null,
              content,
              tags,
              guest_author_name: guestName.trim() || "Guest",
              view_once: viewOnce,
              view_once_duration_sec: viewOnce ? viewOnceDurationSec : undefined,
              view_once_after_audio: viewOnce ? viewOnceAfterAudio : false,
              pin: pin.trim() || undefined,
              max_views: viewOnce ? undefined : maxViews ?? undefined,
              expires_in_minutes: expMins,
            },
            groupPin || undefined
          );
        } else {
          await api.createItem({
            type: itemType,
            title: title.trim() || null,
            content,
            group_id: groupId,
            tags,
            view_once: viewOnce,
            view_once_duration_sec: viewOnce ? viewOnceDurationSec : undefined,
            view_once_after_audio: viewOnce ? viewOnceAfterAudio : false,
            pin: pin.trim() || undefined,
            max_views: viewOnce ? undefined : maxViews ?? undefined,
            expires_in_minutes: expMins,
          });
        }
        toast.success(viewOnce ? "Одноразовый дроп сохранён" : itemType === "link" ? "Ссылка сохранена" : "Заметка сохранена");
      }

      setText("");
      setTitle("");
      setTagsRaw("");
      setViewOnce(false);
      setViewOnceDurationSec(null);
      setViewOnceAfterAudio(false);
      setMaxViews(null);
      setPin("");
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

  const formatTimer = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  return (
    <form
      onSubmit={handleSubmit}
      {...getRootProps()}
      className={`surface-card p-3.5 sm:p-4 transition-all ${
        isDragActive ? "border-primary/70 ring-2 ring-primary/25 bg-primary/5" : ""
      }`}
    >
      <input {...getInputProps()} />
      {/* Explicit document/archive/audio accept forces Android to show Files/Documents picker instead of Camera-only */}
      <input
        ref={docInputRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,.json,.md,.mp3,.wav,.m4a,.ogg,.aac,application/*,text/*,audio/*"
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length) stageFiles(files);
          e.target.value = "";
        }}
      />
      <input
        ref={mediaInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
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

      {/* Staged Files / Photos / Voice Notes Preview */}
      {pendingFiles.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {pendingFiles.map((pf) => (
            <div
              key={pf.id}
              className="flex items-center gap-2.5 rounded-xl border border-primary/35 bg-primary/5 px-2.5 py-2 max-w-full"
            >
              {pf.previewUrl ? (
                <img src={pf.previewUrl} alt={pf.file.name} className="h-10 w-10 rounded-lg object-cover shrink-0" />
              ) : pf.file.type.startsWith("audio/") ? (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-400">
                  <FileAudio className="h-4 w-4" />
                </div>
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
                title="Убрать"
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
          placeholder="Название / Тема (о чём файл, ГС или заметка)..."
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
                ? "Добавьте описание или комментарий (необязательно)..."
                : "Напишите текст, код, заметку или вставьте ссылку (https://...)..."
          }
          className="w-full resize-y rounded-lg border border-input bg-background dark:bg-muted/50 p-3 text-base sm:text-sm outline-none transition-colors placeholder:text-muted-foreground/75 focus:border-primary focus:bg-card focus:ring-2 focus:ring-primary/20"
        />

        <Input
          value={tagsRaw}
          onChange={(e) => setTagsRaw(e.target.value)}
          placeholder="Теги через запятую: учёба, билеты, гс, важно..."
          className="h-9 text-sm sm:text-xs"
        />

        {/* Custom Segmented Controls: Auto-Delete + View-Once */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/50 p-1">
            <Clock className="ml-1.5 mr-1 h-3.5 w-3.5 text-muted-foreground shrink-0" />
            {EXPIRATION_PILLS.map((pill) => {
              const active = expiresIn === pill.value;
              return (
                <button
                  key={pill.label}
                  type="button"
                  title={pill.title}
                  onClick={() => setExpiresIn(pill.value)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const next = !viewOnce;
                setViewOnce(next);
                if (next) {
                  setMaxViews(null);
                } else {
                  setViewOnceDurationSec(null);
                  setViewOnceAfterAudio(false);
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                viewOnce
                  ? "border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-400"
                  : "border-border bg-muted/50 text-muted-foreground hover:text-foreground"
              }`}
              title="После первого просмотра запись удаляется (без скачивания и скриншотов)"
            >
              <Flame className="h-3.5 w-3.5" />
              1 просмотр
            </button>

            <button
              type="button"
              onClick={() => setOptionsOpen(!optionsOpen)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                optionsOpen || pin.trim() || maxViews
                  ? "border-primary/60 bg-primary/10 text-primary"
                  : "border-border bg-muted/50 text-muted-foreground hover:text-foreground"
              }`}
              title="PIN-код, лимит просмотров, сжатие фото"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Защита</span>
              <ChevronDown className={`h-3 w-3 transition-transform ${optionsOpen ? "rotate-180" : ""}`} />
            </button>
          </div>
        </div>

        {viewOnce && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
              <Timer className="h-3.5 w-3.5" /> Время просмотра:
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {VIEW_ONCE_TIMER_PILLS.map((pill) => {
                const active = viewOnceDurationSec === pill.value;
                return (
                  <button
                    key={pill.label}
                    type="button"
                    title={pill.title}
                    onClick={() => setViewOnceDurationSec(pill.value)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-amber-500 text-white shadow-sm"
                        : "bg-background/80 border border-amber-500/30 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
              <button
                type="button"
                title="Удалится после того, как голосовое сообщение (или видео) полностью проиграется"
                onClick={() => setViewOnceAfterAudio(!viewOnceAfterAudio)}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                  viewOnceAfterAudio
                    ? "bg-amber-500 text-white shadow-sm"
                    : "bg-background/80 border border-amber-500/30 text-muted-foreground hover:text-foreground"
                }`}
              >
                <Volume2 className="h-3 w-3" /> После ГС
              </button>
            </div>
          </div>
        )}

        {optionsOpen && (
          <div className="rounded-xl border border-border/80 bg-muted/30 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5" /> Лимит просмотров:
              </span>
              <div className="flex items-center gap-1">
                {[null, 3, 5, 10].map((v) => (
                  <button
                    key={String(v)}
                    type="button"
                    disabled={viewOnce}
                    onClick={() => setMaxViews(v)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
                      !viewOnce && maxViews === v
                        ? "bg-primary text-primary-foreground"
                        : "bg-background border border-border/60 text-muted-foreground hover:text-foreground disabled:opacity-40"
                    }`}
                  >
                    {v === null ? "∞" : `${v}×`}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="relative flex-1">
                <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  type="password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="PIN-код или пароль (необязательно)"
                  className="h-8 pl-8 text-xs"
                  maxLength={32}
                />
              </div>

              <label className="flex items-center gap-1.5 rounded-lg border border-border/60 bg-background px-2.5 py-1.5 text-[11px] cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={compressImages}
                  onChange={(e) => setCompressImages(e.target.checked)}
                  className="accent-primary"
                />
                <Minimize2 className="h-3 w-3 text-primary" />
                <span>Сжать фото</span>
              </label>
            </div>
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-2 border-t border-border/80 dark:border-border/40 pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => docInputRef.current?.click()}
            disabled={submitting || recording}
            className="w-full sm:w-auto justify-center"
          >
            <FileUp className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Файл</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => mediaInputRef.current?.click()}
            disabled={submitting || recording}
            className="w-full sm:w-auto justify-center"
          >
            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Фото</span>
          </Button>
          <Button
            type="button"
            variant={recording ? "destructive" : "secondary"}
            size="sm"
            onClick={toggleVoiceRecord}
            disabled={submitting}
            className="w-full sm:w-auto justify-center"
          >
            {recording ? (
              <>
                <Square className="h-3 w-3 fill-current shrink-0" />
                <span>{formatTimer(recordSecs)}</span>
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5 shrink-0" />
                <span>ГС</span>
              </>
            )}
          </Button>
        </div>

        <div className="flex items-center justify-between gap-2 sm:justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={handlePasteClipboard} disabled={submitting}>
            <ClipboardPaste className="h-3.5 w-3.5" />
            Вставить
          </Button>
          <div className="flex items-center gap-2">
            {uploadProgress && (
              <span className="flex items-center gap-1.5 text-xs text-primary">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {uploadProgress}
              </span>
            )}
            {detectedUrl && !uploadProgress && (
              <span className="hidden sm:inline-flex items-center gap-1 text-xs text-primary">
                <Link2 className="h-3 w-3" /> Ссылка
              </span>
            )}
            <Button type="submit" size="sm" disabled={submitting || recording || (!text.trim() && pendingFiles.length === 0)}>
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Отправить
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
