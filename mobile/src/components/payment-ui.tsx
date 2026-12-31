import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";

import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { useReducedMotionPreference } from "./product-ui";
import { InlineLoading, SkeletonBlock } from "./skeleton";

type IconName = keyof typeof Ionicons.glyphMap;

// This describes the current screen, never the payment provider's decision.
export function CheckoutSteps({ step }: { step: 1 | 2 | 3 }) {
  const { styles } = useThemeStyles(makeStyles);
  const steps = ["Preview", "Pay", "Confirm"];
  return (
    <View
      accessible
      accessibilityLabel={`Step ${step} of 3, ${steps[step - 1]}`}
      style={styles.steps}
    >
      {steps.map((label, index) => (
        <View key={label} style={styles.step}>
          {index>0 && <View style={[styles.connector,index<step && styles.complete]} />}
          <View style={[styles.number, step >= index + 1 && styles.current]}>
            {index+1<step ? <Ionicons name="checkmark" size={15} color="#fff" /> : <Text style={[styles.digit, step === index + 1 && styles.currentDigit]}>{index + 1}</Text>}
          </View>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.caption, step === index + 1 && styles.activeCaption]}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

export function ReceiptCard({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  const { theme, styles } = useThemeStyles(makeStyles);
  return (
    <View style={styles.paper}>
      <LinearGradient colors={[theme.surfaceTint, theme.surface]} style={styles.heading}>
        {heading}
      </LinearGradient>
      <View accessible={false} style={styles.perforation}>
        <View style={[styles.cut, { left: -10 }]} />
        <View style={styles.dashes} />
        <View style={[styles.cut, { right: -10 }]} />
      </View>
      <View style={styles.details}>{children}</View>
    </View>
  );
}

export function ReceiptRow({
  label, value, emphasis, saving,
}: { label: string; value: string; emphasis?: boolean; saving?: boolean }) {
  const { styles } = useThemeStyles(makeStyles);
  return (
    <View style={styles.line}>
      <Text style={[styles.label, emphasis && styles.strong]}>{label}</Text>
      <Text style={[styles.value, emphasis && styles.strong, saving && styles.saving]}>{value}</Text>
    </View>
  );
}

export function ReceiptSkeleton() {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading checkout" accessibilityState={{ busy: true }}>
      <ReceiptCard heading={<>
        <SkeletonBlock width={44} height={44} radius={22} />
        <SkeletonBlock width="42%" />
        <SkeletonBlock width="60%" height={36} />
      </>}>
        {[0, 1, 2].map(i => (
          <View key={i} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 13 }}>
            <SkeletonBlock width={i === 0 ? "40%" : "25%"} />
            <SkeletonBlock width="28%" />
          </View>
        ))}
      </ReceiptCard>
      <SkeletonBlock height={52} radius={15} style={{ marginTop: 24 }} />
    </View>
  );
}

export function ReceiptSeal({ icon, tone }: { icon: IconName; tone: string }) {
  const { theme, styles } = useThemeStyles(makeStyles);
  const reduced = useReducedMotionPreference();
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced || icon !== "checkmark") {
      scale.setValue(1);
      return;
    }
    scale.setValue(0.84);
    const motion = Animated.timing(scale, {
      toValue: 1, easing: Easing.out(Easing.back(1.65)), duration: 340, useNativeDriver: true,
    });
    motion.start();
    return () => motion.stop();
  }, [icon, reduced, scale]);
  return (
    <Animated.View style={[styles.sealRing, { borderColor: tone, transform: [{ scale }] }]}>
      <View style={[styles.seal, { backgroundColor: tone }]}>
        <Ionicons name={icon} size={30} color={theme.surface} />
      </View>
    </Animated.View>
  );
}

export function CheckoutHeader({
  onClose, onPaid, loading, host,
}: { onClose: () => void; onPaid?: () => void; loading: boolean; host?: string }) {
  const { theme, styles } = useThemeStyles(makeStyles);
  return (
    <LinearGradient colors={[theme.surfaceTint,theme.surface]} start={{x:0,y:0}} end={{x:1,y:0}} style={styles.chrome}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close checkout and verify payment"
        onPress={onClose} style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
        <Ionicons name="close" size={22} color={theme.text} />
      </Pressable>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.name,{color:theme.accentText}]} numberOfLines={1}>KampusOne Pay</Text>
        <View style={styles.origin}>
          <Ionicons name="lock-closed-outline" size={12} color={theme.textMuted} />
          <Text numberOfLines={1} style={styles.host}>{host || "KampusOne"}</Text>
        </View>
      </View>
      {loading && <InlineLoading color={theme.accentText} size={16} />}
      <Pressable accessibilityRole="button" accessibilityLabel="I have paid, check payment status"
        onPress={onPaid??onClose} style={({ pressed }) => [styles.paid, pressed && styles.pressed]}>
        <Text style={styles.link}>I have paid</Text>
      </Pressable>
    </LinearGradient>
  );
}

