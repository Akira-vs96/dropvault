import React, { useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { ClipboardPaste, FileUp, Image as ImageIcon, Send, X } from "lucide-react-native";
import { mobileApi } from "@/lib/api";

interface StagedAsset {
  uri: string;
  name: string;
  mime: string;
  size: number;
}

export default function DropScreen() {
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [expiresIn, setExpiresIn] = useState<number | null>(null);
  const [pendingAsset, setPendingAsset] = useState<StagedAsset | null>(null);
  const [busy, setBusy] = useState(false);

  const expOptions: Array<{ label: string; mins: number | null }> = [
    { label: "Forever", mins: null },
    { label: "15m", mins: 15 },
    { label: "1h", mins: 60 },
    { label: "24h", mins: 1440 },
    { label: "7d", mins: 10080 },
  ];

  async function pasteClipboard() {
    const val = await Clipboard.getStringAsync();
    if (val) setText(val);
    else Alert.alert("Clipboard", "Clipboard is empty");
  }

  async function submitDrop() {
    const trimmed = text.trim();
    if (!trimmed && !pendingAsset) return;
    setBusy(true);
    try {
      if (pendingAsset) {
        const presign = await mobileApi.presignUpload(pendingAsset.name, pendingAsset.mime, pendingAsset.size);
        if (!presign.upload_url.includes("storage.local.dropvault")) {
          const blobResp = await fetch(pendingAsset.uri);
          const blob = await blobResp.blob();
          const putRes = await fetch(presign.upload_url, {
            method: "PUT",
            headers: { "Content-Type": pendingAsset.mime },
            body: blob,
          });
          if (!putRes.ok) throw new Error(`Upload failed (${putRes.status})`);
        }
        await mobileApi.createItem({
          type: "file",
          title: title.trim() || pendingAsset.name,
          content: trimmed || null,
          file_key: presign.file_key,
          file_name: pendingAsset.name,
          file_mime: pendingAsset.mime,
          file_size: pendingAsset.size,
          expires_in_minutes: expiresIn,
        });
        setPendingAsset(null);
        setTitle("");
        setText("");
        Alert.alert("Dropped!", `${pendingAsset.name} synced to DropVault`);
      } else {
        const isUrl = /^https?:\/\/\S+$/i.test(trimmed);
        await mobileApi.createItem({
          type: isUrl ? "link" : "text",
          title: title.trim() || null,
          content: trimmed,
          expires_in_minutes: expiresIn,
        });
        setText("");
        setTitle("");
        Alert.alert("Dropped!", isUrl ? "Link saved" : "Note saved");
      }
    } catch (e) {
      Alert.alert("Error", e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function pickPhoto() {
    const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.9 });
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    setPendingAsset({
      uri: a.uri,
      name: a.fileName || `photo_${Date.now()}.jpg`,
      mime: a.mimeType || "image/jpeg",
      size: a.fileSize || 102400,
    });
  }

  async function pickFile() {
    const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    setPendingAsset({
      uri: a.uri,
      name: a.name,
      mime: a.mimeType || "application/octet-stream",
      size: a.size || 1024,
    });
  }

  return (
    <ScrollView className="flex-1 bg-[#09090B] pt-14 px-4">
      <Text className="text-2xl font-bold text-[#FAFAFA]">Quick Drop</Text>
      <Text className="text-xs text-[#A1A1AA] mb-5">Title, caption & timer work for files, photos, links & text</Text>

      <View className="bg-[#18181B] border border-[#27272A] rounded-2xl p-4 mb-4">
        {pendingAsset && (
          <View className="flex-row items-center justify-between bg-[#6366F1]/15 border border-[#6366F1]/40 rounded-xl px-3 py-2 mb-3">
            <Text className="text-xs text-[#FAFAFA] flex-1 mr-2" numberOfLines={1}>
              {pendingAsset.name}
            </Text>
            <Pressable onPress={() => setPendingAsset(null)}>
              <X color="#A1A1AA" size={16} />
            </Pressable>
          </View>
        )}

        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Title / Topic (what is this file or note about?)..."
          placeholderTextColor="#71717A"
          className="bg-[#09090B] border border-[#27272A] rounded-xl px-3 py-2.5 text-white text-xs mb-3"
        />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={pendingAsset ? "Optional description for this file/photo..." : "Write text, code, or https:// link..."}
          placeholderTextColor="#71717A"
          multiline
          numberOfLines={4}
          textAlignVertical="top"
          className="bg-[#09090B] border border-[#27272A] rounded-xl p-3 text-white text-sm min-h-[110px] mb-3"
        />

        <View className="flex-row gap-1.5 mb-3">
          {expOptions.map((opt) => (
            <Pressable
              key={opt.label}
              onPress={() => setExpiresIn(opt.mins)}
              className={`flex-1 rounded-lg py-1.5 items-center border ${
                expiresIn === opt.mins ? "border-[#6366F1] bg-[#6366F1]/20" : "border-[#27272A] bg-[#09090B]"
              }`}
            >
              <Text className="text-[11px] text-[#FAFAFA] font-medium">{opt.label}</Text>
            </Pressable>
          ))}
        </View>

        <View className="flex-row gap-2">
          <Pressable
            onPress={pasteClipboard}
            className="flex-1 flex-row items-center justify-center gap-2 bg-[#27272A] rounded-xl py-3"
          >
            <ClipboardPaste color="#FAFAFA" size={16} />
            <Text className="text-white text-xs font-medium">Paste</Text>
          </Pressable>
          <Pressable
            onPress={submitDrop}
            disabled={busy || (!text.trim() && !pendingAsset)}
            className="flex-1 flex-row items-center justify-center gap-2 bg-[#6366F1] rounded-xl py-3"
          >
            {busy ? <ActivityIndicator color="#FFF" /> : <Send color="#FFF" size={16} />}
            <Text className="text-white text-xs font-semibold">Drop</Text>
          </Pressable>
        </View>
      </View>

      <View className="flex-row gap-3">
        <Pressable
          onPress={pickPhoto}
          disabled={busy}
          className="flex-1 bg-[#18181B] border border-[#27272A] rounded-2xl p-4 items-center"
        >
          <ImageIcon color="#818CF8" size={24} />
          <Text className="text-white text-xs font-medium mt-2">Pick Photo</Text>
        </Pressable>
        <Pressable
          onPress={pickFile}
          disabled={busy}
          className="flex-1 bg-[#18181B] border border-[#27272A] rounded-2xl p-4 items-center"
        >
          <FileUp color="#10B981" size={24} />
          <Text className="text-white text-xs font-medium mt-2">Pick File</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
