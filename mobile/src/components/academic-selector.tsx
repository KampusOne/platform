import { KeyboardModal as Modal } from "./keyboard-viewport";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  FlatList,
  findNodeHandle,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AuthField } from "./auth-ui";
import { useReducedMotionPreference } from "./visual-system";
import { api } from "@/src/lib/api";
import type { AcademicItem as Item, Catalog } from "@/src/lib/student-setup";
import { readCache, writeCache } from "@/src/lib/device-cache";

// Start one catalog read at screen mount. Every faculty, department and programme
// choice after that is a local filter, even on a slow connection.
export function useAcademicDirectory(enabled = true) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(enabled),
    [error, setError] = useState("");
  const [reload, retry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true,
      fresh = false;
    setLoading(true);
    setError("");
    const key = "academic-catalog.directory";
    const usable = (value: Catalog | null | undefined) =>
      value?.universities?.length &&
      Array.isArray(value.faculties) &&
      Array.isArray(value.departments) &&
      Array.isArray(value.courses);
    void readCache<Catalog>(key)
      .then((cached) => {
        if (active && !fresh && cached && usable(cached)) {
          setCatalog(cached);
          setLoading(false);
        }
      })
      .catch(() => {});
    void api<Catalog>("/v1/student/catalog", reload ? { cache: "reload" } : {})
      .then((data) => {
        if (!active) return;
        if (!usable(data)) throw Error("Directory unavailable");
        fresh = true;
        setCatalog(data);
        void writeCache(key, data, 30 * 86400_000).catch(() => {});
      })
      .catch(() => {
        if (active) setError("Could not refresh the school directory.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [enabled, reload]);
  return { catalog, loading, error, retry: () => retry((current) => current + 1) };
}
const DEEP_TERRACOTTA = "#A8462E";
export function Selector({
  label,
  items,
  selected,
  onSelect,
  disabled = false,
  optional = false,
}: {
  label: string;
  items: Item[];
  selected: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
  optional?: boolean;
}) {
  const { theme, styles } = useThemeStyles(createStyles);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const modalHeadingRef = useRef<View>(null);
  const reducedMotion = useReducedMotionPreference();
  const activeItem = items.find((item) => item.id === selected);
  const filteredItems = useMemo(() => {
    const normalize = (text: string) =>
      text
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
    const words = normalize(query).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return items;
    return items.filter((item) => {
      const text = normalize(
        `${item.code ?? ""} ${item.slug ?? ""} ${item.name} ${(item.aliases || []).join(" ")}`,
      );
      return words.every((word) => text.includes(word));
    });
  }, [items, query]);
  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
  }, []);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      if (Platform.OS === "web") {
        modalHeadingRef.current?.focus();
        return;
      }
      const node = findNodeHandle(modalHeadingRef.current);
      if (node !== null) AccessibilityInfo.setAccessibilityFocus(node);
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <>
      <View style={styles.selectorGroup}>
        <Text style={styles.fieldLabel}>
          {label}
          {optional ? <Text style={styles.optional}> · Optional</Text> : null}
        </Text>
        <Pressable
          accessibilityLabel={`${label}: ${activeItem?.name ?? "not selected"}`}
          accessibilityRole="button"
          accessibilityState={{
            disabled: disabled || !items.length,
            expanded: open,
          }}
          disabled={disabled || !items.length}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [
            styles.selector,
            (disabled || !items.length) && styles.selectorDisabled,
            pressed && styles.selectorPressed,
          ]}
        >
          <View style={styles.selectorCopy}>
            <Text numberOfLines={2} style={[styles.selectorValue, !activeItem && styles.selectorPlaceholder]}>
              {activeItem
                ? `${activeItem.code ? `${activeItem.code} · ` : ""}${activeItem.name}`
                : `Select ${label.toLowerCase()}`}
            </Text>
          </View>
          <Ionicons color={theme.textMuted} name="chevron-down" size={19} />
        </Pressable>
      </View>

      <Modal
        animationType={reducedMotion ? "none" : "slide"}
        onRequestClose={close}
        statusBarTranslucent
        transparent
        visible={open}
      >
        <View style={styles.modalBackdrop}>
          <SafeAreaView
            accessibilityViewIsModal
            edges={["bottom"]}
            onAccessibilityEscape={close}
            style={styles.sheet}
          >
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={styles.sheetHandle}
            />
            <View style={styles.sheetHeader}>
              <View
                accessible
                accessibilityLabel={`Select ${label.toLowerCase()}`}
                accessibilityRole="header"
                style={{ flex: 1 }}
                tabIndex={-1}
                ref={modalHeadingRef}
              >
                <Text style={styles.sheetEyebrow}>ACADEMIC PROFILE</Text>
                <Text style={styles.sheetTitle}>Select {label.toLowerCase()}</Text>
              </View>
              <Pressable
                accessibilityLabel={`Close ${label.toLowerCase()} choices`}
                accessibilityRole="button"
                onPress={close}
                style={({ pressed }) => [styles.close, pressed && styles.closePressed]}
              >
                <Ionicons color={theme.text} name="close" size={23} />
              </Pressable>
            </View>
            <AuthField
              autoCapitalize="none"
              autoCorrect={false}
              hideLabel
              icon="search-outline"
              label={`Search ${label.toLowerCase()}`}
              onChangeText={setQuery}
              placeholder={`Search ${label.toLowerCase()}`}
              value={query}
            />
            <FlatList
              contentContainerStyle={styles.optionList}
              data={filteredItems}
              style={styles.optionListViewport}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(item) => item.id}
              ListEmptyComponent={
                <Text style={styles.noOptions}>No matching option. Try another search.</Text>
              }
              renderItem={({ item }) => {
                const checked = item.id === selected;
                return (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked }}
                    onPress={() => {
                      onSelect(item.id);
                      close();
                    }}
                    style={({ pressed }) => [
                      styles.option,
                      checked && styles.optionSelected,
                      pressed && styles.optionPressed,
                    ]}
                  >
                    <Text style={[styles.optionText, checked && styles.optionTextSelected]}>
                      {item.code ? `${item.code} · ` : ""}
                      {item.name}
                    </Text>
                    {checked ? <Ionicons color={DEEP_TERRACOTTA} name="checkmark-circle" size={21} /> : null}
                  </Pressable>
                );
              }}
              showsVerticalScrollIndicator={false}
            />
          </SafeAreaView>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    selectorGroup: {
      marginBottom: 15,
    },
    fieldLabel: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 13,
      marginBottom: 7,
    },
    optional: {
      color: theme.textSubtle,
      fontFamily: theme.font.body,
      fontSize: 11.5,
    },
    selector: {
      alignItems: "center",
      backgroundColor: theme.surface,
      borderColor: theme.border,
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: "row",
      minHeight: 56,
      paddingHorizontal: 15,
    },
    selectorDisabled: {
      backgroundColor: theme.surfaceMuted,
      borderColor: theme.border,
      opacity: 0.64,
    },
    selectorPressed: {
      backgroundColor: theme.surfaceSoft,
    },
    selectorCopy: {
      flex: 1,
      paddingRight: 10,
    },
    selectorValue: {
      color: theme.text,
      fontFamily: theme.font.medium,
      fontSize: 14,
    },
    selectorPlaceholder: {
      color: theme.textSubtle,
      fontFamily: theme.font.body,
    },
    modalBackdrop: {
      backgroundColor: "rgba(41,35,31,0.42)",
      flex: 1,
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: theme.canvas,
      borderTopLeftRadius: 26,
      borderTopRightRadius: 26,
      maxHeight: "82%",
      paddingHorizontal: 22,
      paddingTop: 10,
    },
    sheetHandle: {
      alignSelf: "center",
      backgroundColor: "#CFC3BB",
      borderRadius: 2,
      height: 4,
      marginBottom: 14,
      width: 40,
    },
    sheetHeader: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 18,
    },
    sheetEyebrow: {
      color: DEEP_TERRACOTTA,
      fontFamily: theme.font.bold,
      fontSize: 9,
      letterSpacing: 1.1,
    },
    sheetTitle: {
      color: theme.text,
      fontFamily: theme.font.display,
      fontSize: 22,
      marginTop: 3,
    },
    close: {
      alignItems: "center",
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    closePressed: {
      opacity: 0.55,
    },
    optionList: {
      paddingBottom: 24,
    },
    optionListViewport: {
      flexGrow: 0,
      maxHeight: 420,
    },
    option: {
      alignItems: "center",
      borderBottomColor: theme.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      minHeight: 58,
      paddingHorizontal: 4,
      paddingVertical: 10,
    },
    optionSelected: {
      borderBottomColor: theme.clay,
    },
    optionPressed: {
      backgroundColor: theme.surfaceSoft,
    },
    optionText: {
      color: theme.text,
      flex: 1,
      fontFamily: theme.font.body,
      fontSize: 14,
      lineHeight: 20,
      paddingRight: 12,
    },
    optionTextSelected: {
      color: DEEP_TERRACOTTA,
      fontFamily: theme.font.semibold,
    },
    noOptions: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 13,
      lineHeight: 20,
      paddingVertical: 32,
      textAlign: "center",
    },
  });