export function PaymentProblem({
  title, message, onRetry, onVerify,
}: { title: string; message: string; onRetry?: () => void; onVerify?: () => void }) {
  const { theme, styles } = useThemeStyles(makeStyles);
  return (
    <View style={styles.problem}>
      <Ionicons name="alert-circle-outline" size={38} color={theme.accentText} />
      <Text style={styles.problemTitle}>{title}</Text>
      <Text accessibilityRole="alert" style={styles.problemText}>{message}</Text>
      {onVerify && <Pressable accessibilityRole="button" onPress={onVerify}
        style={({ pressed }) => [styles.verify, pressed && styles.pressed]}>
        <Text style={styles.verifyLabel}>Check payment status</Text>
      </Pressable>}
      {onRetry && <Pressable accessibilityRole="button" onPress={onRetry}
        style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
        <Ionicons name="refresh-outline" color={theme.accentText} size={18} />
        <Text style={styles.link}>Try again</Text>
      </Pressable>}
    </View>
  );
}

const makeStyles = (t: Theme) => StyleSheet.create({
  steps: { flexDirection: "row", alignItems: "center", paddingHorizontal: 1, paddingBottom: 20 },
  step: { flex: 1, minWidth: 0, alignItems: "center", gap: 7 },
  complete: { backgroundColor: t.deepBrand },
  connector: { position:"absolute", top:11, left:"-30%", width:"60%", height:2, borderRadius:1, backgroundColor:t.border },
  number: { width: 23, height: 23, borderRadius: 12, backgroundColor: t.surfaceMuted, alignItems: "center", justifyContent: "center" },
  current: { backgroundColor: t.deepBrand },
  digit: { color: t.textMuted, fontFamily: t.font.bold, fontSize: 11 },
  currentDigit: { color: "#fff" },
  caption: { flexShrink: 1, color: t.textMuted, fontFamily: t.font.medium, fontSize: 12 },
  activeCaption: { color: t.accentText, fontFamily: t.font.bold },
  paper: { borderRadius: 24, backgroundColor: t.surface, overflow: "hidden", borderWidth: 1, borderColor: t.border },
  heading: { alignItems: "center", paddingHorizontal: 18, paddingVertical: 24, gap: 9 },
  perforation: { height: 21, justifyContent: "center", alignItems: "center" },
  dashes: { height: 0, width: "88%", borderTopWidth: 1, borderStyle: "dashed", borderColor: t.border },
  cut: { position: "absolute", width: 20, height: 20, borderRadius: 10, backgroundColor: t.canvas,
    borderWidth: 1, borderColor: t.border },
  details: { paddingTop: 8, paddingBottom: 18, paddingHorizontal: 19 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 14, minHeight: 36, paddingVertical: 4 },
  label: { color: t.textMuted, fontFamily: t.font.body, fontSize: 13, flexShrink: 1 },
  value: { color: t.text, fontFamily: t.font.semibold, fontSize: 13, fontVariant: ["tabular-nums"], textAlign: "right", flexShrink: 1 },
  strong: { fontFamily: t.font.bold, color: t.text, fontSize: 16 },
  saving: { color: t.success },
  sealRing: { borderRadius: 36, width: 66, height: 66, borderWidth: 1, alignItems: "center", justifyContent: "center", marginBottom: 5 },
  seal: { borderRadius: 28, width: 54, height: 54, alignItems: "center", justifyContent: "center" },
  chrome: { paddingHorizontal: 14, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 11 },
  close: { width: 44, height: 44, borderRadius: 22, backgroundColor: t.surface, alignItems: "center", justifyContent: "center" },
  name: { fontSize: 16, fontFamily: t.font.displayStrong, color: t.text },
  origin: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 },
  host: { flexShrink: 1, fontSize: 11, fontFamily: t.font.body, color: t.textMuted },
  paid: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 22, backgroundColor: t.surfaceTint },
  link: { color: t.accentText, fontFamily: t.font.semibold, fontSize: 13, textAlign: "center" },
  problem: { width: "100%", maxWidth: 440, alignSelf: "center", alignItems: "center", padding: 24, gap: 12,
    backgroundColor: t.surface, borderRadius: 22, borderColor: t.border, borderWidth: 1 },
  problemTitle: { fontFamily: t.font.displayStrong, fontSize: 22, textAlign: "center", color: t.text },
  problemText: { fontFamily: t.font.body, fontSize: 14, textAlign: "center", color: t.textMuted, lineHeight: 22 },
  verify: { alignSelf: "stretch", minHeight: 51, borderRadius: 16, backgroundColor: t.deepBrand, padding: 14,
    alignItems: "center", justifyContent: "center", marginTop: 6 },
  verifyLabel: { color: "#fff", fontFamily: t.font.semibold, fontSize: 14, textAlign: "center" },
  retry: { flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", minHeight: 44, paddingHorizontal: 16 },
  pressed: { opacity: 0.72 },
});
