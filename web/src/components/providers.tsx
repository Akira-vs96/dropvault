"use client";

import * as React from "react";
import { QueryClient, QueryClientProvider, type QueryKey } from "@tanstack/react-query";
import { ThemeProvider, useTheme } from "next-themes";
import { Toaster } from "sonner";
import { ProtectedPreviewProvider } from "@/components/protected-preview-provider";
import { getStoredTokens, RQ_CACHE_KEY } from "@/lib/api";

const PERSISTED_ROOT_KEYS = new Set(["me", "groups", "collections", "items", "group", "group-members"]);
const CACHE_MAX_AGE_MS = 1000 * 60 * 60 * 24; // 24 hours

interface CachedQueryEntry {
  queryKey: QueryKey;
  data: unknown;
  dataUpdatedAt: number;
}

function ThemeColorSync() {
  const { resolvedTheme } = useTheme();
  React.useEffect(() => {
    const color = resolvedTheme === "light" ? "#F6F6F8" : "#09090B";
    document.documentElement.style.colorScheme = resolvedTheme === "light" ? "light" : "dark";
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    if (metas.length === 0) {
      const m = document.createElement("meta");
      m.name = "theme-color";
      m.content = color;
      document.head.appendChild(m);
    } else {
      metas.forEach((m) => m.setAttribute("content", color));
    }
  }, [resolvedTheme]);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            gcTime: CACHE_MAX_AGE_MS,
            retry: 1,
          },
        },
      })
  );

  React.useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  React.useEffect(() => {
    if (!getStoredTokens().access) return;

    try {
      const raw = localStorage.getItem(RQ_CACHE_KEY);
      if (raw) {
        const entries: CachedQueryEntry[] = JSON.parse(raw);
        const cutoff = Date.now() - CACHE_MAX_AGE_MS;
        for (const entry of entries) {
          if (entry && entry.data !== undefined && entry.dataUpdatedAt > cutoff) {
            // Only seed if not already populated by a fresh fetch
            if (queryClient.getQueryData(entry.queryKey) === undefined) {
              queryClient.setQueryData(entry.queryKey, entry.data, {
                updatedAt: entry.dataUpdatedAt,
              });
            }
          }
        }
      }
    } catch {}

    let timer: ReturnType<typeof setTimeout> | null = null;
    const persistCache = () => {
      if (!getStoredTokens().access) return;
      try {
        const queries = queryClient.getQueryCache().getAll();
        const toSave: CachedQueryEntry[] = [];
        for (const q of queries) {
          const root = q.queryKey[0];
          if (
            typeof root === "string" &&
            PERSISTED_ROOT_KEYS.has(root) &&
            q.state.status === "success" &&
            q.state.data !== undefined
          ) {
            toSave.push({
              queryKey: q.queryKey,
              data: q.state.data,
              dataUpdatedAt: q.state.dataUpdatedAt,
            });
          }
        }
        localStorage.setItem(RQ_CACHE_KEY, JSON.stringify(toSave));
      } catch {}
    };

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event?.type === "updated" && event.query.state.status === "success") {
        if (timer) clearTimeout(timer);
        timer = setTimeout(persistCache, 250);
      }
    });

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [queryClient]);

  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
      <ThemeColorSync />
      <QueryClientProvider client={queryClient}>
        <ProtectedPreviewProvider>{children}</ProtectedPreviewProvider>
        <Toaster richColors position="bottom-right" />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
