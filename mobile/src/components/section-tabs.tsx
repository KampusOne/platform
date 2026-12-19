import { Pressable, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";

export function SectionTabs({
  options,
  value,
  choose,
  small = false,
}: {
  options: string[];
  value: number;
  choose: (index: number) => void;
  small?: boolean;
}) {
  const { theme } = useAppearance();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        gap: small ? 22 : 12,
        borderBottomWidth: small ? 0 : 1,
        borderColor: theme.border,
      }}
    >
      {options.map((label, index) => {
        const selected = index === value;
        return (
          <Pressable
            key={label}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => choose(index)}
            style={({ pressed }) => ({
              flex: small ? undefined : 1,
              alignItems: "center",
              justifyContent: "center",
              minHeight: 45,
              opacity: pressed ? 0.65 : 1,
            })}
          >
            <Text
              style={{
                fontFamily: selected ? theme.font.bold : theme.font.medium,
                textAlign: "center",
                fontSize: small ? 13 : 14,
                color: selected ? theme.accentText : theme.textMuted,
              }}
            >
              {label}
            </Text>
            {selected && (
              <View
                style={{
                  position: "absolute",
                  bottom: 0,
                  width: small ? "100%" : 32,
                  height: 3,
                  borderRadius: 2,
                  backgroundColor: theme.brand,
                }}
              />
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
