import { SyncStatus } from "./sync-status";
import { KeyboardScrollView as ScrollView } from '@/src/components/keyboard-viewport';
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { Ionicons } from "@expo/vector-icons";
import { router, usePathname } from "expo-router";
import { useState, type ReactNode } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  type TextInputProps,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { theme } from "@/src/theme";
import { analyticsScreenName, trackUiInteraction } from "@/src/lib/analytics";
import {useScrollAnalytics}from'@/src/lib/scroll-analytics';
export function ToolPage({
  title,
  children,
  action,
  refreshing = false,
  onRefresh,
  onBack,
  syncPath,
  status,
  footer,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  onBack?: () => void;
  syncPath?: string;
  status?: ReactNode;
  footer?: ReactNode;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const pathname = usePathname();
  const scrollAnalytics=useScrollAnalytics(pathname);
  const { width } = useWindowDimensions();
  const compactPhone = width < 400;

  // Use the containing viewport, not a possibly stale window-width measurement.
  // Both scroll viewport and content need a definite width on React Native Web.
  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.safe}
      >
      {status?<View style={{width:"100%",maxWidth:540,alignSelf:"center",paddingHorizontal:compactPhone?14:24}}>{status}</View>:null}
      <ScrollView
        onScroll={scrollAnalytics}
        scrollEventThrottle={250}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          compactPhone && styles.contentCompact,
          footer ? { paddingBottom: 24 } : undefined,
        ]}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={Boolean(onRefresh)}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={theme.deepBrand}
              colors={[theme.deepBrand]}
              progressBackgroundColor={theme.surface}
            />
          ) : undefined
        }
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            onPress={() => {
              trackUiInteraction("navigate_back", {
                screen: analyticsScreenName(pathname),
                component: "tool_header",
              });
              if (onBack) onBack();
              else router.canGoBack() ? router.back() : router.replace("/(tabs)");
            }}
            style={styles.icon}
          >
            <Ionicons name="arrow-back" size={24} color={theme.text} />
          </Pressable>
          <Text
            android_hyphenationFrequency="none"
            style={styles.title}
            textBreakStrategy="simple"
          >
            {title}
          </Text>
          {action}
        </View>
        {syncPath ? <SyncStatus path={syncPath}/> : null}
        {children}
      </ScrollView>
      {footer ? <View style={[styles.footer, { paddingHorizontal: compactPhone ? 14 : 20 }]}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
export function ToolField({
  label, choices,
  ...props
}: TextInputProps & { label: string; choices?:readonly string[] }) {
  const { theme, styles } = useThemeStyles(createStyles);
  const [open,setOpen]=useState(false);
  if(choices)return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{expanded:open}} disabled={props.editable===false} onPress={()=>setOpen(!open)} style={[styles.input,{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}]}>
      <Text style={{fontFamily:theme.font.semibold,color:theme.text}}>{props.value?props.value+" level":"Select your level"}</Text>
      <Ionicons name={open?"chevron-up":"chevron-down"} color={theme.brand} size={18}/>
    </Pressable>
    {open&&<View style={{flexDirection:"row",flexWrap:"wrap",gap:6,paddingVertical:8}}>{choices.map(value=>
      <Pressable key={value} accessibilityRole="radio" accessibilityState={{checked:props.value===value}} disabled={props.editable===false} onPress={()=>{props.onChangeText?.(value);setOpen(false)}} style={{borderRadius:14,minHeight:44,justifyContent:"center",paddingHorizontal:15,backgroundColor:props.value===value?theme.brand:theme.surfaceMuted}}>
        <Text style={{fontFamily:theme.font.semibold,color:props.value===value?"white":theme.text}}>{value}</Text>
      </Pressable>)}</View>}
  </View>;
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.textMuted}
        selectionColor={theme.brand}
        {...props}
        style={[
          styles.input,
          props.multiline && { minHeight: 100, textAlignVertical: "top" },
          props.style,
        ]}
      />
    </View>
  );
}
export function ToolButton({
  label,
  onPress,
  disabled = false,
  secondary = false,
  analyticsAction = "button_press",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  analyticsAction?: string;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const pathname = usePathname();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        trackUiInteraction(analyticsAction, {
          screen: analyticsScreenName(pathname),
          component: "tool_button",
        });
        onPress();
      }}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.secondary,
        (pressed || disabled) && { opacity: 0.55 },
      ]}
    >
      <Text
        style={[styles.buttonText, secondary && { color: theme.accentText }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function ToolRow({
  title,
  detail,
  icon,
  leading,
  onPress,
  trailing,
  analyticsAction = "row_press",
}: {
  title: string;
  detail?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  leading?: ReactNode;
  onPress?: () => void;
  trailing?: ReactNode;
  analyticsAction?: string;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const pathname = usePathname();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      onPress={
        onPress
          ? () => {
              trackUiInteraction(analyticsAction, {
                screen: analyticsScreenName(pathname),
                component: "tool_row",
              });
              onPress();
            }
          : undefined
      }
      style={styles.row}
    >
      {leading ?? (icon ? <Ionicons name={icon} color={theme.accentText} size={22} /> : null)}
      <View style={styles.rowCopy}>
        <Text
          android_hyphenationFrequency="none"
          style={styles.rowTitle}
          textBreakStrategy="simple"
        >
          {title}
        </Text>
        {detail ? (
          <Text
            android_hyphenationFrequency="none"
            style={styles.detail}
            textBreakStrategy="simple"
          >
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing ??
        (onPress ? (
          <Ionicons name="chevron-forward" color={theme.textMuted} size={18} />
        ) : null)}
    </Pressable>
  );
}
export const toolStyles = StyleSheet.create({
  section: { marginTop: 24, gap: 12 },
  heading: { fontFamily: theme.font.display, fontSize: 21, color: theme.text },
  body: {
    fontFamily: theme.font.body,
    fontSize: 14,
    lineHeight: 23,
    color: theme.textMuted,
  },
});
const createStyles = (theme: Theme) =>
  StyleSheet.create({
    safe: { backgroundColor: theme.canvas, flex: 1, width: "100%", minWidth: 0 },
    scroll: { flex: 1, width: "100%", alignSelf: "stretch" },
    footer: {
      width: "100%",
      maxWidth: 540,
      alignSelf: "center",
      backgroundColor: theme.canvas,
      borderTopWidth: 1,
      borderTopColor: theme.border,
      paddingVertical: 10,
    },
    content: {
      width: "100%",
      maxWidth: 540,
      alignSelf: "center",
      alignItems: "stretch",
      paddingBottom: 118,
      paddingHorizontal: 20,
    },
    contentCompact: { paddingHorizontal: 14 },
    header: {
      flexDirection: "row",
      alignItems: "center",
      width: "100%",
      minWidth: 0,
      gap: 8,
      marginBottom: 24,
    },
    icon: { width: 44, height: 44, justifyContent: "center", flexShrink: 0 },
    title: {
      fontFamily: theme.font.displayStrong,
      fontSize: 25,
      color: theme.text,
      flex: 1,
      minWidth: 0,
    },
    field: { gap: 8, marginBottom: 18 },
    label: { fontFamily: theme.font.medium, fontSize: 13, color: theme.text },
    input: {
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      borderRadius: 12,
      minHeight: 50,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: theme.text,
      fontFamily: theme.font.body,
      fontSize: 15,
    },
    button: {
      minHeight: 50,
      backgroundColor: theme.deepBrand,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 14,
      paddingHorizontal: 18,
      marginVertical: 6,
    },
    secondary: { backgroundColor: theme.surfaceMuted },
    buttonText: {
      color: "#fff",
      fontFamily: theme.font.semibold,
      fontSize: 14,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingVertical: 18,
      borderBottomWidth: 1,
      borderColor: theme.border,
      minHeight: 64,
    },
    rowCopy: { flex: 1, minWidth: 0 },
    rowTitle: {
      fontFamily: theme.font.semibold,
      fontSize: 15,
      color: theme.text,
    },
    detail: {
      fontFamily: theme.font.body,
      fontSize: 12,
      lineHeight: 19,
      color: theme.textMuted,
      marginTop: 4,
    },
  });
const styles = createStyles(theme);
