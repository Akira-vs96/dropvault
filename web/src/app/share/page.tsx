"use client";

import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Check, FileIcon, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, getStoredTokens } from "@/lib/api";
import { compressImageFile } from "@/lib/compress-image";

const SHARE_CACHE = "dropvault-share-v1";

function ShareTargetInner() {
  const router = useRouter();
  const params = useSearchParams();
  const initialTitle = params.get("title") || "";
  const initialText = [params.get("text"), params.get("url")].filter(Boolean).join("\n");

  const [title, setTitle] = React.useState(initialTitle);
  const [content, setContent] = React.useState(initialText);
  const [sharedFiles, setSharedFiles] = React.useState<File[]>([]);
  const [targetGroupId, setTargetGroupId] = React.useState<string>("");
  const [compressImages, setCompressImages] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    const { access } = getStoredTokens();
    if (!access) {
      router.replace("/login");
    }
  }, [router]);

  React.useEffect(() => {
    async function loadCachedFiles() {
      if (typeof caches === "undefined") return;
      try {
        const cache = await caches.open(SHARE_CACHE);
        const metaRes = await cache.match("/__shared_meta__");
        if (!metaRes) return;
        const manifest: Array<{ key: string; name: string; type: string }> = await metaRes.json();
        const loaded: File[] = [];
        for (const entry of manifest) {
          const fileRes = await cache.match(entry.key);
          if (!fileRes) continue;
          const blob = await fileRes.blob();
          loaded.push(new File([blob], entry.name, { type: entry.type || blob.type || "application/octet-stream" }));
        }
        if (loaded.length > 0) setSharedFiles(loaded);
        await caches.delete(SHARE_CACHE);
      } catch {
        // Ignore cache read issues
      }
    }
    loadCachedFiles();
  }, []);

  const groupsQ = useQuery({ queryKey: ["groups"], queryFn: api.listGroups });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!content.trim() && sharedFiles.length === 0) {
      toast.error("Нет текста или файлов для отправки");
      return;
    }
    setSubmitting(true);
    try {
      const groupId = targetGroupId || undefined;
      for (let i = 0; i < sharedFiles.length; i++) {
        let file = sharedFiles[i];
        if (compressImages && file.type.startsWith("image/")) {
          file = await compressImageFile(file);
        }
        const presign = await api.presignUpload({
          file_name: file.name,
          file_mime: file.type || "application/octet-stream",
          file_size: file.size,
          group_id: groupId,
        });
        const putRes = await fetch(presign.upload_url, {
          method: "PUT",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file,
        });
        if (!putRes.ok) throw new Error(`Ошибка загрузки ${file.name}`);
        await api.createItem({
          type: "file",
          title: (i === 0 ? title.trim() : "") || file.name,
          group_id: groupId,
          file_key: presign.file_key,
          file_name: file.name,
          file_mime: file.type || "application/octet-stream",
          file_size: file.size,
        });
      }

      if (content.trim()) {
        const isUrl = /^https?:\/\/\S+$/i.test(content.trim());
        await api.createItem({
          type: isUrl ? "link" : "text",
          title: title.trim() || undefined,
          content: content.trim(),
          group_id: groupId,
        });
      }

      toast.success("Сохранено в DropVault!");
      router.replace(groupId ? `/groups/${groupId}` : "/");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка отправки");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-background">
      <form
        onSubmit={handleSubmit}
        className="surface-card w-full max-w-md p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <h1 className="text-base font-semibold">Отправить в DropVault</h1>
          </div>
          <ThemeToggle />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Куда сохранить</label>
          <select
            value={targetGroupId}
            onChange={(e) => setTargetGroupId(e.target.value)}
            className="w-full rounded-lg border border-input bg-background dark:bg-muted/50 px-3 py-2 text-sm outline-none focus:border-primary"
          >
            <option value="">Личный Vault</option>
            {(groupsQ.data ?? [])
              .filter((g) => g.my_role !== "viewer")
              .map((g) => (
                <option key={g.id} value={g.id}>
                  Группа: {g.name}
                </option>
              ))}
          </select>
        </div>

        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Заголовок (необязательно)"
        />

        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={4}
          placeholder="Текст или ссылка..."
          className="w-full rounded-lg border border-input bg-background dark:bg-muted/50 px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
        />

        {sharedFiles.length > 0 && (
          <div className="space-y-2 rounded-xl border border-border/80 bg-secondary/30 p-3">
            <p className="text-xs font-medium text-muted-foreground">
              Файлы ({sharedFiles.length}):
            </p>
            {sharedFiles.map((f, idx) => (
              <div key={idx} className="flex items-center gap-2 text-xs truncate">
                <FileIcon className="h-3.5 w-3.5 text-primary shrink-0" />
                <span className="truncate">{f.name}</span>
              </div>
            ))}
            {sharedFiles.some((f) => f.type.startsWith("image/")) && (
              <label className="flex items-center gap-2 pt-1 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={compressImages}
                  onChange={(e) => setCompressImages(e.target.checked)}
                />
                <span>Сжать фото перед загрузкой</span>
              </label>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={() => router.replace("/")}>
            Отмена
          </Button>
          <Button type="submit" disabled={submitting} className="gap-1.5">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {submitting ? "Отправка..." : "Отправить"}
          </Button>
        </div>
      </form>
    </div>
  );
}

export default function SharePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <Check className="h-6 w-6 animate-pulse text-primary" />
        </div>
      }
    >
      <ShareTargetInner />
    </Suspense>
  );
}
