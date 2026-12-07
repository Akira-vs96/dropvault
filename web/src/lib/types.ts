export type ItemType = "text" | "link" | "file";
export type GroupVisibility = "private" | "public_view" | "public_drop";
export type GroupRole = "owner" | "editor" | "viewer";

export interface User {
  id: string;
  email: string;
  username: string;
  display_name: string | null;
  storage_used_bytes: number;
  storage_quota_bytes: number;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;
  user: User;
}

export interface Item {
  id: string;
  owner_id: string | null;
  author_name: string | null;
  guest_author_name: string | null;
  group_id: string | null;
  group_name: string | null;
  type: ItemType;
  title: string | null;
  content: string | null;
  og_title: string | null;
  og_description: string | null;
  og_image: string | null;
  og_favicon: string | null;
  file_key: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size: number | null;
  tags: string[];
  is_pinned: boolean;
  is_favorite: boolean;
  view_once?: boolean;
  can_save?: boolean;
  expires_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ItemRevealResponse {
  id: string;
  type: ItemType;
  title: string | null;
  content: string | null;
  view_url: string | null;
  file_name: string | null;
  file_mime: string | null;
  burned: boolean;
}

export interface Group {
  id: string;
  name: string;
  description: string | null;
  owner_id: string;
  visibility: GroupVisibility;
  allow_save: boolean;
  invite_token: string;
  default_invite_role: "editor" | "viewer";
  public_token: string;
  my_role: GroupRole | null;
  member_count: number;
  item_count: number;
  created_at: string;
  updated_at: string;
}

export interface GroupMember {
  id: string;
  user_id: string;
  username: string;
  email: string;
  display_name: string | null;
  role: GroupRole;
  joined_at: string;
}

export interface PublicGroup {
  id: string;
  name: string;
  description: string | null;
  visibility: GroupVisibility;
  public_token: string;
  items: Item[];
}

export interface Collection {
  id: string;
  name: string;
  color: string;
  item_count: number;
  created_at: string;
}
