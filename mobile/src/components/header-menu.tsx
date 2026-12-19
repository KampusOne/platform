import { useEffect, useRef, useState, type ReactNode } from "react";
import { Ionicons } from "@expo/vector-icons";
import {
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useAppearance } from "@/src/lib/appearance";

type MenuItem = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  disabled?: boolean;
  destructive?: boolean;
};

type HeaderMenuProps = {
  label?: string;
  trigger?: ReactNode;
  reduceMotion?: boolean;
  items: MenuItem[];
  dropdown?: boolean;
  disabled?: boolean;
};

export function HeaderMenu({
  label = "More options",
  items,
  trigger,
  reduceMotion,
  dropdown,
  disabled,
}: HeaderMenuProps) {
  const { theme } = useAppearance();
  const [open, setOpen] = useState(false);
  const button = useRef<View>(null);
  const [anchor, setAnchor] = useState<{ top: number; right: number }>();
  const { width, height } = useWindowDimensions();
  // Dismissing the keyboard can change the window height during a tap.
  useEffect(() => setOpen(false), [width, disabled]);

  function show() {
    if (!dropdown) {
      setOpen(true);
      return;
    }
    Keyboard.dismiss();
    button.current?.measureInWindow((x, y, w, h) => {
      if (!button.current) return;
      setAnchor({
        top: Math.min(y + h, Math.max(8, height - items.length * 52 - 48)),
        right: Math.max(12, Math.min(width - x - w, width - 252)),
      });
      setOpen(true);
    });
  }

  return (
    <>
      <Pressable
        ref={button}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open, disabled: !!disabled }}
        disabled={!!disabled}
        onPress={show}
        style={({ pressed }) => [styles.trigger, (disabled || pressed) && styles.dim]}
      >
        {trigger ?? <Ionicons name="ellipsis-horizontal" size={24} color={theme.text} />}
      </Pressable>
      <Modal
        visible={open}
        transparent
        statusBarTranslucent={!!dropdown}
        animationType={reduceMotion || dropdown ? "none" : "fade"}
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.overlay} onAccessibilityEscape={() => setOpen(false)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close menu"
            onPress={() => setOpen(false)}
            style={[StyleSheet.absoluteFill, { backgroundColor: dropdown ? "#160E091F" : "#00000040" }]}
          />
          <View
            accessibilityViewIsModal
            style={[
              styles.panel,
              { backgroundColor: theme.surface },
              dropdown &&
                anchor && [
                  styles.dropdown,
                  theme.floatingShadow,
                  anchor,
                  {
                    width: Math.min(240, width - 24),
                    maxHeight: height - anchor.top - 12,
                    borderColor: theme.border,
                  },
                ],
            ]}
          >
            <ScrollView keyboardShouldPersistTaps="handled">
              {items.map((item) => (
                <Pressable
                  key={item.label}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!item.disabled }}
                  disabled={!!item.disabled}
                  onPress={() => {
                    setOpen(false);
                    item.onPress();
                  }}
                  style={({ pressed }) => [
                    styles.item,
                    item.disabled && styles.dim,
                    pressed && { backgroundColor: theme.surfaceTint },
                  ]}
                >
                  <Ionicons
                    name={item.icon}
                    size={21}
                    color={item.destructive ? theme.error : theme.accentText}
                  />
                  <Text
                    style={{
                      flex: 1,
                      fontFamily: theme.font.medium,
                      color: item.destructive ? theme.error : theme.text,
                      fontSize: 15,
                    }}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.45 },
  overlay: { flex: 1, justifyContent: "center", padding: 24 },
  panel: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 360,
    maxHeight: "95%",
    backgroundColor: "#fff",
    borderRadius: 18,
    padding: 8,
  },
  dropdown: { position: "absolute", borderWidth: 1 },
  item: {
    minHeight: 52,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 12,
  },
});
