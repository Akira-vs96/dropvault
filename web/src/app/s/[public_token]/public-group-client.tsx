"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, KeyRound, Loader2, Lock, QrCode, UploadCloud, Wifi } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { ItemCard } from "@/components/item-card";
import { QuickDropBox } from "@/components/quick-drop-box";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { useRealtimeSync } from "@/lib/use-realtime";

const QrModal = dynamic(() => import("@/components/qr-modal").then((m) => m.QrModal), {
  ssr: false,
});

export function PublicGroupClientPage() {
  const params = useParams<{ public_token: string }>();
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const publicToken =
    segments[0] === "s" && segments[1] && segments[1] !== "_" ? segments[1] : params.public_token;
  const qc = useQueryClient();
  const [groupPin, setGroupPin] = React.useState("");
  const [submittedPin, setSubmittedPin] = React.useState("");
  const [qrOpen, setQrOpen] = React.useState(false);

  const groupQ = useQuery({
    queryKey: ["public-group", publicToken, submittedPin],
    queryFn: () => api.getPublicGroup(publicToken, submittedPin || undefined),
    enabled: !!publicToken && publicToken !== "_",
    retry: false,
  });

  const liveConnected = useRealtimeSync({
    publicToken: groupQ.data ? publicToken : null,
    groupPin: submittedPin || null,
  });

  if (groupQ.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const errMsg = groupQ.error instanceof Error ? groupQ.error.message : "";
  if (groupQ.isError && (errMsg === "PIN_REQUIRED" || errMsg === "INVALID_PIN")) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center p-4 bg-background">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSubmittedPin(groupPin.trim());
          }}
          className="surface-card w-full max-w-sm space-y-4 p-6 text-center"
        >
          <KeyRound className="mx-auto h-8 w-8 text-amber-500" />
          <div>
            <h1 className="text-lg font-semibold">Группа защищена PIN-кодом</h1>
            <p className="text-xs text-muted-foreground mt-1">
              Введите PIN-код, чтобы открыть материалы и отправлять файлы.
            </p>
          </div>
          <Input
            type="password"
            autoFocus
            value={groupPin}
            onChange={(e) => setGroupPin(e.target.value)}
            placeholder="Введите PIN..."
          />
          {errMsg === "INVALID_PIN" && (
            <p className="text-xs text-destructive">Неверный PIN-код, попробуйте ещё раз.</p>
          )}
          <Button type="submit" className="w-full" disabled={!groupPin.trim()}>
            Войти в группу
          </Button>
        </form>
      </div>
    );
  }

  if (groupQ.isError || !groupQ.data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center p-4 text-center bg-background">
        <div className="surface-card max-w-md space-y-4 p-8">
          <Lock className="mx-auto h-8 w-8 text-muted-foreground" />
          <h1 className="text-lg font-semibold">Группа недоступна или приватная</h1>
          <p className="text-xs text-muted-foreground">
            Владелец ограничил доступ или обновил гостевую ссылку. Войдите в аккаунт, если вы участник.
          </p>
          <Link href="/login">
            <Button className="mt-2">Войти в DropVault</Button>
          </Link>
        </div>
      </div>
    );
  }

  const group = groupQ.data;
  const canDrop = group.visibility === "public_drop";
  const pageUrl = typeof window !== "undefined" ? window.location.href : "";

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-card/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <span className="font-semibold tracking-tight">DropVault</span>
            <Badge variant="outline" className="hidden sm:inline-flex">Гостевой доступ</Badge>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <ThemeToggle />
            <Button type="button" variant="outline" size="sm" onClick={() => setQrOpen(true)}>
              <QrCode className="h-4 w-4" />
              <span className="hidden sm:inline">QR</span>
            </Button>
            <Link href="/login">
              <Button variant="ghost" size="sm">Войти</Button>
            </Link>
            <Link href="/register" className="hidden sm:inline-block">
              <Button size="sm">Создать Vault</Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{group.name}</h1>
            {canDrop ? (
              <Badge variant="default">
                <UploadCloud className="h-3 w-3" /> Public Drop (No Login Required)
              </Badge>
            ) : (
              <Badge variant="success">
                <Eye className="h-3 w-3" /> Public View (Read Only)
              </Badge>
            )}
            {liveConnected && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-500">
                <Wifi className="h-3 w-3" /> Live
              </span>
            )}
          </div>
          {group.description && <p className="text-xs text-muted-foreground">{group.description}</p>}
        </div>

        {canDrop && (
          <QuickDropBox
            publicToken={publicToken}
            groupPin={submittedPin || null}
            onDropped={() => qc.invalidateQueries({ queryKey: ["public-group", publicToken] })}
          />
        )}

        {group.items.length === 0 ? (
          <div className="surface-card border-dashed p-12 text-center space-y-2">
            <p className="text-sm font-medium">В этой группе пока нет записей</p>
            {canDrop && (
              <p className="text-xs text-muted-foreground">
                Отправьте файл, ссылку или заметку выше — регистрация не требуется.
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {group.items.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                publicToken={publicToken}
                groupPin={submittedPin || null}
                allowGuestComment={canDrop}
                canEdit={false}
                showFavorite={false}
                onChanged={() => qc.invalidateQueries({ queryKey: ["public-group", publicToken] })}
              />
            ))}
          </div>
        )}
      </main>

      {qrOpen && (
        <QrModal
          open={qrOpen}
          onClose={() => setQrOpen(false)}
          title={`QR-код: ${group.name}`}
          url={pageUrl}
          subtitle="Быстрое открытие группы без регистрации"
        />
      )}
    </div>
  );
}
