import type { Collection, Group, GroupMember, GroupVisibility, Item, ItemRevealResponse, PublicGroup, TokenResponse, User } from "./types";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window !== "undefined" && window.location.hostname === "localhost"
    ? "http://localhost:8000"
    : "https://dropvault-api-fjhd.onrender.com");

const ACCESS_KEY = "dropvault_access_token";
const REFRESH_KEY = "dropvault_refresh_token";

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
}

async function refreshAccessToken(): Promise<string | null> {
  const { refresh } = getStoredTokens();
  if (!refresh) return null;
  try {
    const res = await fetch(`${API_BASE}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (!res.ok) {
      clearStoredTokens();
      return null;
    }
    const data: TokenResponse = await res.json();
    setStoredTokens(data.access_token, data.refresh_token);
    return data.access_token;
  } catch {
    return null;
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

  let res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (res.status === 401 && auth) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      headers.set("Authorization", `Bearer ${newToken}`);
      res = await fetch(`${API_BASE}${path}`, { ...init, headers });
    }
  }

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.detail) detail = typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail);
    } catch {}
    throw new Error(detail);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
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
  revealItem: (id: string) => apiFetch<ItemRevealResponse>(`/api/items/${id}/reveal`, { method: "POST" }),

  listFavorites: () => apiFetch<Item[]>("/api/favorites"),
  addFavorite: (id: string) => apiFetch<unknown>(`/api/favorites/${id}`, { method: "POST" }),
  removeFavorite: (id: string) => apiFetch<void>(`/api/favorites/${id}`, { method: "DELETE" }),

  listGroups: () => apiFetch<Group[]>("/api/groups"),
  getGroup: (id: string) => apiFetch<Group>(`/api/groups/${id}`),
  createGroup: (body: { name: string; description?: string; visibility: GroupVisibility; allow_save?: boolean; default_invite_role: "editor" | "viewer" }) =>
    apiFetch<Group>("/api/groups", { method: "POST", body: JSON.stringify(body) }),
  updateGroup: (id: string, body: Partial<{ name: string; description: string; visibility: GroupVisibility; allow_save: boolean; default_invite_role: "editor" | "viewer" }>) =>
    apiFetch<Group>(`/api/groups/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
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
  getPublicGroup: (publicToken: string) =>
    apiFetch<PublicGroup>(`/api/public/groups/${publicToken}`, {}, false),
  guestPresignUpload: (publicToken: string, body: { file_name: string; file_mime: string; file_size: number }) =>
    apiFetch<{ upload_url: string; file_key: string; expires_in: number }>(
      `/api/public/groups/${publicToken}/presign-upload`,
      { method: "POST", body: JSON.stringify(body) },
      false
    ),
  guestCreateItem: (publicToken: string, body: Record<string, unknown>) =>
    apiFetch<Item>(`/api/public/groups/${publicToken}/items`, { method: "POST", body: JSON.stringify(body) }, false),
  guestDownloadUrl: (publicToken: string, itemId: string, inline = false) =>
    apiFetch<{ download_url: string; expires_in: number }>(
      `/api/public/groups/${publicToken}/items/${itemId}/download-url?inline=${inline}`,
      {},
      false
    ),
  guestRevealItem: (publicToken: string, itemId: string) =>
    apiFetch<ItemRevealResponse>(
      `/api/public/groups/${publicToken}/items/${itemId}/reveal`,
      { method: "POST" },
      false
    ),
};
