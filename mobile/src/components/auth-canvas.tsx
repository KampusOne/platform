import { LinearGradient } from "expo-linear-gradient";
import type { ReactNode } from "react";
import { Image, StyleSheet, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";

/** The warm corner stays behind the safe area. Form fields and text remain on a calm surface. */
export function AuthCanvas({ children, welcome = false }: { children: ReactNode; welcome?: boolean }) {
  const { isDark } = useAppearance();
  const base = isDark ? "#100D0C" : "#FFF6EB";
  return (
    <View style={{ flex: 1, backgroundColor: base }}>
      <View pointerEvents="none" style={[styles.mesh, { height: welcome ? "66%" : "47%" }]}>
        <LinearGradient
          style={StyleSheet.absoluteFill}
          start={{ x: 0.92, y: 0.05 }}
          end={{ x: 0.12, y: 0.72 }}
          locations={[0, 0.25, 0.53, 0.84]}
          colors={
            isDark ? ["#983B23", "#602D20", "#301B16", base] : ["#762C19", "#C35D38", "#F7C7A7", base]
          }
        />
        <LinearGradient
          style={StyleSheet.absoluteFill}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.62, y: 0.28 }}
          colors={isDark ? ["#351A14", "#351A1400"] : ["#FFD9BF", "#FFF6EB00"]}
        />
        {welcome && (
          <LinearGradient
            style={StyleSheet.absoluteFill}
            start={{ x: 1, y: 0 }}
            end={{ x: 0.35, y: 0.42 }}
            colors={
              isDark ? ["#B94A2AC9", "#7B382133", "#7B382100"] : ["#9E3516F2", "#ED845699", "#FFC19A00"]
            }
          />
        )}
        <Image
          source={require("@/assets/brand/grain.png")}
          accessible={false}
          resizeMode="repeat"
          style={styles.noise}
        />
        <LinearGradient
          style={StyleSheet.absoluteFill}
          locations={[0, 0.56, 1]}
          colors={[isDark ? "#100D0C00" : "#FFF6EB00", isDark ? "#100D0CAA" : "#FFF6EB95", base]}
        />
      </View>
      {children}
    </View>
  );
}
const styles = StyleSheet.create({
  mesh: { position: "absolute", left: 0, right: 0, top: 0, maxHeight: 640, overflow: "hidden" },
  noise: { position: "absolute", left: 0, top: 0, width: "100%", height: "100%", opacity: 0.095 },
});
