"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { API_BASE, getStoredTokens } from "./api";

interface RealtimeOptions {
  groupId?: string | null;
  publicToken?: string | null;
  groupPin?: string | null;
  currentUserId?: string | null;
  onSync?: () => void;
}

export function useRealtimeSync({
  groupId,
  publicToken,
  groupPin,
  currentUserId,
  onSync,
}: RealtimeOptions) {
  const qc = useQueryClient();
  const [connected, setConnected] = React.useState(false);
  const onSyncRef = React.useRef(onSync);

  React.useEffect(() => {
    onSyncRef.current = onSync;
  }, [onSync]);

  React.useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let consecutiveErrors = 0;

    const events = [
      "item_created",
      "item_updated",
      "item_deleted",
      "reaction_updated",
      "comment_created",
      "comment_deleted",
    ];

    const handleRefresh = (ev?: MessageEvent) => {
      if (ev?.data) {
        try {
          const parsed = JSON.parse(ev.data);
          if (
            ev.type === "item_created" &&
            parsed.author_id &&
            parsed.author_id !== currentUserId &&
            typeof window !== "undefined" &&
            "Notification" in window &&
            Notification.permission === "granted" &&
            document.visibilityState !== "visible"
          ) {
            new Notification(`DropVault: ${parsed.author_name || "Новый дроп"}`, {
              body: parsed.title || "Новый файл или заметка",
              icon: "/icon-192.png?v=2",
            });
          }
        } catch {}
      }
      qc.invalidateQueries({ queryKey: ["items"] });
      qc.invalidateQueries({ queryKey: ["public-group"] });
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["groups"] });
      qc.invalidateQueries({ queryKey: ["me"] });
      onSyncRef.current?.();
    };

    const connect = () => {
      if (cancelled) return;
      let url = "";
      if (publicToken) {
        const qs = groupPin ? `?pin=${encodeURIComponent(groupPin)}` : "";
        url = `${API_BASE}/api/public/groups/${publicToken}/events${qs}`;
      } else {
        const { access } = getStoredTokens();
        if (!access) return;
        const qs = new URLSearchParams({ token: access });
        if (groupId) qs.set("group_id", groupId);
        url = `${API_BASE}/api/events/stream?${qs.toString()}`;
      }

      es = new EventSource(url);
      es.addEventListener("connected", () => {
        consecutiveErrors = 0;
        setConnected(true);
      });
      es.onerror = () => {
        setConnected(false);
        consecutiveErrors += 1;
        if (consecutiveErrors >= 3) {
          es?.close();
          es = null;
          if (!cancelled) {
            const delayMs = Math.min(30_000, 3_000 * 2 ** Math.min(consecutiveErrors - 3, 3));
            reconnectTimer = setTimeout(connect, delayMs);
          }
        }
      };

      events.forEach((evt) => es?.addEventListener(evt, handleRefresh as EventListener));
    };

    connect();

    return () => {
      cancelled = true;
      setConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      es?.close();
    };
  }, [groupId, publicToken, groupPin, currentUserId, qc]);

  return connected;
}
