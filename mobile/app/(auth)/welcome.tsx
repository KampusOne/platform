import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { router } from "expo-router";
import { Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AuthCanvas } from "@/src/components/auth-canvas";

const DEEP_TERRACOTTA = "#A8462E";

export default function WelcomeScreen() {
  const { styles, isDark } = useThemeStyles(createStyles);

  const { height } = useWindowDimensions();
  const illustrationHeight = Math.min(Math.max(height * 0.43, 230), 424);

  return (
    <AuthCanvas welcome>
      <SafeAreaView edges={["top", "bottom"]} style={styles.safe}>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={[styles.artWrap, { height: illustrationHeight }]}>
            <Image
              accessible={false}
              accessibilityIgnoresInvertColors
              accessibilityLabel="A student walking through campus with a phone and school bag"
              resizeMode="contain"
              source={require("@/assets/illustrations/onboarding-walk-v2.png")}
              style={styles.art}
            />
          </View>

          <View style={styles.copy}>
            <Text style={styles.title}>Welcome to</Text>
            <Text
              adjustsFontSizeToFit
              numberOfLines={1}
              style={[styles.titleAccent, isDark && { color: "#F6B18E" }]}
            >
              KampusOne
            </Text>
            <Text style={styles.body}>your campus in one place</Text>
          </View>

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/(auth)/sign-up")}
              style={({ pressed }) => [styles.primary, pressed && styles.primaryPressed]}
            >
              <Text style={styles.primaryText}>Create student account</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/(auth)/sign-in")}
              style={({ pressed }) => [styles.secondary, pressed && styles.secondaryPressed]}
            >
              <Text style={styles.secondaryText}>I already have an account</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    </AuthCanvas>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    safe: {
      backgroundColor: "transparent",
      flex: 1,
    },
    content: {
      alignSelf: "center",
      flexGrow: 1,
      maxWidth: 540,
      justifyContent: "center",
      paddingBottom: 28,
      paddingHorizontal: 24,
      width: "100%",
    },
    artWrap: {
      alignItems: "center",
      justifyContent: "center",
      width: "100%",
    },
    art: {
      height: "100%",
      width: "100%",
    },
    copy: {
      alignItems: "center",
      marginTop: 8,
    },
    title: {
      color: theme.text,
      fontFamily: theme.font.calligraphy,
      fontSize: 41,
      lineHeight: 48,
      letterSpacing: 0,
      textAlign: "center",
    },
    titleAccent: {
      color: DEEP_TERRACOTTA,
      fontFamily: theme.font.displayStrong,
      fontSize: 43,
      lineHeight: 50,
      letterSpacing: -1.3,
      textAlign: "center",
      paddingHorizontal: 7,
    },
    body: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 6,
      textAlign: "center",
    },
    actions: {
      gap: 10,
      marginTop: 32,
    },
    primary: {
      alignItems: "center",
      backgroundColor: DEEP_TERRACOTTA,
      borderRadius: 15,
      minHeight: 54,
      justifyContent: "center",
    },
    primaryPressed: {
      backgroundColor: "#8F3C29",
      transform: [{ scale: 0.99 }],
    },
    primaryText: {
      color: "#FFFFFF",
      fontFamily: theme.font.bold,
      fontSize: 15,
    },
    secondary: {
      alignItems: "center",
      backgroundColor: "transparent",
      borderColor: theme.textFaint,
      borderRadius: 15,
      borderWidth: 1,
      minHeight: 54,
      justifyContent: "center",
    },
    secondaryPressed: {
      backgroundColor: theme.surfaceSoft,
    },
    secondaryText: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 14.5,
    },
  });
