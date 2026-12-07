"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { Loader2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api, getStoredTokens } from "@/lib/api";

export function JoinClientPage() {
  const params = useParams<{ invite_token: string }>();
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const inviteToken =
    segments[0] === "join" && segments[1] && segments[1] !== "_" ? segments[1] : params.invite_token;
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!inviteToken || inviteToken === "_") return;
    const { access } = getStoredTokens();
    if (!access) {
      sessionStorage.setItem("dropvault_pending_join", inviteToken);
      router.replace("/login");
      return;
    }

    api
      .joinByInviteToken(inviteToken)
      .then((grp) => {
        toast.success(`Joined "${grp.name}"!`);
        router.replace(`/groups/${grp.id}`);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Invalid or expired invite link");
      });
  }, [inviteToken, router]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="max-w-sm space-y-4 rounded-2xl border border-border bg-card p-6 text-center">
          <Users className="mx-auto h-8 w-8 text-destructive" />
          <h1 className="text-lg font-semibold">Cannot Join Group</h1>
          <p className="text-xs text-muted-foreground">{error}</p>
          <Link href="/">
            <Button>Back to Vault</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3">
      <Loader2 className="h-6 w-6 animate-spin text-primary" />
      <p className="text-sm text-muted-foreground">Joining shared group...</p>
    </div>
  );
}
