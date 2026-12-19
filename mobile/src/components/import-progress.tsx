import { useEffect, useRef, useState } from "react";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, Animated, Easing, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAppearance } from "@/src/lib/appearance";
import { importProgress, type ImportStage } from "@/src/lib/import-progress";
import { useReducedMotionPreference } from "./visual-system";
export function useImportProgress() {
  const [stage, setValue] = useState<ImportStage | null>(null);
  const previous = useRef<ImportStage>("selecting");
  const setStage = (value: ImportStage | null) => {
    if (value && value !== "failed") previous.current = value;
    setValue(value);
  };
  return { stage, setStage, failureStage: previous.current };
}
export type { ImportStage } from "@/src/lib/import-progress";

/** Report actual uploaded bytes. AI parsing has no measurable percentage and
 * intentionally uses an indeterminate indicator instead of a fake progress bar. */
export function ImportProgress({
  stage,
  uploadFraction,
  subject = "document",
  filename,
  fileType,
  fileReceived,
  failureStage,
  error,
  onCancel,
}: {
  onCancel?: (() => void) | undefined;
  stage: ImportStage;
  failureStage?: ImportStage;
  uploadFraction?: number;
  subject?: string;
  filename?: string | undefined;
  fileReceived?: boolean;
  fileType?: string | undefined;
  error?: string | undefined;
}) {
  const { theme, isDark } = useAppearance();
  const progress = importProgress(stage, subject, uploadFraction);
  const failureTitles: Partial<Record<ImportStage, string>> = {
    selecting: "File selection failed",
    validating: "File checking failed",
    uploading: "Upload interrupted",
    uploaded: "File preparation failed",
    reading: "Document reading failed",
    analysing: "AI analysis did not finish",
    saving: "Changes could not be saved",
  };
  const { detail, percent, busy } = progress;
  const reducedMotion = useReducedMotionPreference();
  const movement = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    movement.setValue(0);
    if (!busy || percent !== null || reducedMotion) return;
    const animation = Animated.loop(
      Animated.timing(movement, {
        toValue: 1,
        duration: 1400,
        isInteraction: false,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => animation.stop();
  }, [busy, percent, reducedMotion, movement]);
  const title =
    stage === "failed" ? (failureTitles[failureStage ?? "reading"] ?? progress.title) : progress.title;
  return (
    <LinearGradient
      colors={isDark ? ["#33201b", "#1d1918"] : ["#ffecdf", "#fff9f4"]}
      style={{ padding: 14, gap: 8, borderRadius: 22, marginVertical: 6 }}
      accessibilityLabel={title}
    >
      <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
        <View
          style={{
            height: 35,
            width: 35,
            borderRadius: 12,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.surface,
          }}
        >
          <Ionicons
            name={
              stage === "failed"
                ? "alert-circle-outline"
                : stage === "completed"
                  ? "checkmark-circle"
                  : "document-text-outline"
            }
            color={stage === "failed" ? theme.error : theme.accentText}
            size={21}
          />
        </View>
        <Text
          accessibilityLiveRegion="polite"
          style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 15 }}
        >
          {title}
        </Text>
        {percent !== null ? (
          <Text accessible={false} style={{ color: theme.text, fontFamily: theme.font.medium }}>
            {percent}%
          </Text>
        ) : null}
        {onCancel && busy && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop waiting"
            onPress={onCancel}
            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="stop-circle-outline" size={24} color={theme.accentText} />
          </Pressable>
        )}
      </View>
      {filename ? (
        <Text
          numberOfLines={2}
          style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12 }}
        >
          {filename}
          {fileReceived ? " · Uploaded" : ""}
          {fileType ? ` · ${fileType}` : ""}
        </Text>
      ) : null}
      {busy &&
        (percent !== null ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={title}
            accessibilityValue={{ min: 0, max: 100, now: percent }}
            style={{ height: 6, borderRadius: 3, backgroundColor: theme.surfaceMuted, overflow: "hidden" }}
          >
            <View style={{ width: `${percent}%`, height: 6, backgroundColor: theme.brand }} />
          </View>
        ) : (
          <Animated.View
            accessibilityLabel={title}
            accessibilityState={{ busy }}
            style={{
              gap: 8,
              paddingVertical: 4,
              opacity: reducedMotion
                ? 1
                : movement.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.55, 1, 0.55] }),
            }}
          >
            {[0, 1, 2].map((i) => (
              <View key={i} style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
                <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: theme.surface }} />
                <View style={{ flex: 1, gap: 6 }}>
                  <View
                    style={{
                      width: i === 1 ? "46%" : "65%",
                      height: 11,
                      borderRadius: 6,
                      backgroundColor: theme.surfaceMuted,
                    }}
                  />
                  <View
                    style={{
                      width: i === 2 ? "72%" : "86%",
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: theme.surfaceMuted,
                    }}
                  />
                </View>
              </View>
            ))}
          </Animated.View>
        ))}
      {percent === null && !onCancel ? (
        <View accessibilityLabel={title} style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
          {(["uploaded", "reading", "analysing", "finishing"] as const).map((step, index) => {
            const actual = stage === "failed" ? failureStage : stage,
              steps = ["uploaded", "reading", "analysing", "finishing", "review", "saving", "completed"];
            const position = steps.indexOf(actual ?? ""),
              done = position > index,
              current = actual === step;
            return (
              <View key={step} style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
                <Ionicons
                  name={done ? "checkmark-circle" : current ? "ellipse" : "ellipse-outline"}
                  size={14}
                  color={done || current ? theme.deepBrand : theme.textMuted}
                />
                <Text
                  style={{
                    fontFamily: theme.font.body,
                    fontSize: 11,
                    color: done || current ? theme.deepBrand : theme.textMuted,
                  }}
                >
                  {["Uploaded", "Reading", "Analysing", "Finishing"][index]}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}
      {(!onCancel || error) && (
        <Text style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12, lineHeight: 18 }}>
          {error || detail}
        </Text>
      )}
    </LinearGradient>
  );
}
