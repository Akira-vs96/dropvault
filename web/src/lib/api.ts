import type {
  Collection,
  CommentItem,
  Group,
  GroupMember,
  GroupVisibility,
  Item,
  ItemRevealResponse,
  PublicGroup,
  ReactionSummary,
  TokenResponse,
  User,
} from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window !== "undefined" && window.location.hostname === "localhost"
    ? "http://localhost:8000"
    : "https://dropvault-api-fjhd.onrender.com");

const ACCESS_KEY = "dropvault_access_token";
const REFRESH_KEY = "dropvault_refresh_token";
export const RQ_CACHE_KEY = "dropvault_rq_cache_v1";
const VIEWER_ID_KEY = "dropvault_viewer_id";

const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const WAKE_BANNER_DELAY_MS = 2500;

export class ApiError extends Error {
  status: number;
  isTransient: boolean;

  constructor(message: string, status: number, isTransient = false) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.isTransient = isTransient;
  }
}

// Slow-request / Render cold-start indicator store
let activeRequests = 0;
let waking = false;
let wakeTimer: ReturnType<typeof setTimeout> | null = null;
const wakeListeners = new Set<(isWaking: boolean) => void>();

function notifyWakeListeners() {
  wakeListeners.forEach((cb) => cb(waking));
}

function beginTrackedRequest() {
  activeRequests += 1;
  if (activeRequests === 1 && !waking && !wakeTimer) {
    wakeTimer = setTimeout(() => {
      wakeTimer = null;
      if (activeRequests > 0) {
        waking = true;
        notifyWakeListeners();
      }
    }, WAKE_BANNER_DELAY_MS);
  }
}

function endTrackedRequest() {
  activeRequests = Math.max(0, activeRequests - 1);
  if (activeRequests === 0) {
    if (wakeTimer) {
      clearTimeout(wakeTimer);
      wakeTimer = null;
    }
    if (waking) {
      waking = false;
      notifyWakeListeners();
    }
  }
}

export function subscribeServerWaking(listener: (isWaking: boolean) => void): () => void {
  wakeListeners.add(listener);
  listener(waking);
  return () => {
    wakeListeners.delete(listener);
  };
}

export function _resetWakeTrackerForTests() {
  activeRequests = 0;
  waking = false;
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
  notifyWakeListeners();
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getGuestViewerId(): string | null {
  if (typeof window === "undefined") return null;
  let id = localStorage.getItem(VIEWER_ID_KEY);
  if (!id) {
    id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `g_${Math.random().toString(36).slice(2)}_${Date.now()}`;
    localStorage.setItem(VIEWER_ID_KEY, id);
  }
  return id;
}

export function getStoredTokens() {
  if (typeof window === "undefined") return { access: null, refresh: null };
  return {
    access: localStorage.getItem(ACCESS_KEY),
    refresh: localStorage.getItem(REFRESH_KEY),
  };
}

export function setStoredTokens(access: string, refresh: string) {
  localStorage.setItem(ACCESS_KEY, access);
  localStorage.setItem(REFRESH_KEY, refresh);
}

export function clearStoredTokens() {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(RQ_CACHE_KEY);
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  const { refresh } = getStoredTokens();
  if (!refresh) return null;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refresh }),
      });
      if (res.status === 401 || res.status === 403) {
        clearStoredTokens();
        return null;
      }
      if (!res.ok) {
        // Do NOT log users out on transient 502/503/504 Render cold starts
        return null;
      }
      const data: TokenResponse = await res.json();
      setStoredTokens(data.access_token, data.refresh_token);
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function fetchWithRetry(url: string, init: RequestInit, path: string): Promise<Response> {
  const method = (init.method || "GET").toUpperCase();
  const isIdempotent = method === "GET" || method === "HEAD";
  const isAuthBootstrap = path === "/api/auth/login" || path === "/api/auth/register";
  const maxRetries = isIdempotent ? 2 : isAuthBootstrap ? 1 : 0;

  let attempt = 0;
  while (true) {
    try {
      const res = await fetch(url, init);
      if (TRANSIENT_STATUSES.has(res.status) && attempt < maxRetries) {
        attempt += 1;
        await sleep(attempt === 1 ? 1500 : 3000);
        continue;
      }
      return res;
    } catch {
      if (isIdempotent && attempt < maxRetries) {
        attempt += 1;
        await sleep(attempt === 1 ? 1500 : 3000);
        continue;
      }
      throw new ApiError(
        "Не удалось связаться с сервером. Возможно, он просыпается после паузы.",
        0,
        true
      );
    }
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (auth) {
    const { access } = getStoredTokens();
    if (access) headers.set("Authorization", `Bearer ${access}`);
  }

  beginTrackedRequest();
  try {
    let res = await fetchWithRetry(`${API_BASE}${path}`, { ...init, headers }, path);
    if (res.status === 401 && auth) {
      const newToken = await refreshAccessToken();
      if (newToken) {
        headers.set("Authorization", `Bearer ${newToken}`);
        res = await fetchWithRetry(`${API_BASE}${path}`, { ...init, headers }, path);
      }
    }

    if (!res.ok) {
      if (TRANSIENT_STATUSES.has(res.status)) {
        throw new ApiError(
          "Сервер просыпается после паузы. Повторите через несколько секунд.",
          res.status,
          true
        );
      }
      if (res.status === 429) {
        throw new ApiError(
          "Слишком много запросов. Подождите немного и попробуйте снова.",
          429,
          false
        );
      }
      let detail = `Ошибка запроса (${res.status})`;
      try {
        const err = await res.json();
        if (err?.detail) detail = typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail);
      } catch {}
      throw new ApiError(detail, res.status, false);
    }
    if (res.status === 204) return undefined as T;
    return res.json();
  } finally {
    endTrackedRequest();
  }
}

