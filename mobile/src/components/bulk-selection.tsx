import { useCallback, useRef, useState } from "react";
import { BackHandler, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAppearance } from "@/src/lib/appearance";
import * as Haptics from "@/src/lib/haptics";
import { HeaderMenu } from "./header-menu";
import { useReducedMotionPreference } from "./visual-system";

export function useBulkSelection(
  ids: string[],
  remove: (ids: string[]) => Promise<void>,
  noun: string,
  linkedIds?: (id: string) => string[],
) {
  const [active, setActive] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const deleting = useRef(false);
  const available = new Set(ids);
  const valid = busy ? selected : selected.filter((id) => available.has(id));
  const checked = new Set(valid);

  const cancel = useCallback(() => {
    if (deleting.current) return;
    setActive(false);
    setSelected([]);
    setConfirm(false);
    setError("");
  }, []);

  function groupFor(id: string) {
    return linkedIds ? linkedIds(id).filter((key) => available.has(key)) : [id];
  }

  function toggle(id: string) {
    if (deleting.current || confirm || !available.has(id)) return;
    void Haptics.selectionAsync();
    const group = new Set(groupFor(id));
    setSelected((rows) =>
      rows.includes(id) ? rows.filter((row) => !group.has(row)) : [...new Set([...rows, ...group])],
    );
  }

  return {
    active,
    selected: valid,
    checked,
    confirm,
    busy,
    error,
    noun,
    cancel,
    toggle,
    open() {
      setActive(true);
      setError("");
    },
    start(id: string) {
      if (deleting.current || confirm || !available.has(id)) return;
      if (active) return toggle(id);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setActive(true);
      setSelected(groupFor(id));
      setError("");
    },
    selectAll() {
      if (deleting.current || confirm) return;
      void Haptics.selectionAsync();
      setSelected(valid.length === available.size ? [] : [...available]);
    },
    requestDeleteOne(id: string) {
      if (deleting.current || confirm || !available.has(id)) return;
      setActive(true);
      setSelected([id]);
      setError("");
      setConfirm(true);
    },
    requestDelete() {
      if (valid.length && !deleting.current) {
        setError("");
        setConfirm(true);
      }
    },
    dismissConfirm() {
      if (!deleting.current) setConfirm(false);
    },
    async deleteSelected() {
      if (!confirm || !valid.length || deleting.current) return;
      deleting.current = true;
      setBusy(true);
      setError("");
      try {
        await remove(valid);
        setActive(false);
        setSelected([]);
        setConfirm(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not remove these records. Try again.");
      } finally {
        deleting.current = false;
        setBusy(false);
      }
    },
  };
}

export type BulkSelectionState = ReturnType<typeof useBulkSelection>;
type BulkProps = {
  selection: BulkSelectionState;
  count: number;
  description?: string | undefined;
};

export function BulkMenu({
  selection,
  disabled = false,
}: {
  selection: BulkSelectionState;
  disabled?: boolean;
}) {
  const { theme } = useAppearance();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={selection.active ? "Cancel selection" : "Manage " + selection.noun}
      disabled={disabled || selection.busy}
      onPress={selection.active ? selection.cancel : selection.open}
      style={({ pressed }) => [styles.icon, (disabled || pressed || selection.busy) && styles.dim]}
    >
      <Ionicons
        name={selection.active ? "close-outline" : "ellipsis-horizontal"}
        size={23}
        color={theme.text}
      />
    </Pressable>
  );
}

// Use the mark alone when the whole row is already a checkbox.
export function SelectionMark({ selection, id }: { selection: BulkSelectionState; id: string }) {
  const { theme } = useAppearance();
  return (
    <Ionicons
      name={selection.checked.has(id) ? "checkbox" : "square-outline"}
      size={23}
      color={theme.accentText}
    />
  );
}

export function SelectionCheckbox({ selection, id }: { selection: BulkSelectionState; id: string }) {
  if (!selection.active) return null;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selection.checked.has(id), disabled: selection.busy }}
      accessibilityLabel={"Select " + selection.noun}
      disabled={selection.busy}
      onPress={(event) => {
        event.stopPropagation();
        selection.toggle(id);
      }}
      style={styles.icon}
    >
      <SelectionMark selection={selection} id={id} />
    </Pressable>
  );
}

