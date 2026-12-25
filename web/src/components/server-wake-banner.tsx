"use client";

import * as React from "react";
import { subscribeServerWaking } from "@/lib/api";

export function ServerWakeBanner() {
  const [waking, setWaking] = React.useState(false);

  React.useEffect(() => {
    return subscribeServerWaking(setWaking);
  }, []);

  if (!waking) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 left-1/2 z-[90] -translate-x-1/2 px-3 max-w-[calc(100vw-1.5rem)]"
    >
      <div className="flex items-center gap-2.5 rounded-full border border-primary/30 bg-card/95 px-4 py-2 text-xs font-medium text-foreground shadow-lg backdrop-blur-md">
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75 motion-reduce:animate-none" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
        </span>
        <span className="truncate">
          Сервер просыпается после паузы — обычно это занимает 10–30 секунд
        </span>
      </div>
    </div>
  );
}
