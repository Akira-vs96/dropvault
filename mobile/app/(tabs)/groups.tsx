import React, { useCallback, useEffect, useState } from "react";
import { Alert, FlatList, Pressable, Share, Text, TextInput, View } from "react-native";
import { Eye, FolderLock, Plus, Share2, UploadCloud } from "lucide-react-native";
import { Group, mobileApi } from "@/lib/api";

const WEB_BASE = process.env.EXPO_PUBLIC_WEB_URL || "https://dropvault.app";

export default function GroupsScreen() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [name, setName] = useState("");
  const [vis, setVis] = useState<"private" | "public_view" | "public_drop">("private");

  const load = useCallback(async () => {
    try {
      setGroups(await mobileApi.listGroups());
    } catch {}
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function create() {
    if (!name.trim()) return;
    try {
      await mobileApi.createGroup(name.trim(), vis);
      setName("");
      load();
    } catch (e) {
      Alert.alert("Error", e instanceof Error ? e.message : "Failed");
    }
  }

  async function shareGroupLink(g: Group) {
    const url =
      g.visibility === "private"
        ? `${WEB_BASE}/join/${g.invite_token}`
        : `${WEB_BASE}/s/${g.public_token}`;
    await Share.share({
      message:
        g.visibility === "private"
          ? `Join "${g.name}" on DropVault: ${url}`
          : `Open "${g.name}" on DropVault (no login required): ${url}`,
      url,
    });
  }

  async function cycleVisibility(g: Group) {
    if (g.my_role !== "owner") return;
    const order: Array<"private" | "public_view" | "public_drop"> = ["private", "public_view", "public_drop"];
    const next = order[(order.indexOf(g.visibility) + 1) % order.length];
    await mobileApi.updateGroupVisibility(g.id, next);
    load();
  }

  return (
    <View className="flex-1 bg-[#09090B] pt-14 px-4">
      <Text className="text-2xl font-bold text-[#FAFAFA]">Shared Groups</Text>
      <Text className="text-xs text-[#A1A1AA] mb-4">Private teams or Guest links without login</Text>

      <View className="bg-[#18181B] border border-[#27272A] rounded-2xl p-3 mb-4">
        <View className="flex-row gap-2 mb-2">
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="New group name..."
            placeholderTextColor="#71717A"
            className="flex-1 bg-[#09090B] border border-[#27272A] rounded-xl px-3 py-2 text-white text-xs"
          />
          <Pressable onPress={create} className="bg-[#6366F1] rounded-xl px-4 justify-center">
            <Plus color="#FFF" size={18} />
          </Pressable>
        </View>
        <View className="flex-row gap-2">
          {(["private", "public_view", "public_drop"] as const).map((v) => (
            <Pressable
              key={v}
              onPress={() => setVis(v)}
              className={`flex-1 rounded-lg py-1.5 items-center border ${
                vis === v ? "border-[#6366F1] bg-[#6366F1]/20" : "border-[#27272A]"
              }`}
            >
              <Text className="text-[11px] text-white font-medium">{v.replace("_", " ")}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <FlatList
        data={groups}
        keyExtractor={(g) => g.id}
        renderItem={({ item }) => (
          <View className="bg-[#18181B] border border-[#27272A] rounded-2xl p-4 mb-3 flex-row items-center justify-between">
            <View className="flex-1 pr-3">
              <Text className="text-sm font-semibold text-[#FAFAFA]">{item.name}</Text>
              <Pressable onPress={() => cycleVisibility(item)} className="flex-row items-center gap-1.5 mt-1">
                {item.visibility === "private" && <FolderLock color="#A1A1AA" size={13} />}
                {item.visibility === "public_view" && <Eye color="#10B981" size={13} />}
                {item.visibility === "public_drop" && <UploadCloud color="#818CF8" size={13} />}
                <Text className="text-xs text-[#818CF8]">
                  {item.visibility.replace("_", " ")} · {item.item_count} items (tap to switch)
                </Text>
              </Pressable>
            </View>
            <Pressable onPress={() => shareGroupLink(item)} className="bg-[#27272A] p-2.5 rounded-xl">
              <Share2 color="#FAFAFA" size={16} />
            </Pressable>
          </View>
        )}
      />
    </View>
  );
}
