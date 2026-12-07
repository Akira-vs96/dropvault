import React, { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { Inbox } from "lucide-react-native";
import { mobileApi, setTokens } from "@/lib/api";

export default function LoginScreen() {
  const router = useRouter();
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit() {
    setLoading(true);
    try {
      const res = isRegister
        ? await mobileApi.register(email.trim(), username.trim(), password)
        : await mobileApi.login(email.trim(), password);
      await setTokens(res.access_token, res.refresh_token);
      router.replace("/(tabs)");
    } catch (e) {
      Alert.alert("Auth Error", e instanceof Error ? e.message : "Failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <View className="flex-1 justify-center bg-[#09090B] px-6">
      <View className="items-center mb-8">
        <View className="h-14 w-14 rounded-2xl bg-[#6366F1] items-center justify-center mb-3">
          <Inbox color="#FFFFFF" size={28} />
        </View>
        <Text className="text-2xl font-bold text-[#FAFAFA]">DropVault</Text>
        <Text className="text-xs text-[#A1A1AA] mt-1">Instant sync across Desktop, iPhone & Android</Text>
      </View>

      <View className="space-y-3 bg-[#18181B] border border-[#27272A] rounded-2xl p-5">
        <TextInput
          value={email}
          onChangeText={setEmail}
          placeholder={isRegister ? "Email" : "Email or Username"}
          placeholderTextColor="#71717A"
          autoCapitalize="none"
          className="bg-[#09090B] border border-[#27272A] rounded-xl px-4 py-3 text-white text-sm mb-3"
        />
        {isRegister && (
          <TextInput
            value={username}
            onChangeText={setUsername}
            placeholder="Username"
            placeholderTextColor="#71717A"
            autoCapitalize="none"
            className="bg-[#09090B] border border-[#27272A] rounded-xl px-4 py-3 text-white text-sm mb-3"
          />
        )}
        <TextInput
          value={password}
          onChangeText={setPassword}
          placeholder="Password"
          placeholderTextColor="#71717A"
          secureTextEntry
          className="bg-[#09090B] border border-[#27272A] rounded-xl px-4 py-3 text-white text-sm mb-4"
        />

        <Pressable
          onPress={submit}
          disabled={loading}
          className="bg-[#6366F1] rounded-xl py-3.5 items-center"
        >
          {loading ? (
            <ActivityIndicator color="#FFF" />
          ) : (
            <Text className="text-white font-semibold text-sm">{isRegister ? "Create Account" : "Sign In"}</Text>
          )}
        </Pressable>

        <Pressable onPress={() => setIsRegister(!isRegister)} className="pt-3 items-center">
          <Text className="text-xs text-[#818CF8]">
            {isRegister ? "Already have an account? Sign In" : "Need an account? Create Vault"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
