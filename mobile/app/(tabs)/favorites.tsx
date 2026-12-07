import React, { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { LogOut, Star } from "lucide-react-native";
import { clearTokens, Item, mobileApi, User } from "@/lib/api";

export default function FavoritesAndProfileScreen() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [favs, setFavs] = useState<Item[]>([]);

  const load = useCallback(async () => {
    try {
      const [u, f] = await Promise.all([mobileApi.me(), mobileApi.listFavorites()]);
      setUser(u);
      setFavs(f);
    } catch {}
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function logout() {
    await clearTokens();
    router.replace("/login");
  }

  return (
    <View className="flex-1 bg-[#09090B] pt-14 px-4">
      {user && (
        <View className="bg-[#18181B] border border-[#27272A] rounded-2xl p-4 mb-5 flex-row items-center justify-between">
          <View>
            <Text className="text-base font-bold text-[#FAFAFA]">{user.display_name || user.username}</Text>
            <Text className="text-xs text-[#A1A1AA]">
              @{user.username} · {(user.storage_used_bytes / 1048576).toFixed(1)} MB /{" "}
              {(user.storage_quota_bytes / 1048576).toFixed(0)} MB
            </Text>
          </View>
          <Pressable onPress={logout} className="bg-[#27272A] p-2.5 rounded-xl">
            <LogOut color="#F43F5E" size={18} />
          </Pressable>
        </View>
      )}

      <View className="flex-row items-center gap-2 mb-3">
        <Star color="#F59E0B" size={18} />
        <Text className="text-lg font-bold text-[#FAFAFA]">Favorites ({favs.length})</Text>
      </View>

      <FlatList
        data={favs}
        keyExtractor={(it) => it.id}
        ListEmptyComponent={<Text className="text-xs text-[#71717A] mt-6">No favorites yet.</Text>}
        renderItem={({ item }) => (
          <View className="bg-[#18181B] border border-[#27272A] rounded-2xl p-4 mb-3">
            <Text className="text-[11px] text-[#818CF8] uppercase mb-1">{item.type}</Text>
            <Text className="text-sm font-semibold text-[#FAFAFA]">
              {item.title || item.og_title || item.file_name || "Note"}
            </Text>
            {item.content && (
              <Text className="text-xs text-[#A1A1AA] mt-1" numberOfLines={3}>
                {item.content}
              </Text>
            )}
          </View>
        )}
      />
    </View>
  );
}
