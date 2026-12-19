import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from "react-native";
import { SplashScreen, usePathname } from "expo-router";
import { useStartup } from "@/src/lib/startup";
import { useAppearance } from "@/src/lib/appearance";

// Native launch-k and the two JS layers use the same 200-unit square.
// The first path is centred at x=72. Both paths together centre at x=97.
const size = 180;
const shift = (size * 25) / 200;
// Clip the 1 along the inner notch of the K. The mask follows the K as
// the pair centres, so the 1 never peeks out on the left during launch.
const seam = size * 0.47;
const travel = size * 0.34;
// Native Animated only interpolates ranges linearly. Sample the curve here so
// both Android and web ease the two original vector paths into their final positions.
const steps = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
const curve = steps.map(Easing.inOut(Easing.cubic));
const native = { useNativeDriver: true, isInteraction: false };

export function BrandIntro({
  fontsReady,
  appearanceReady,
}: {
  fontsReady: boolean;
  appearanceReady: boolean;
}) {
  const { theme, isDark } = useAppearance();
  const { finishIntro } = useStartup();
  const path = usePathname();
  const [visible, setVisible] = useState(true);
  const [laidOut, setLaidOut] = useState(false);
  const [reduced, setReduced] = useState<boolean | null>(null);
  const [played, setPlayed] = useState(false);
  const progress = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const urgent = path === "/alarm-ring" || path === "/auth-callback" || path === "/payment-return";

  useEffect(() => {
    if (!visible) return;
    let live = true;
    const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (live) setReduced((old) => old ?? value);
      })
      .catch(() => {
        if (live) setReduced(true);
      });
    // A missing font or a device accessibility callback must never strand the user.
    const deadline = setTimeout(() => setVisible(false), 2300);
    return () => {
      live = false;
      clearTimeout(deadline);
      motion.remove();
    };
  }, [visible]);

  useEffect(() => {
    if (laidOut || !visible) void SplashScreen.hideAsync().catch(() => undefined);
  }, [laidOut, visible]);

  useEffect(() => {
    if (!visible || !laidOut || reduced === null) return;
    if (reduced || urgent) {
      progress.setValue(1);
      setPlayed(true);
      return;
    }
    const reveal = Animated.timing(progress, {
      ...native,
      toValue: 1,
      duration: 1550,
      easing: Easing.linear,
    });
    reveal.start(({ finished }) => {
      if (finished) setPlayed(true);
    });
    return () => reveal.stop();
  }, [laidOut, progress, reduced, urgent, visible]);

  useEffect(() => {
    if (!visible) {
      finishIntro();
      return;
    }
    if (!laidOut) return;
    if (urgent || (reduced && appearanceReady && fontsReady)) {
      setVisible(false);
      return;
    }
    if (!played || !appearanceReady || !fontsReady) return;
    finishIntro();
    const exit = Animated.timing(opacity, { ...native, toValue: 0, duration: 195 });
    exit.start(({ finished }) => {
      if (finished) setVisible(false);
    });
    return () => exit.stop();
  }, [appearanceReady, finishIntro, fontsReady, laidOut, opacity, played, reduced, urgent, visible]);

  if (!visible) return null;
  const at = (start: number, end: number, from = 0, to = 1) =>
    progress.interpolate({
      inputRange: steps.map((t) => start + (end - start) * t),
      outputRange: curve.map((t) => from + (to - from) * t),
      extrapolate: "clamp",
    });
  const ink = isDark ? "#F1DFC8" : "#C35D38";
  return (
    <Animated.View
      accessibilityViewIsModal
      onLayout={() => setLaidOut(true)}
      style={[StyleSheet.absoluteFill, styles.root, { opacity, backgroundColor: theme.canvas }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Skip opening animation"
        onPress={() => setVisible(false)}
        style={styles.stage}
      >
        <Animated.View
          style={[
            styles.symbol,
            {
              transform: [
                { translateX: at(0.12, 0.56, 0, -shift) },
                { translateY: at(0.49, 0.69, 0, -18) },
              ],
            },
          ]}
        >
          <View style={styles.mask}>
            <Animated.Image
              accessible={false}
              source={require("@/assets/brand/launch-one.png")}
              style={[
                styles.layer,
                {
                  left: -seam,
                  tintColor: ink,
                  transform: [{ translateX: at(0.12, 0.56, -travel, shift) }],
                },
              ]}
            />
          </View>
          <Animated.Image
            accessible={false}
            source={require("@/assets/brand/launch-k.png")}
            style={[styles.layer, { tintColor: ink }]}
          />
        </Animated.View>
        <View style={styles.copy}>
          <Animated.Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[
              styles.tagline,
              {
                color: theme.accentText,
                fontFamily: fontsReady ? "Caveat_600SemiBold" : undefined,
                opacity: at(0.53, 0.74),
                transform: [{ translateY: at(0.53, 0.74, 13, 0) }],
              },
            ]}
          >
            Already ready for school
          </Animated.Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 10000 },
  stage: { flex: 1, alignItems: "center", justifyContent: "center" },
  symbol: { width: size, height: size },
  layer: { position: "absolute", width: size, height: size },
  copy: {
    position: "absolute",
    top: "50%",
    marginTop: 54,
    width: "100%",
    paddingHorizontal: 22,
    alignItems: "center",
  },
  mask: { position: "absolute", left: seam, top: 0, bottom: 0, right: -shift, overflow: "hidden" },
  tagline: { marginTop: 3, fontSize: 34, lineHeight: 48, paddingHorizontal: 6 },
});
