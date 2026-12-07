import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { Copy, Download, Search, Star, Trash2 } from "lucide-react-native";
import { getAccessToken, Item, mobileApi } from "@/lib/api";

export default function VaultScreen() {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const tok = await getAccessToken();
    if (!tok) {
      router.replace("/login");
      return;
    }
    try {
      const data = await mobileApi.listItems("personal", undefined, q.trim() || undefined);
      setItems(data);
    } catch {
      router.replace("/login");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [q, router]);

  useEffect(() => {
    load();
  }, [load]);

  async function copyItem(it: Item) {
    const txt = it.content || it.file_name || it.title || "";
    if (!txt) return;
    await Clipboard.setStringAsync(txt);
    Alert.alert("Copied", "Copied to clipboard");
  }

  async function downloadItem(it: Item) {
    try {
      const res = await mobileApi.getDownloadUrl(it.id);
      if (res.download_url.includes("storage.local.dropvault")) {
        Alert.alert("Presigned URL", "Configure R2 credentials to download live files.");
        return;
      }
      await Linking.openURL(res.download_url);
    } catch (e) {
      Alert.alert("Error", e instanceof Error ? e.message : "Download failed");
    }
  }

  return (
    <View className="flex-1 bg-[#09090B] pt-14 px-4">
      <Text className="text-2xl font-bold text-[#FAFAFA]">Personal Vault</Text>
      <Text className="text-xs text-[#A1A1AA] mb-4">Synced across your devices</Text>

      <View className="flex-row items-center bg-[#18181B] border border-[#27272A] rounded-xl px-3 py-2 mb-4">
        <Search color="#71717A" size={16} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search notes, links, files..."
          placeholderTextColor="#71717A"
          className="flex-1 ml-2 text-white text-sm"
        />
      </View>

      {loading ? (
        <ActivityIndicator color="#6366F1" className="mt-12" />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load();
              }}
              tintColor="#6366F1"
            />
          }
          ListEmptyComponent={
            <Text className="text-center text-[#71717A] mt-12 text-sm">
              Empty vault. Tap the Drop tab to add something!
            </Text>
          }
          renderItem={({ item }) => (
            <View className="bg-[#18181B] border border-[#27272A] rounded-2xl p-4 mb-3">
              <View className="flex-row items-center justify-between mb-2">
                <Text className="text-[11px] font-semibold text-[#818CF8] uppercase">{item.type}</Text>
                <View className="flex-row items-center gap-3">
                  <Pressable
                    onPress={async () => {
                      await mobileApi.toggleFavorite(item.id, item.is_favorite);
                      load();
                    }}
                  >
                    <Star color={item.is_favorite ? "#F59E0B" : "#71717A"} size={18} />
                  </Pressable>
                  {item.type === "file" ? (
                    <Pressable onPress={() => downloadItem(item)}>
                      <Download color="#6366F1" size={18} />
                    </Pressable>
                  ) : (
                    <Pressable onPress={() => copyItem(item)}>
                      <Copy color="#A1A1AA" size={18} />
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() =>
                      Alert.alert("Delete drop?", "This item will be permanently removed.", [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Delete",
                          style: "destructive",
                          onPress: async () => {
                            await mobileApi.deleteItem(item.id);
                            load();
                          },
                        },
                      ])
                    }
                  >
                    <Trash2 color="#F43F5E" size={18} />
                  </Pressable>
                </View>
              </View>
              {(item.title || item.og_title || item.file_name) && (
                <Text className="text-sm font-semibold text-[#FAFAFA] mb-1">
                  {item.title || item.og_title || item.file_name}
                </Text>
              )}
              {item.content && (
                <Text className="text-xs text-[#A1A1AA]" numberOfLines={4}>
                  {item.content}
                </Text>
              )}
            </View>
          )}
        />
      )}
    </View>
  );
}
