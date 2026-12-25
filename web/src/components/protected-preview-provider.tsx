"use client";

import * as React from "react";
import { Eye, Flame, Infinity as InfinityIcon, ShieldAlert, ShieldCheck, Timer, Volume2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { ItemRevealResponse } from "@/lib/types";

interface OpenPreviewOptions {
  viewerLabel?: string;
  onClosed?: () => void;
}

interface ProtectedPreviewContextValue {
  openPreview: (data: ItemRevealResponse, opts?: OpenPreviewOptions) => void;
  closePreview: () => void;
}

const ProtectedPreviewContext = React.createContext<ProtectedPreviewContextValue | null>(null);

export function useProtectedPreview(): ProtectedPreviewContextValue {
  const ctx = React.useContext(ProtectedPreviewContext);
  if (!ctx) {
    throw new Error("useProtectedPreview must be used within ProtectedPreviewProvider");
  }
  return ctx;
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, "0")}`;
}

export function ProtectedPreviewProvider({ children }: { children: React.ReactNode }) {
  const [preview, setPreview] = React.useState<ItemRevealResponse | null>(null);
  const [viewerLabel, setViewerLabel] = React.useState<string>("DropVault");
  const onClosedRef = React.useRef<(() => void) | undefined>(undefined);

  // Countdown state: null when infinite or waiting for audio to finish
  const [remainingSec, setRemainingSec] = React.useState<number | null>(null);
  const [totalSec, setTotalSec] = React.useState<number | null>(null);
  const [waitingAudioEnd, setWaitingAudioEnd] = React.useState(false);

  // Anti-screenshot / privacy shield state
  const [shieldReason, setShieldReason] = React.useState<string | null>(null);
  const tempShieldTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const isStrictProtected = Boolean(
    preview && (preview.view_once || preview.burned || preview.can_download === false)
  );

  const isAudioOrVideo = Boolean(
    preview?.view_url &&
      (preview.file_mime?.startsWith("audio/") || preview.file_mime?.startsWith("video/"))
  );

  const doClose = React.useCallback(
    (reasonToast?: string) => {
      const wasBurned = preview?.burned;
      setPreview(null);
      setRemainingSec(null);
      setTotalSec(null);
      setWaitingAudioEnd(false);
      setShieldReason(null);
      if (tempShieldTimerRef.current) {
        clearTimeout(tempShieldTimerRef.current);
        tempShieldTimerRef.current = null;
      }
      if (reasonToast) {
        toast.info(reasonToast);
      } else if (wasBurned) {
        toast.info("Запись удалена после просмотра");
      }
      const cb = onClosedRef.current;
      onClosedRef.current = undefined;
      cb?.();
    },
    [preview]
  );

  const openPreview = React.useCallback((data: ItemRevealResponse, opts?: OpenPreviewOptions) => {
    onClosedRef.current = opts?.onClosed;
    setViewerLabel(opts?.viewerLabel || "DropVault");
    setShieldReason(null);

    const hasMedia = Boolean(
      data.view_url && (data.file_mime?.startsWith("audio/") || data.file_mime?.startsWith("video/"))
    );
    const dur = data.view_once ? (data.view_once_duration_sec ?? null) : null;
    const afterAudio = Boolean(data.view_once && data.view_once_after_audio && hasMedia);

    setPreview(data);
    if (afterAudio) {
      setWaitingAudioEnd(true);
      setRemainingSec(null);
      setTotalSec(dur);
    } else if (dur !== null && dur > 0) {
      setWaitingAudioEnd(false);
      setRemainingSec(dur);
      setTotalSec(dur);
    } else {
      setWaitingAudioEnd(false);
      setRemainingSec(null);
      setTotalSec(null);
    }
  }, []);

  // Live countdown timer when remainingSec is active
  React.useEffect(() => {
    if (!preview || remainingSec === null) return;
    if (remainingSec <= 0) {
      doClose("Время просмотра истекло — запись удалена");
      return;
    }
    const deadline = Date.now() + remainingSec * 1000;
    const id = setInterval(() => {
      const left = (deadline - Date.now()) / 1000;
      if (left <= 0) {
        clearInterval(id);
        setRemainingSec(0);
        doClose("Время просмотра истекло — запись удалена");
      } else {
        setRemainingSec(left);
      }
    }, 200);
    return () => clearInterval(id);
    // Only restart when preview id or waitingAudioEnd flips to false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview?.id, waitingAudioEnd, totalSec]);

  // Anti-screenshot, focus loss, visibility change, and keyboard shortcut blocking
  React.useEffect(() => {
    if (!preview || !isStrictProtected) return;

    const triggerTempShield = (reason: string, durationMs = 2500) => {
      setShieldReason(reason);
      if (tempShieldTimerRef.current) clearTimeout(tempShieldTimerRef.current);
      tempShieldTimerRef.current = setTimeout(() => {
        if (document.hasFocus() && !document.hidden) {
          setShieldReason(null);
        }
      }, durationMs);
    };

    const handleBlur = () => {
      setShieldReason("Окно неактивно — контент скрыт от захвата экрана");
    };

    const handleFocus = () => {
      if (!document.hidden) {
        setShieldReason(null);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        setShieldReason("Вкладка скрыта — защита от записи экрана");
      } else if (document.hasFocus()) {
        setShieldReason(null);
      }
    };

    const handleKey = (e: KeyboardEvent) => {
      const key = e.key?.toLowerCase() || "";
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === "PrintScreen" || e.keyCode === 44) {
        e.preventDefault();
        e.stopPropagation();
        triggerTempShield("Обнаружена попытка скриншота");
        try {
          navigator.clipboard?.writeText?.("").catch(() => {});
        } catch {}
        toast.warning("Скриншоты запрещены во время просмотра");
        return;
      }

      // macOS Cmd+Shift+3/4/5 or Windows Win+Shift+S
      if (e.metaKey && e.shiftKey && ["3", "4", "5", "s"].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        triggerTempShield("Обнаружена попытка скриншота");
        toast.warning("Скриншоты запрещены во время просмотра");
        return;
      }

      // Print, Save, View Source, Copy
      if (mod && ["p", "s", "u", "c", "x"].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        toast.warning(
          key === "p"
            ? "Печать запрещена"
            : key === "c" || key === "x"
              ? "Копирование запрещено"
              : "Сохранение запрещено"
        );
        return;
      }

      // DevTools
      if (
        e.key === "F12" ||
        (mod && e.shiftKey && ["i", "j", "c"].includes(key))
      ) {
        e.preventDefault();
        e.stopPropagation();
        triggerTempShield("Инструменты разработчика заблокированы при просмотре");
        toast.warning("Защита контента активна");
      }
    };

    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("keyup", handleKey, true);

    return () => {
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("keyup", handleKey, true);
    };
  }, [preview, isStrictProtected]);

  const handleAudioEnded = () => {
    if (!preview || !waitingAudioEnd) return;
    const dur = preview.view_once_duration_sec ?? null;
    if (dur !== null && dur > 0) {
      setWaitingAudioEnd(false);
      setRemainingSec(dur);
      setTotalSec(dur);
    } else {
      doClose("ГС полностью прослушано — запись удалена");
    }
  };

  const progressPct =
    remainingSec !== null && totalSec && totalSec > 0
      ? Math.max(0, Math.min(100, (remainingSec / totalSec) * 100))
      : null;

  return (
    <ProtectedPreviewContext.Provider value={{ openPreview, closePreview: () => doClose() }}>
      {children}

      {preview && (
        <>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={preview.title || preview.file_name || "Просмотр"}
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md print:hidden"
            onContextMenu={(e) => {
              if (isStrictProtected) e.preventDefault();
            }}
            onCopy={(e) => {
              if (isStrictProtected) {
                e.preventDefault();
                toast.warning("Копирование запрещено");
              }
            }}
            onCut={(e) => {
              if (isStrictProtected) e.preventDefault();
            }}
            onDragStart={(e) => {
              if (isStrictProtected) e.preventDefault();
            }}
          >
            <div
              className={`surface-card relative w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4 ${
                isStrictProtected ? "select-none [-webkit-touch-callout:none]" : ""
              }`}
            >
              {/* Top countdown progress bar */}
              {progressPct !== null && (
                <div className="absolute inset-x-0 top-0 h-1 bg-muted overflow-hidden rounded-t-xl">
                  <div
                    className="h-full bg-amber-500 transition-[width] duration-200 ease-linear"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  {preview.burned && (
                    <Badge variant="warning">
                      <Flame className="h-3 w-3" /> Одноразовый просмотр
                    </Badge>
                  )}

                  {preview.view_once && waitingAudioEnd && isAudioOrVideo && (
                    <Badge variant="outline" className="border-amber-500/50 text-amber-500">
                      <Volume2 className="h-3 w-3" />
                      {totalSec ? `После ГС: ${totalSec}с` : "Удалится после ГС"}
                    </Badge>
                  )}

                  {preview.view_once && !waitingAudioEnd && remainingSec !== null && (
                    <Badge variant="warning" className="tabular-nums">
                      <Timer className="h-3 w-3" /> {formatCountdown(remainingSec)}
                    </Badge>
                  )}

                  {preview.view_once && !waitingAudioEnd && remainingSec === null && (
                    <Badge variant="outline" className="border-emerald-500/40 text-emerald-500">
                      <InfinityIcon className="h-3 w-3" /> Без таймера (пока открыто)
                    </Badge>
                  )}

                  {!preview.burned &&
                    preview.remaining_views !== null &&
                    preview.remaining_views !== undefined && (
                      <Badge variant="outline">
                        <Eye className="h-3 w-3" /> Осталось открытий: {preview.remaining_views}
                      </Badge>
                    )}

                  {isStrictProtected && (
                    <Badge variant="outline" className="border-primary/40 text-primary">
                      <ShieldCheck className="h-3 w-3" /> Защита от скриншотов
                    </Badge>
                  )}

                  <h3 className="truncate text-sm font-semibold">
                    {preview.title || preview.file_name || "Просмотр"}
                  </h3>
                </div>

                <Button type="button" variant="ghost" size="icon" onClick={() => doClose()} aria-label="Закрыть">
                  <X className="h-4 w-4" />
                </Button>
              </div>

              {/* Protected content container */}
              <div className="relative overflow-hidden rounded-xl">
                {/* Privacy blackout shield when focus lost / PrintScreen pressed */}
                {shieldReason && (
                  <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-zinc-950/95 p-6 text-center backdrop-blur-xl">
                    <ShieldAlert className="h-10 w-10 text-amber-500" />
                    <p className="text-sm font-semibold text-white">{shieldReason}</p>
                    <p className="text-xs text-zinc-400">
                      Вернитесь в окно браузера, чтобы продолжить просмотр
                    </p>
                  </div>
                )}

                {/* Subtle anti-leak watermark */}
                {isStrictProtected && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-20 flex flex-wrap items-center justify-around gap-8 overflow-hidden opacity-[0.06] select-none"
                  >
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <span
                        key={idx}
                        className="-rotate-24 whitespace-nowrap text-xs font-bold tracking-widest text-foreground"
                      >
                        {viewerLabel} · ОДНОРАЗОВЫЙ ПРОСМОТР
                      </span>
                    ))}
                  </div>
                )}

                <div className={shieldReason ? "blur-2xl opacity-0 pointer-events-none" : ""}>
                  {preview.view_url && preview.file_mime?.startsWith("image/") && (
                    <div className="relative select-none">
                      <img
                        src={preview.view_url}
                        alt={preview.title || "Preview"}
                        className="max-h-[65vh] w-full rounded-xl object-contain bg-black/40 pointer-events-none select-none"
                        draggable={false}
                      />
                      {isStrictProtected && (
                        <div className="absolute inset-0 z-10" aria-hidden="true" />
                      )}
                    </div>
                  )}

                  {preview.view_url && preview.file_mime?.startsWith("audio/") && (
                    <div className="rounded-xl bg-muted/50 p-4 space-y-2">
                      <audio
                        src={preview.view_url}
                        controls
                        autoPlay
                        onEnded={handleAudioEnded}
                        controlsList={isStrictProtected ? "nodownload noplaybackrate" : undefined}
                        className="w-full"
                      />
                      {waitingAudioEnd && (
                        <p className="text-[11px] text-muted-foreground text-center">
                          После окончания голосового сообщения запись автоматически удалится
                          {totalSec ? ` через ${totalSec} сек` : ""}.
                        </p>
                      )}
                    </div>
                  )}

                  {preview.view_url && preview.file_mime?.startsWith("video/") && (
                    <video
                      src={preview.view_url}
                      controls
                      autoPlay
                      onEnded={handleAudioEnded}
                      disablePictureInPicture={isStrictProtected}
                      disableRemotePlayback={isStrictProtected}
                      controlsList={isStrictProtected ? "nodownload noplaybackrate" : undefined}
                      className="max-h-[65vh] w-full rounded-xl bg-black"
                    />
                  )}

                  {preview.view_url && preview.file_mime === "application/pdf" && (
                    <iframe
                      src={
                        isStrictProtected
                          ? `${preview.view_url}#toolbar=0&navpanes=0&scrollbar=0`
                          : preview.view_url
                      }
                      className="h-[65vh] w-full rounded-xl border border-border"
                      title="PDF Preview"
                    />
                  )}

                  {preview.content && (
                    <pre
                      className={`max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-muted/60 p-3.5 font-mono text-xs ${
                        isStrictProtected ? "select-none" : "select-text"
                      }`}
                    >
                      {preview.content}
                    </pre>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {isStrictProtected
                    ? "Скриншоты, копирование и скачивание отключены"
                    : "Безопасный просмотр"}
                </span>
                <Button type="button" onClick={() => doClose()}>
                  Закрыть
                </Button>
              </div>
            </div>
          </div>

          {/* Print blocker */}
          <div className="hidden print:flex fixed inset-0 z-[200] items-center justify-center bg-white text-black p-8 text-center">
            <p className="text-lg font-semibold">
              Печать и экспорт в PDF запрещены для защищённого просмотра.
            </p>
          </div>
        </>
      )}
    </ProtectedPreviewContext.Provider>
  );
}
