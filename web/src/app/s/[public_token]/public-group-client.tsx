"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Inbox, Loader2, Lock, UploadCloud } from "lucide-react";
import { ItemCard } from "@/components/item-card";
import { QuickDropBox } from "@/components/quick-drop-box";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

export function PublicGroupClientPage() {
  const params = useParams<{ public_token: string }>();
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const publicToken =
    segments[0] === "s" && segments[1] && segments[1] !== "_" ? segments[1] : params.public_token;
  const qc = useQueryClient();

  const groupQ = useQuery({
    queryKey: ["public-group", publicToken],
    queryFn: () => api.getPublicGroup(publicToken),
    enabled: !!publicToken && publicToken !== "_",
    retry: false,
  });

  if (groupQ.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (groupQ.isError || !groupQ.data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center p-4 text-center">
        <div className="max-w-md space-y-4 rounded-2xl border border-border bg-card p-8">
          <Lock className="mx-auto h-8 w-8 text-muted-foreground" />
          <h1 className="text-lg font-semibold">This group is private or unavailable</h1>
          <p className="text-xs text-muted-foreground">
            The owner set this group to Private or regenerated the guest link. Sign in if you are a member.
          </p>
          <Link href="/login">
            <Button className="mt-2">Sign in to DropVault</Button>
          </Link>
        </div>
      </div>
    );
  }

  const group = groupQ.data;
  const canDrop = group.visibility === "public_drop";

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Inbox className="h-4 w-4" />
            </div>
            <span className="font-semibold tracking-tight">DropVault</span>
            <Badge variant="outline" className="hidden sm:inline-flex">Guest Access</Badge>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/login">
              <Button variant="ghost" size="sm">Sign in</Button>
            </Link>
            <Link href="/register">
              <Button size="sm">Create Free Vault</Button>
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
          </div>
          {group.description && <p className="text-xs text-muted-foreground">{group.description}</p>}
        </div>

        {canDrop && (
          <QuickDropBox
            publicToken={publicToken}
            onDropped={() => qc.invalidateQueries({ queryKey: ["public-group", publicToken] })}
          />
        )}

        {group.items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-12 text-center">
            <p className="text-sm font-medium">No drops in this group yet</p>
            {canDrop && (
              <p className="mt-1 text-xs text-muted-foreground">
                Drop a file, link, or note above — no account required!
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
                canEdit={false}
                showFavorite={false}
                onChanged={() => qc.invalidateQueries({ queryKey: ["public-group", publicToken] })}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
