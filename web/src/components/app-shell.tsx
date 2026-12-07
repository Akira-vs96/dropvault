"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  Eye,
  FolderLock,
  Globe,
  HardDrive,
  Inbox,
  LogOut,
  Menu,
  Moon,
  Plus,
  Star,
  Sun,
  UploadCloud,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InstallPwaButton } from "@/components/install-pwa-button";
import { api, clearStoredTokens } from "@/lib/api";
import type { Group, GroupVisibility, User } from "@/lib/types";
import { formatBytes } from "@/lib/utils";

interface AppShellProps {
  user: User;
  groups: Group[];
  onRefreshGroups: () => void;
  children: React.ReactNode;
}

export function VisibilityIcon({ visibility }: { visibility: GroupVisibility }) {
  if (visibility === "private") return <FolderLock className="h-3.5 w-3.5 text-muted-foreground" />;
  if (visibility === "public_view") return <Eye className="h-3.5 w-3.5 text-emerald-500" />;
  return <UploadCloud className="h-3.5 w-3.5 text-primary" />;
}

export function AppShell({ user, groups, onRefreshGroups, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newName, setNewName] = React.useState("");
  const [newDesc, setNewDesc] = React.useState("");
  const [newVis, setNewVis] = React.useState<GroupVisibility>("private");
  const [creating, setCreating] = React.useState(false);

  const usedPct = Math.min(100, Math.round((user.storage_used_bytes / Math.max(1, user.storage_quota_bytes)) * 100));

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const created = await api.createGroup({
        name: newName.trim(),
        description: newDesc.trim() || undefined,
        visibility: newVis,
        default_invite_role: "editor",
      });
      toast.success(`Group "${created.name}" created`);
      setNewName("");
      setNewDesc("");
      setCreateOpen(false);
      onRefreshGroups();
      router.push(`/groups/${created.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create group");
    } finally {
      setCreating(false);
    }
  }

  function handleLogout() {
    clearStoredTokens();
    router.push("/login");
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <Inbox className="h-4 w-4" />
            </div>
            <span className="text-base">DropVault</span>
          </Link>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            title="Toggle theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>

        <nav className="space-y-1">
          <Link
            href="/"
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
              pathname === "/" ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60"
            }`}
          >
            <Inbox className="h-4 w-4" />
            Personal Vault
          </Link>
          <Link
            href="/?tab=favorites"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/60"
          >
            <Star className="h-4 w-4" />
            Favorites
          </Link>
        </nav>

        <div>
          <div className="mb-2 flex items-center justify-between px-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Shared Groups
            </span>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="New Group"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-1">
            {groups.length === 0 ? (
              <p className="px-3 text-xs text-muted-foreground">No groups yet. Create one to share!</p>
            ) : (
              groups.map((g) => {
                const active = pathname === `/groups/${g.id}`;
                return (
                  <Link
                    key={g.id}
                    href={`/groups/${g.id}`}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors ${
                      active ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2 truncate">
                      <Users className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{g.name}</span>
                    </span>
                    <VisibilityIcon visibility={g.visibility} />
                  </Link>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div className="space-y-3 border-t border-border dark:border-border/50 pt-4">
        <InstallPwaButton compact />
        <div className="rounded-xl border border-border dark:border-border/50 bg-muted/40 dark:bg-muted/30 p-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium">
              <HardDrive className="h-3.5 w-3.5 text-primary" /> Storage
            </span>
            <span className="text-muted-foreground">{usedPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${usedPct}%` }} />
          </div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {formatBytes(user.storage_used_bytes)} / {formatBytes(user.storage_quota_bytes)}
          </p>
        </div>

        <div className="flex items-center justify-between px-1">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium">{user.display_name || user.username}</p>
            <p className="truncate text-[11px] text-muted-foreground">@{user.username}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={handleLogout} title="Sign out">
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-border dark:border-border/50 bg-card md:block">{sidebarContent}</aside>

      {/* Mobile header & drawer */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border dark:border-border/50 bg-card/90 backdrop-blur-md px-4 py-3 md:hidden">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <Inbox className="h-4 w-4 text-primary" />
            <span>DropVault</span>
          </Link>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              title="Toggle theme"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <Button type="button" variant="ghost" size="icon" onClick={() => setMobileOpen(!mobileOpen)}>
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
          </div>
        </header>

        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex md:hidden">
            <div className="w-72 bg-card border-r border-border">{sidebarContent}</div>
            <div className="flex-1 bg-black/50" onClick={() => setMobileOpen(false)} />
          </div>
        )}

        <main className="flex-1 px-3.5 py-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
      </div>

      {/* Create Group Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleCreateGroup}
            className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">Create Shared Group</h2>
              <Button type="button" variant="ghost" size="icon" onClick={() => setCreateOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium">Group Name</label>
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Client Assets or Team Buffer"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Description (optional)</label>
                <Input
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="What is shared in this group?"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium">Access Mode</label>
                <div className="space-y-2">
                  {[
                    {
                      id: "private" as GroupVisibility,
                      title: "Private (Members Only)",
                      desc: "Only invited registered members can open",
                    },
                    {
                      id: "public_view" as GroupVisibility,
                      title: "Public View (No Login)",
                      desc: "Anyone with guest link can view & download",
                    },
                    {
                      id: "public_drop" as GroupVisibility,
                      title: "Public Drop (Guest Upload)",
                      desc: "Guests without account can view AND drop files/notes",
                    },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setNewVis(opt.id)}
                      className={`w-full rounded-xl border p-3 text-left transition-colors ${
                        newVis === opt.id ? "border-primary bg-primary/10" : "border-border hover:bg-accent/50"
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Globe className="h-3.5 w-3.5 text-primary" />
                        {opt.title}
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{opt.desc}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating || !newName.trim()}>
                {creating ? "Creating..." : "Create Group"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
