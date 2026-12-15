"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Flame, Loader2, QrCode, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { BrandMark } from "@/components/brand-mark";
import { InstallPwaButton } from "@/components/install-pwa-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, setStoredTokens } from "@/lib/api";

const FEATURES = [
  {
    icon: RefreshCw,
    title: "Мгновенная синхронизация",
    desc: "Заметки, ссылки, голосовые и файлы сразу появляются на всех ваших устройствах.",
  },
  {
    icon: Flame,
    title: "Одноразовый просмотр и PIN",
    desc: "Сгорающие по таймеру записи, защита PIN-кодом и блокировка скриншотов.",
  },
  {
    icon: QrCode,
    title: "Гостевые комнаты по ссылке и QR",
    desc: "Делитесь материалами или принимайте файлы от гостей без регистрации.",
  },
];

export default function LoginPage() {
  const router = useRouter();
  const [login, setLogin] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [loading, setLoading] = React.useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await api.login({ login: login.trim(), password });
      setStoredTokens(res.access_token, res.refresh_token);
      const pendingJoin = sessionStorage.getItem("dropvault_pending_join");
      if (pendingJoin) {
        sessionStorage.removeItem("dropvault_pending_join");
        router.push(`/join/${pendingJoin}`);
      } else {
        router.push("/");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid login");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background lg:grid lg:grid-cols-12">
      {/* Left architectural showcase */}
      <aside className="hidden lg:flex lg:col-span-7 flex-col justify-between border-r border-border bg-card vault-grid-bg p-12">
        <div className="flex items-center gap-3">
          <BrandMark className="h-9 w-9" />
          <span className="text-lg font-semibold tracking-tight">DropVault</span>
        </div>

        <div className="max-w-lg space-y-8">
          <div className="space-y-3">
            <h1 className="text-3xl font-semibold tracking-tight leading-tight">
              Личное пространство для быстрой передачи заметок, ссылок и файлов
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Единый буфер между компьютером и телефоном — с подборками, общими группами и защищённым просмотром.
            </p>
          </div>

          <div className="space-y-4">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="flex items-start gap-3.5 rounded-xl border border-border bg-background/80 backdrop-blur-sm p-4"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium">{f.title}</p>
                    <p className="text-xs text-muted-foreground leading-relaxed">{f.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <p className="text-xs text-muted-foreground">Desktop · iOS · Android · Web</p>
      </aside>

      {/* Right auth form */}
      <main className="relative flex min-h-screen flex-col justify-between p-4 sm:p-8 lg:col-span-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5 lg:hidden">
            <BrandMark />
            <span className="text-base font-semibold tracking-tight">DropVault</span>
          </div>
          <div className="ml-auto">
            <ThemeToggle showLabel />
          </div>
        </div>

        <div className="mx-auto w-full max-w-sm py-8">
          <div className="surface-card space-y-6 p-6 sm:p-7">
            <div className="space-y-1.5">
              <h2 className="text-xl font-semibold tracking-tight">Вход в DropVault</h2>
              <p className="text-xs text-muted-foreground">
                Введите логин или email для доступа к вашему Vault
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className="mb-1.5 block text-xs font-medium">Email или логин</label>
                <Input
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  placeholder="alex или alex@example.com"
                  required
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium">Пароль</label>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                Войти
              </Button>
            </form>

            <p className="text-center text-xs text-muted-foreground">
              Нет аккаунта?{" "}
              <Link href="/register" className="font-medium text-primary hover:underline">
                Создать Vault
              </Link>
            </p>
            <InstallPwaButton compact />
          </div>
        </div>

        <div className="h-4" />
      </main>
    </div>
  );
}
