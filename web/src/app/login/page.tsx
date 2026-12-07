"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Inbox, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InstallPwaButton } from "@/components/install-pwa-button";
import { api, setStoredTokens } from "@/lib/api";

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
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="surface-card w-full max-w-sm space-y-6 p-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
            <Inbox className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Sign in to DropVault</h1>
          <p className="text-xs text-muted-foreground">Instant sync across Desktop, iPhone, and Android</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium">Email or Username</label>
            <Input
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              placeholder="alex or alex@example.com"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Password</label>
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
            Sign In
          </Button>
        </form>

        <p className="text-center text-xs text-muted-foreground">
          New to DropVault?{" "}
          <Link href="/register" className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </p>
        <InstallPwaButton compact />
      </div>
    </div>
  );
}
