import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { Keyboard, LayoutAnimation, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAppearance } from "@/src/lib/appearance";
import { useReducedMotionPreference } from "./product-ui";
import { KeyboardScrollView, useKeyboardViewport } from "./keyboard-viewport";
import { SlideIn } from "./slide-in";

type Icon = keyof typeof Ionicons.glyphMap;
const destinations = [
  ["Home", "home-outline", "/"],
  ["Feed", "newspaper-outline", "/feed"],
  ["Map", "map-outline", "/map"],
  ["Profile", "person", "/profile"],
] as const;

export function SettingsPage({
  title,
  children,
  query,
  onSearch,
  footer = true,
}: {
  title: string;
  children: ReactNode;
  query?: string;
  onSearch?: (value: string) => void;
  footer?: boolean;
}) {
  const editor=useRef<TextInput>(null);
  const { theme, isDark } = useAppearance();
  const reduced = useReducedMotionPreference();
  const { keyboardVisible } = useKeyboardViewport();
  const back = () => {
    Keyboard.dismiss();
    if (query && onSearch) onSearch("");
    else if (router.canGoBack()) router.back();
    else router.replace("/profile");
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: isDark ? "#000" : "#FFF" }} edges={["top", "bottom"]}>
      <View style={s.page}>
        <View style={s.header}>
          <Pressable accessibilityLabel="Go back" accessibilityRole="button" style={s.back} onPress={back}>
            <Ionicons name="arrow-back" size={23} color={theme.text} />
          </Pressable>
          {onSearch ? (
            <Pressable accessible={false} onPress={()=>editor.current?.focus()} style={[s.search, { backgroundColor: isDark ? "#1F1D1B" : "#F2F3F4" }]}>
              <Ionicons name="search-outline" size={21} color={theme.textMuted} />
              <TextInput ref={editor}
                accessibilityLabel="Search settings"
                style={{
                  flex: 1,
                  color: theme.text,
                  fontSize: 14,
                  fontFamily: theme.font.medium,
                  paddingVertical: 9,
                }}
                placeholderTextColor={theme.textMuted}
                placeholder="Search settings"
                returnKeyType="search"
                autoCorrect={false}
                autoCapitalize="none"
                value={query ?? ""}
                onChangeText={onSearch}
              />
              {!!query && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  hitSlop={10}
                  onPress={() => onSearch("")}
                >
                  <Ionicons name="close-circle" size={19} color={theme.textMuted} />
                </Pressable>
              )}
            </Pressable>
          ) : (
            <Text
              accessibilityRole="header"
              style={{
                flex: 1,
                fontFamily: theme.font.bold,
                color: theme.text,
                fontSize: 17,
                letterSpacing: -0.4,
              }}
            >
              {title}
            </Text>
          )}
        </View>
        <KeyboardScrollView
          key={title}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 21, paddingBottom: 30, paddingTop: 8 }}
        >
          <SlideIn from={10} reduced={reduced}>
            {children}
          </SlideIn>
        </KeyboardScrollView>
        {footer && !keyboardVisible && (
          <View style={[s.footer, { borderColor: theme.border }]}>
            {destinations.map(([name, icon, path]) => (
              <Pressable
                key={path}
                accessibilityRole="button"
                accessibilityLabel={name}
                style={({ pressed }) => [s.nav, pressed && { opacity: 0.55 }]}
                onPress={() => {
                  Keyboard.dismiss();
                  router.dismissTo(path);
                }}
              >
                <Ionicons name={icon} size={23} color={path === "/profile" ? theme.accentText : theme.text} />
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

export function SettingRow({
  title,
  icon,
  detail,
  value,
  onPress,
  trailing,
  danger,
  expanded,
  disabled,
}: {
  title: string;
  icon?: Icon;
  detail?: string | undefined;
  value?: string | undefined;
  onPress?: () => void;
  trailing?: ReactNode;
  danger?: boolean;
  expanded?: boolean;
  disabled?: boolean;
}) {
  const { theme } = useAppearance();
  const color = danger ? theme.error : theme.text;
  const contents = (
    <>
      {icon && <Ionicons name={icon} size={21} color={color} />}
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text
          style={{ color, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20, letterSpacing: -0.15 }}
        >
          {title}
        </Text>
        {!!detail && (
          <Text style={{ fontFamily: theme.font.body, color: theme.textMuted, fontSize: 12, lineHeight: 17 }}>
            {detail}
          </Text>
        )}
      </View>
      {!!value && (
        <Text
          selectable={!onPress}
          style={{
            maxWidth: "49%",
            textAlign: "right",
            fontFamily: theme.font.body,
            color: theme.textMuted,
            fontSize: 13,
            lineHeight: 18,
          }}
        >
          {value}
        </Text>
      )}
      {trailing ??
        (onPress && (
          <Ionicons
            name={expanded === undefined ? "chevron-forward" : expanded ? "chevron-up" : "chevron-down"}
            size={17}
            color={theme.textFaint}
          />
        ))}
    </>
  );
  if (!onPress) return <View style={s.row}>{contents}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, value, detail].filter(Boolean).join(", ")}
      accessibilityState={{ ...(expanded !== undefined ? { expanded } : {}), disabled: !!disabled }}
      disabled={!!disabled}
      onPress={onPress}
      style={({ pressed }) => [s.row, { opacity: pressed || disabled ? 0.55 : 1 }]}
    >
      {contents}
    </Pressable>
  );
}

export function SettingDivider() {
  const { theme } = useAppearance();
  return (
    <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.border, marginVertical: 8 }} />
  );
}
export function SettingNote({ children, error = false }: { children: ReactNode; error?: boolean }) {
  const { theme } = useAppearance();
  return (
    <Text
      selectable
      accessibilityLiveRegion={error ? "polite" : "none"}
      style={{
        color: error ? theme.error : theme.textMuted,
        fontFamily: theme.font.body,
        fontSize: 13,
        lineHeight: 20,
        paddingVertical: 10,
      }}
    >
      {children}
    </Text>
  );
}
export function Disclosure({ title, icon, children }: { title: string; icon?: Icon; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const reduced = useReducedMotionPreference();
  return (
    <>
      <SettingRow
        title={title}
        {...(icon ? { icon } : {})}
        expanded={expanded}
        onPress={() => {
          if (!reduced) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setExpanded((v) => !v);
        }}
      />
      {expanded && <View style={{ paddingBottom: 18 }}>{children}</View>}
    </>
  );
}
const s = StyleSheet.create({
  page: { flex: 1, width: "100%", alignSelf: "center", maxWidth: 590 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 60,
    paddingLeft: 4,
    paddingRight: 20,
    gap: 5,
  },
  back: { width: 49, height: 48, alignItems: "center", justifyContent: "center" },
  search: {
    flex: 1,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 24,
    gap: 10,
    minHeight: 44,
  },
  row: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 15, paddingVertical: 12 },
  footer: { alignSelf: "center", width: "84%", maxWidth:376, flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth },
  nav: { flex: 1, minHeight: 56, alignItems: "center", justifyContent: "center" },
});