export function BulkConfirmation({
  selection,
  description,
  confirmLabel = "Delete",
}: Omit<BulkProps, "count"> & { confirmLabel?: string }) {
  const { theme } = useAppearance();
  const reduced = useReducedMotionPreference();
  const n = selection.selected.length;
  const singular = selection.noun === "classes" ? "class" : selection.noun.replace(/s$/, "");
  const noun = n === 1 ? singular : selection.noun;
  return (
    <Modal
      visible={selection.confirm}
      transparent
      animationType={reduced ? "none" : "fade"}
      onRequestClose={selection.dismissConfirm}
    >
      <View style={styles.overlay} onAccessibilityEscape={selection.dismissConfirm}>
        <View accessibilityViewIsModal style={[styles.dialog, { backgroundColor: theme.surface }]}>
          <ScrollView contentContainerStyle={{ gap: 12 }}>
            <Text style={{ fontFamily: theme.font.displayStrong, color: theme.text, fontSize: 21 }}>
              Delete {n} {noun}?
            </Text>
            <Text style={{ fontFamily: theme.font.body, color: theme.textMuted, lineHeight: 22 }}>
              {description ?? "These records will be removed from your account. This cannot be undone."}
            </Text>
            {!!selection.error && (
              <Text accessibilityRole="alert" style={{ fontFamily: theme.font.body, color: theme.error }}>
                {selection.error}
              </Text>
            )}
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                disabled={selection.busy}
                onPress={selection.dismissConfirm}
                style={styles.action}
              >
                <Text style={{ fontFamily: theme.font.semibold, color: theme.text }}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: selection.busy || !n, busy: selection.busy }}
                disabled={selection.busy || !n}
                onPress={() => void selection.deleteSelected()}
                style={[styles.action, (selection.busy || !n) && styles.dim]}
              >
                <Text style={{ fontFamily: theme.font.semibold, color: theme.error }}>
                  {selection.busy ? "Deleting…" : confirmLabel}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function BulkHeader({ selection, count, description }: BulkProps) {
  const { theme } = useAppearance();
  const { active, cancel, busy } = selection;
  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        cancel();
        return true;
      });
      return () => sub.remove();
    }, [active, cancel]),
  );
  if (!active) return null;
  return (
    <View style={styles.header}>
      <BulkMenu selection={selection} />
      <Text
        accessibilityLiveRegion="polite"
        accessibilityLabel={selection.selected.length + " of " + count + " " + selection.noun + " selected"}
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ flex: 1, color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 19 }}
      >
        {selection.selected.length} selected
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={busy || !count}
        onPress={selection.selectAll}
        style={({ pressed }) => [styles.action, (pressed || busy || !count) && styles.dim]}
      >
        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>
          {selection.selected.length === count && count > 0 ? "Deselect all" : "Select all"}
        </Text>
      </Pressable>
      <HeaderMenu
        dropdown
        label="Selection options"
        disabled={busy}
        items={[
          {
            label: "Delete selected",
            icon: "trash-outline",
            destructive: true,
            disabled: !selection.selected.length,
            onPress: selection.requestDelete,
          },
        ]}
      />
      {selection.confirm && <BulkConfirmation selection={selection} description={description} />}
    </View>
  );
}

export function BulkToolbar({ selection, count }: BulkProps) {
  const { theme } = useAppearance();
  const text = { fontFamily: theme.font.semibold, color: theme.text, fontSize: 13 };
  if (!selection.active) return null;
  const button = (label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.action, disabled && styles.dim]}
    >
      <Text style={text}>{label}</Text>
    </Pressable>
  );
  return (
    <View
      style={{
        marginVertical: 12,
        padding: 8,
        borderRadius: 14,
        backgroundColor: theme.surfaceMuted,
        borderWidth: 1,
        borderColor: theme.border,
      }}
    >
      <Text style={[text, { padding: 8 }]}>
        {selection.selected.length} of {count} selected
      </Text>
      <View style={[styles.actions, { justifyContent: "space-between" }]}>
        {button(
          selection.selected.length === count ? "Deselect all" : "Select all",
          selection.selectAll,
          selection.busy,
        )}
        {button("Cancel", selection.cancel, selection.busy)}
        {button("Delete selected", selection.requestDelete, selection.busy || !selection.selected.length)}
      </View>
      {selection.confirm && <BulkConfirmation selection={selection} />}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { width: "100%", minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4 },
  icon: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.45 },
  action: { minHeight: 44, paddingHorizontal: 8, justifyContent: "center" },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6 },
  overlay: { flex: 1, justifyContent: "center", padding: 24, backgroundColor: "rgba(0,0,0,.45)" },
  dialog: {
    borderRadius: 20,
    padding: 22,
    maxWidth: 430,
    width: "100%",
    maxHeight: "95%",
    alignSelf: "center",
  },
});
