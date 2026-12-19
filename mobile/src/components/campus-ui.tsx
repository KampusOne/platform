import { useRef, useState, type ReactNode } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { View, Text, Pressable, type TextInputProps } from "react-native";
import { SkeletonBlock } from "./skeleton";
import { Ionicons } from "@expo/vector-icons";
import { api, ApiError } from "@/src/lib/api";
import { useInk, type Glyph } from "./kira-design";

export const row = { flexDirection: "row", alignItems: "center", gap: 10 } as const;
export function useCampus() {
  const { t, d, clay, ink, pale, soft, muted, line } = useInk();
  const copy = { fontSize: 14, lineHeight: 21, fontFamily: t.font.body, color: ink };
  const label = { ...copy, fontFamily: t.font.semibold };
  const sub = { ...copy, fontSize: 12, lineHeight: 18, color: muted };
  const title = {
    fontFamily: t.font.displayStrong,
    fontSize: 22,
    lineHeight: 28,
    color: ink,
    letterSpacing: -0.45,
  };
  const card = {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: line,
    backgroundColor: t.surface,
    padding: 16,
    gap: 11,
  };
  return { t, d, ink, pale, clay, soft, muted, line, copy, sub, label, title, card };
}
export function Action({
  text,
  icon,
  onPress,
  disabled = false,
  variant = "solid",
  hint,
}: {
  text?: string;
  icon?: Glyph;
  onPress: () => void;
  disabled?: boolean;
  variant?: "solid" | "soft" | "link";
  hint?: string;
}) {
  const { clay, pale, ink, t } = useCampus();
  const color = variant === "solid" ? "white" : variant === "soft" ? ink : clay;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint || text}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...row,
        alignSelf: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: 44,
        minWidth: 44,
        paddingHorizontal: text ? (variant === "link" ? 4 : 15) : 0,
        borderRadius: 24,
        backgroundColor: variant === "solid" ? "#a54329" : variant === "soft" ? pale : "transparent",
        opacity: disabled ? 0.48 : pressed ? 0.68 : 1,
      })}
    >
      {icon && <Ionicons name={icon} size={text ? 17 : 21} color={color} />}
      {text && <Text style={{ fontFamily: t.font.semibold, color, fontSize: 13 }}>{text}</Text>}
    </Pressable>
  );
}
export function Field({ title, ...input }: { title: string } & TextInputProps) {
  const { sub, copy, line, muted, clay, t } = useCampus();
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 5 }}>
      <Text style={{ ...sub, fontFamily: t.font.semibold, color: focus ? clay : muted }}>{title}</Text>
      <TextInput
        accessibilityLabel={title}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        placeholderTextColor={muted}
        style={{
          ...copy,
          minHeight: input.multiline ? 78 : 46,
          textAlignVertical: input.multiline ? "top" : "center",
          backgroundColor: t.surface,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: focus ? clay : line,
          paddingVertical: 10,
          paddingHorizontal: 13,
        }}
        maxLength={120}
        {...input}
      />
    </View>
  );
}
export function Tabs({
  options,
  value,
  choose,
}: {
  options: string[];
  value: number;
  choose: (i: number) => void;
}) {
  const { line, t, ink, clay, muted } = useCampus();
  return (
    <View
      accessibilityRole="tablist"
      style={{ ...row, backgroundColor: line, borderRadius: 18, gap: 0, padding: 3 }}
    >
      {options.map((o, i) => (
        <Pressable
          key={o}
          accessibilityRole="tab"
          accessibilityState={{ selected: value === i }}
          onPress={() => choose(i)}
          style={{
            flex: 1,
            borderRadius: 15,
            minHeight: 44,
            justifyContent: "center",
            paddingHorizontal: 4,
            backgroundColor: value === i ? t.surface : "transparent",
          }}
        >
          <Text
            style={{
              fontFamily: value === i ? t.font.bold : t.font.medium,
              fontSize: 13,
              color: value === i ? clay : muted || ink,
              textAlign: "center",
            }}
          >
            {o}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Hint({ children, retry }: { children: ReactNode; retry?: () => void }) {
  const { sub, soft } = useCampus();
  return (
    <View
      style={{ ...row, paddingHorizontal: 13, paddingVertical: 9, borderRadius: 16, backgroundColor: soft }}
    >
      <Text accessibilityLiveRegion="polite" style={{ ...sub, flex: 1 }}>
        {children}
      </Text>
      {retry && <Action icon="refresh" variant="link" hint="Try again" onPress={retry} />}
    </View>
  );
}
export function useAction() {
  const [error, fail] = useState(""),
    [busy, wait] = useState(false),
    lock = useRef(false);

  async function run(fn: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    fail("");
    wait(true);
    try {
      await fn();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Please try again.");
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  const status = busy ? (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Working"
      style={{ paddingVertical: 12, gap: 8 }}
    >
      <SkeletonBlock width="62%" height={10} />
      <SkeletonBlock width="38%" height={8} />
    </View>
  ) : error ? (
    <Hint>{error}</Hint>
  ) : null;
  return { run, busy, error, fail, status };
}
export async function campus<T>(path: string, body?: object) {
  try {
    return await api<T>("/v1/campus/" + path, {
      cache: "no-store",
      ...(body ? { method: "POST", body: JSON.stringify(body), timeoutMs: 45000 } : {}),
    });
  } catch (e) {
    if (
      e instanceof ApiError &&
      e.status === 404 &&
      e.code === "NOT_FOUND" &&
      !/unavailable|invite|closed|not found on this campus/i.test(e.message)
    )
      throw Error("This service isn’t available on your campus yet. Try again later.");
    throw e;
  }
}
