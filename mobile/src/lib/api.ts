import * as SecureStore from "expo-secure-store";

export const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

const ACCESS_KEY = "dropvault_access";
const REFRESH_KEY = "dropvault_refresh";

export interface User {
  id: string;
  email: string;
  username: string;
  display_name: string | null;
  storage_used_bytes: number;
  storage_quota_bytes: number;
}

export interface Item {
  id: string;
  type: "text" | "link" | "file";
  title: string | null;
  content: string | null;
  og_title: string | null;
  og_description: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size: number | null;
  tags: string[];
  is_pinned: boolean;
  is_favorite: boolean;
  expires_at?: string | null;
  author_name: string | null;
  guest_author_name: string | null;
  group_name: string | null;
  created_at: string;
}

export interface Group {
  id: string;
  name: string;
  description: string | null;
  visibility: "private" | "public_view" | "public_drop";
  invite_token: string;
  public_token: string;
  my_role: string | null;
  member_count: number;
  item_count: number;
}

export async function getAccessToken() {
  return SecureStore.getItemAsync(ACCESS_KEY);
}

export async function setTokens(access: string, refresh: string) {
  await SecureStore.setItemAsync(ACCESS_KEY, access);
  await SecureStore.setItemAsync(REFRESH_KEY, refresh);
}

export async function clearTokens() {
  await SecureStore.deleteItemAsync(ACCESS_KEY);
  await SecureStore.deleteItemAsync(REFRESH_KEY);
}

async function refreshAccess(): Promise<string | null> {
  const refresh = await SecureStore.getItemAsync(REFRESH_KEY);
  if (!refresh) return null;
  try {
    const res = await fetch(`${API_BASE}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (!res.ok) {
      await clearTokens();
      return null;
    }
    const data = await res.json();
    await setTokens(data.access_token, data.refresh_token);
    return data.access_token;
  } catch {
    return null;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (auth) {
    const token = await getAccessToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  let res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (res.status === 401 && auth) {
    const newTok = await refreshAccess();
    if (newTok) {
      headers["Authorization"] = `Bearer ${newTok}`;
      res = await fetch(`${API_BASE}${path}`, { ...init, headers });
    }
  }
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try {
      const d = await res.json();
      if (d?.detail) msg = String(d.detail);
    } catch {}
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export const mobileApi = {
  login: (login: string, password: string) =>
    apiFetch<{ access_token: string; refresh_token: string; user: User }>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify({ login, password }) },
      false
    ),
  register: (email: string, username: string, password: string) =>
    apiFetch<{ access_token: string; refresh_token: string; user: User }>(
      "/api/auth/register",
      { method: "POST", body: JSON.stringify({ email, username, password }) },
      false
    ),
  me: () => apiFetch<User>("/api/auth/me"),
  listItems: (scope = "personal", groupId?: string, q?: string) => {
    const p = new URLSearchParams({ scope });
    if (groupId) p.set("group_id", groupId);
    if (q) p.set("q", q);
    return apiFetch<Item[]>(`/api/items?${p.toString()}`);
  },
  createItem: (body: Record<string, unknown>) =>
    apiFetch<Item>("/api/items", { method: "POST", body: JSON.stringify(body) }),
  deleteItem: (id: string) => apiFetch<void>(`/api/items/${id}`, { method: "DELETE" }),
  presignUpload: (file_name: string, file_mime: string, file_size: number, group_id?: string | null) =>
    apiFetch<{ upload_url: string; file_key: string }>("/api/storage/presign-upload", {
      method: "POST",
      body: JSON.stringify({ file_name, file_mime, file_size, group_id: group_id || null }),
    }),
  getDownloadUrl: (id: string) => apiFetch<{ download_url: string }>(`/api/items/${id}/download-url`),
  listFavorites: () => apiFetch<Item[]>("/api/favorites"),
  toggleFavorite: (id: string, currentlyFav: boolean) =>
    currentlyFav
      ? apiFetch<void>(`/api/favorites/${id}`, { method: "DELETE" })
      : apiFetch<unknown>(`/api/favorites/${id}`, { method: "POST" }),
  listGroups: () => apiFetch<Group[]>("/api/groups"),
  createGroup: (name: string, visibility: "private" | "public_view" | "public_drop") =>
    apiFetch<Group>("/api/groups", {
      method: "POST",
      body: JSON.stringify({ name, visibility, default_invite_role: "editor" }),
    }),
  updateGroupVisibility: (id: string, visibility: "private" | "public_view" | "public_drop") =>
    apiFetch<Group>(`/api/groups/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ visibility }),
    }),
};