export const api = {
  register: (body: { email: string; username: string; password: string; display_name?: string }) =>
    apiFetch<TokenResponse>("/api/auth/register", { method: "POST", body: JSON.stringify(body) }, false),
  login: (body: { login: string; password: string }) =>
    apiFetch<TokenResponse>("/api/auth/login", { method: "POST", body: JSON.stringify(body) }, false),
  me: () => apiFetch<User>("/api/auth/me"),

  listItems: (params: Record<string, string | boolean | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return apiFetch<Item[]>(`/api/items?${qs.toString()}`);
  },
  createItem: (body: Record<string, unknown>) =>
    apiFetch<Item>("/api/items", { method: "POST", body: JSON.stringify(body) }),
  updateItem: (id: string, body: Record<string, unknown>) =>
    apiFetch<Item>(`/api/items/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteItem: (id: string) => apiFetch<void>(`/api/items/${id}`, { method: "DELETE" }),
  bulkDeleteItems: (item_ids: string[]) =>
    apiFetch<{ deleted: number }>("/api/items/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ item_ids }),
    }),
  presignUpload: (body: { file_name: string; file_mime: string; file_size: number; group_id?: string | null }) =>
    apiFetch<{ upload_url: string; file_key: string; expires_in: number }>("/api/storage/presign-upload", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getDownloadUrl: (id: string, inline = false) =>
    apiFetch<{ download_url: string; expires_in: number }>(`/api/items/${id}/download-url?inline=${inline}`),
  revealItem: (id: string, pin?: string) =>
    apiFetch<ItemRevealResponse>(`/api/items/${id}/reveal`, {
      method: "POST",
      body: JSON.stringify(pin ? { pin } : {}),
    }),

  toggleReaction: (itemId: string, emoji: string) =>
    apiFetch<ReactionSummary[]>(`/api/items/${itemId}/reactions`, {
      method: "POST",
      body: JSON.stringify({ emoji }),
    }),
  listComments: (itemId: string) => apiFetch<CommentItem[]>(`/api/items/${itemId}/comments`),
  addComment: (itemId: string, body: string) =>
    apiFetch<CommentItem>(`/api/items/${itemId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  deleteComment: (itemId: string, commentId: string) =>
    apiFetch<void>(`/api/items/${itemId}/comments/${commentId}`, { method: "DELETE" }),

  listFavorites: () => apiFetch<Item[]>("/api/favorites"),
  addFavorite: (id: string) => apiFetch<unknown>(`/api/favorites/${id}`, { method: "POST" }),
  removeFavorite: (id: string) => apiFetch<void>(`/api/favorites/${id}`, { method: "DELETE" }),

  listGroups: () => apiFetch<Group[]>("/api/groups"),
  getGroup: (id: string) => apiFetch<Group>(`/api/groups/${id}`),
  createGroup: (body: {
    name: string;
    description?: string;
    visibility: GroupVisibility;
    allow_save?: boolean;
    allow_download?: boolean;
    pin?: string;
    default_invite_role: "editor" | "viewer";
  }) => apiFetch<Group>("/api/groups", { method: "POST", body: JSON.stringify(body) }),
  updateGroup: (
    id: string,
    body: Partial<{
      name: string;
      description: string;
      visibility: GroupVisibility;
      allow_save: boolean;
      allow_download: boolean;
      pin: string;
      clear_pin: boolean;
      default_invite_role: "editor" | "viewer";
    }>
  ) => apiFetch<Group>(`/api/groups/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteGroup: (id: string) => apiFetch<void>(`/api/groups/${id}`, { method: "DELETE" }),
  listMembers: (id: string) => apiFetch<GroupMember[]>(`/api/groups/${id}/members`),
  inviteMember: (id: string, body: { identifier: string; role: "editor" | "viewer" }) =>
    apiFetch<GroupMember>(`/api/groups/${id}/members`, { method: "POST", body: JSON.stringify(body) }),
  updateMemberRole: (groupId: string, userId: string, role: "editor" | "viewer") =>
    apiFetch<GroupMember>(`/api/groups/${groupId}/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  removeMember: (groupId: string, userId: string) =>
    apiFetch<void>(`/api/groups/${groupId}/members/${userId}`, { method: "DELETE" }),
  regenerateInvite: (id: string) => apiFetch<Group>(`/api/groups/${id}/regenerate-invite`, { method: "POST" }),
  regeneratePublicLink: (id: string) => apiFetch<Group>(`/api/groups/${id}/regenerate-public-link`, { method: "POST" }),
  joinByInviteToken: (token: string) => apiFetch<Group>(`/api/groups/join/${token}`, { method: "POST" }),

  // Named Collections
  listCollections: () => apiFetch<Collection[]>("/api/collections"),
  createCollection: (body: { name: string; color?: string }) =>
    apiFetch<Collection>("/api/collections", { method: "POST", body: JSON.stringify(body) }),
  updateCollection: (id: string, body: { name?: string; color?: string }) =>
    apiFetch<Collection>(`/api/collections/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteCollection: (id: string) => apiFetch<void>(`/api/collections/${id}`, { method: "DELETE" }),
  listCollectionItems: (id: string) => apiFetch<Item[]>(`/api/collections/${id}/items`),
  addItemToCollection: (collectionId: string, itemId: string) =>
    apiFetch<unknown>(`/api/collections/${collectionId}/items/${itemId}`, { method: "POST" }),
  removeItemFromCollection: (collectionId: string, itemId: string) =>
    apiFetch<void>(`/api/collections/${collectionId}/items/${itemId}`, { method: "DELETE" }),

  // Unauthenticated Guest endpoints
  getPublicGroup: (publicToken: string, groupPin?: string) => {
    const viewerId = getGuestViewerId();
    const headers: Record<string, string> = {};
    if (groupPin) headers["X-Group-Pin"] = groupPin;
    if (viewerId) headers["X-Viewer-Id"] = viewerId;
    return apiFetch<PublicGroup>(`/api/public/groups/${publicToken}`, { headers }, false);
  },
  guestPresignUpload: (
    publicToken: string,
    body: { file_name: string; file_mime: string; file_size: number },
    groupPin?: string
  ) =>
    apiFetch<{ upload_url: string; file_key: string; expires_in: number }>(
      `/api/public/groups/${publicToken}/presign-upload`,
      {
        method: "POST",
        headers: groupPin ? { "X-Group-Pin": groupPin } : undefined,
        body: JSON.stringify(body),
      },
      false
    ),
  guestCreateItem: (publicToken: string, body: Record<string, unknown>, groupPin?: string) =>
    apiFetch<Item>(
      `/api/public/groups/${publicToken}/items`,
      {
        method: "POST",
        headers: groupPin ? { "X-Group-Pin": groupPin } : undefined,
        body: JSON.stringify(body),
      },
      false
    ),
  guestDownloadUrl: (publicToken: string, itemId: string, inline = false, groupPin?: string) =>
    apiFetch<{ download_url: string; expires_in: number }>(
      `/api/public/groups/${publicToken}/items/${itemId}/download-url?inline=${inline}`,
      { headers: groupPin ? { "X-Group-Pin": groupPin } : undefined },
      false
    ),
  guestRevealItem: (publicToken: string, itemId: string, pin?: string, groupPin?: string) => {
    const viewerId = getGuestViewerId();
    const headers: Record<string, string> = {};
    if (groupPin) headers["X-Group-Pin"] = groupPin;
    if (viewerId) headers["X-Viewer-Id"] = viewerId;
    return apiFetch<ItemRevealResponse>(
      `/api/public/groups/${publicToken}/items/${itemId}/reveal`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(pin ? { pin } : {}),
      },
      false
    );
  },
  guestListComments: (publicToken: string, itemId: string, groupPin?: string) =>
    apiFetch<CommentItem[]>(
      `/api/public/groups/${publicToken}/items/${itemId}/comments`,
      { headers: groupPin ? { "X-Group-Pin": groupPin } : undefined },
      false
    ),
  guestAddComment: (publicToken: string, itemId: string, body: string, guestAuthorName?: string, groupPin?: string) =>
    apiFetch<CommentItem>(
      `/api/public/groups/${publicToken}/items/${itemId}/comments`,
      {
        method: "POST",
        headers: groupPin ? { "X-Group-Pin": groupPin } : undefined,
        body: JSON.stringify({ body, guest_author_name: guestAuthorName || "Guest" }),
      },
      false
    ),

  // Push notifications
  getVapidPublicKey: () =>
    apiFetch<{ enabled: boolean; public_key: string | null }>("/api/push/vapid-public-key", {}, false),
  subscribePush: (sub: { endpoint: string; p256dh: string; auth: string }) =>
    apiFetch<{ status: string }>("/api/push/subscribe", { method: "POST", body: JSON.stringify(sub) }),
  unsubscribePush: (endpoint: string) =>
    apiFetch<void>(`/api/push/subscribe?endpoint=${encodeURIComponent(endpoint)}`, { method: "DELETE" }),
};
