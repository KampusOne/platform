import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import {
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppearance } from "@/src/lib/appearance";
import { useReducedMotionPreference } from "./visual-system";

type Choice = {
  key: string;
  label: string;
  value: string;
  options: string[];
  sessionOnly?: boolean;
  materialOnly?: boolean;
};
type Selection = Record<string, string>;

/** Edits are local to the sheet until Apply. Closing it makes no network request. */
export function CatalogueFilter({
  groups,
  onApply,
  label,
}: {
  groups: Choice[];
  onApply: (selection: Selection) => void;
  label: string;
}) {
  const { theme } = useAppearance(),
    insets = useSafeAreaInsets(),
    reduced = useReducedMotionPreference();
  const [draft, setDraft] = useState<Selection | null>(null);
  const selected = groups.filter((group) => group.value !== group.options[0]);
  const button = {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 46,
    minWidth: 46,
  } as const;
  const type = { fontFamily: theme.font.semibold, color: theme.text };
  const close = () => setDraft(null);
  const enabled = (g: Choice) =>
    !(
      (g.sessionOnly &&
        draft?.category !== "All" &&
        draft?.category !== "Tutors") ||
      (g.materialOnly && draft?.category === "Tutors")
    );
  const selection = (reset = false) =>
    Object.fromEntries(
      groups.map((g) => [
        g.key,
        reset || !enabled(g) ? g.options[0]! : (draft?.[g.key] ?? g.value),
      ]),
    );
  return (
    <>
      <Pressable
        accessibilityLabel={
          label +
          (selected.length
            ? ", " + selected.map((g) => g.value).join(", ")
            : "")
        }
        accessibilityRole="button"
        accessibilityState={{ expanded: !!draft }}
        onPress={() => {
          Keyboard.dismiss();
          setDraft(Object.fromEntries(groups.map((g) => [g.key, g.value])));
        }}
        style={({ pressed }) => [
          button,
          {
            height: 52,
            width: 48,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: selected.length ? theme.deepBrand : theme.border,
            backgroundColor: selected.length ? theme.deepBrand : theme.surface,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Ionicons
          name="options-outline"
          size={23}
          color={selected.length ? "#fff" : theme.accentText}
        />
      </Pressable>
      {draft ? (
        <Modal
          visible
          transparent
          animationType={reduced ? "none" : "fade"}
          onRequestClose={close}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: "rgba(12,10,7,.45)",
              justifyContent: "flex-end",
            }}
          >
            <Pressable
              accessibilityLabel="Close filters"
              accessibilityRole="button"
              style={{ flex: 1 }}
              onPress={close}
            />
            <View
              accessibilityViewIsModal
              onAccessibilityEscape={close}
              style={{
                maxHeight: "85%",
                width: "100%",
                maxWidth: 580,
                alignSelf: "center",
                backgroundColor: theme.surface,
                borderTopLeftRadius: 26,
                borderTopRightRadius: 26,
                paddingHorizontal: 20,
                paddingBottom: Math.max(20, insets.bottom),
                paddingTop: 10,
              }}
            >
              <View
                style={{
                  alignSelf: "center",
                  backgroundColor: theme.border,
                  width: 40,
                  height: 4,
                  borderRadius: 2,
                }}
              />
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingVertical: 6,
                }}
              >
                <Text
                  style={{
                    ...type,
                    fontFamily: theme.font.displayStrong,
                    fontSize: 23,
                    flex: 1,
                  }}
                  accessibilityRole="header"
                >
                  Filters
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setDraft(selection(true))}
                  style={button}
                >
                  <Text style={{ ...type, color: theme.accentText }}>
                    Reset
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel filters"
                  onPress={close}
                  style={button}
                >
                  <Ionicons name="close" size={22} color={theme.text} />
                </Pressable>
              </View>
              <ScrollView
                style={{ flexShrink: 1 }}
                contentContainerStyle={{ gap: 22, paddingVertical: 10 }}
              >
                {groups.filter(enabled).map((group) => (
                  <View key={group.key} style={{ gap: 10 }}>
                    <Text style={{ ...type, fontSize: 16 }}>{group.label}</Text>
                    <View
                      accessibilityRole="radiogroup"
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
                    >
                      {group.options.map((option) => {
                        const active = draft[group.key] === option;
                        return (
                          <Pressable
                            key={option}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: active }}
                            onPress={() =>
                              setDraft({ ...draft, [group.key]: option })
                            }
                            style={[
                              button,
                              {
                                paddingVertical: 10,
                                paddingHorizontal: 14,
                                borderRadius: 12,
                                backgroundColor: active
                                  ? theme.surfaceTint
                                  : theme.canvas,
                                borderWidth: 1,
                                borderColor: active
                                  ? theme.brand
                                  : theme.border,
                              },
                            ]}
                          >
                            <Text
                              style={{
                                ...type,
                                color: active ? theme.accentText : theme.text,
                                fontSize: 14,
                              }}
                            >
                              {option}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ))}
              </ScrollView>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onApply(selection());
                  close();
                }}
                style={[
                  button,
                  {
                    marginTop: 14,
                    borderRadius: 14,
                    backgroundColor: theme.deepBrand,
                    minHeight: 52,
                  },
                ]}
              >
                <Text style={{ ...type, color: "#fff", fontSize: 16 }}>
                  Apply filters
                </Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}
