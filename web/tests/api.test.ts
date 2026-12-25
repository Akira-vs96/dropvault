import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  _resetWakeTrackerForTests,
  ApiError,
  apiFetch,
  getStoredTokens,
  setStoredTokens,
  subscribeServerWaking,
} from "@/lib/api";

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe("apiFetch free-tier resilience", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const mem = createMemoryStorage();
    vi.stubGlobal("localStorage", mem);
    vi.stubGlobal("window", { location: { hostname: "localhost" } });
    _resetWakeTrackerForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("triggers waking banner after 2.5s and clears it when request completes", async () => {
    const events: boolean[] = [];
    const unsub = subscribeServerWaking((w) => events.push(w));

    let resolveFetch!: (val: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          })
      )
    );

    const p = apiFetch<{ ok: boolean }>("/api/test", {}, false);
    await vi.advanceTimersByTimeAsync(2400);
    expect(events.at(-1)).toBe(false);

    await vi.advanceTimersByTimeAsync(200);
    expect(events.at(-1)).toBe(true);

    resolveFetch(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const res = await p;
    expect(res).toEqual({ ok: true });
    expect(events.at(-1)).toBe(false);
    unsub();
  });

  it("retries transient 503 on GET and succeeds on second attempt", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("starting", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "ok" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const p = apiFetch<{ status: string }>("/api/items", {}, false);
    await vi.advanceTimersByTimeAsync(2000);
    const data = await p;
    expect(data).toEqual({ status: "ok" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does NOT clear stored tokens when token refresh hits 503", async () => {
    setStoredTokens("expired-access", "valid-refresh");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "expired" }), { status: 401 }))
      .mockResolvedValueOnce(new Response("waking up", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiFetch("/api/auth/me", {}, true)).rejects.toBeInstanceOf(ApiError);
    expect(getStoredTokens().refresh).toBe("valid-refresh");
    expect(getStoredTokens().access).toBe("expired-access");
  });

  it("clears stored tokens when token refresh returns 401", async () => {
    setStoredTokens("expired-access", "revoked-refresh");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "expired" }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: "invalid" }), { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiFetch("/api/auth/me", {}, true)).rejects.toBeInstanceOf(ApiError);
    expect(getStoredTokens().refresh).toBeNull();
    expect(getStoredTokens().access).toBeNull();
  });
});
