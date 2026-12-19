import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useAuth } from "@/src/auth/auth-context";
import {
  AuthField,
  AuthShell,
  FormError,
  FormNotice,
  PrimaryButton,
  SocialAuthButtons,
  TextLink,
} from "@/src/components/auth-ui";
import { ApiError, authApi } from "@/src/lib/api";
import { validPaymentReference } from '@/src/lib/payment-flow';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function SignInScreen() {
  const { styles } = useThemeStyles(createStyles);

  const params = useLocalSearchParams<{ email?: string; reason?: string; paymentReference?: string }>();
  const { beginSession } = useAuth();
  const [email, setEmail] = useState(
    typeof params.email === "string" ? params.email : "",
  );
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const validEmail = emailPattern.test(email.trim());
  const finishSignIn=()=>router.replace(validPaymentReference(params.paymentReference)?{pathname:'/payment-return',params:{reference:params.paymentReference}}:"/");

  async function submit() {
    if(loading)return;
    if (!validEmail) {
      setError("Enter a valid email address.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const session = await authApi.login(email.trim(), password);
      await beginSession(session);
      finishSignIn();
    } catch (caught) {
      if (caught instanceof ApiError && caught.details?.verificationRequired) {
        router.replace({
          pathname: "/(auth)/verify",
          params: { email: email.trim().toLowerCase() },
        });
        return;
      }
      setError(
        caught instanceof ApiError
          ? caught.message
          : "We could not sign you in.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell gradient title="Welcome back">
      <View style={styles.form}>
        {params.reason === "already_registered" ? (
          <FormNotice>
            This email already has an account. Sign in instead.
          </FormNotice>
        ) : null}
        <AuthField
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          icon="mail-outline"
          keyboardType="email-address"
          label="Email address"
          onChangeText={setEmail}
          placeholder="Enter your email"
          returnKeyType="next"
          textContentType="emailAddress"
          value={email}
        />
        <AuthField
          autoCapitalize="none"
          autoComplete="current-password"
          autoCorrect={false}
          icon="lock-closed-outline"
          label="Password"
          onChangeText={setPassword}
          onSubmitEditing={() => void submit()}
          placeholder="Enter your password"
          returnKeyType="go"
          secureTextEntry
          textContentType="password"
          value={password}
        />
        <View style={styles.forgot}>
          <TextLink onPress={() => router.push("/(auth)/forgot-password")}>
            Forgot password?
          </TextLink>
        </View>
        <FormError message={error} />
        <PrimaryButton
          disabled={!validEmail || !password}
          loading={loading}
          onPress={() => void submit()}
        >
          Sign in
        </PrimaryButton>
      </View>

      <SocialAuthButtons onSignedIn={finishSignIn}/>

      <View style={styles.footer}>
        <Text style={styles.footerText}>New here?</Text>
        <TextLink onPress={() => router.replace("/(auth)/sign-up")}>
          Create account
        </TextLink>
      </View>
    </AuthShell>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    form: {
      width: "100%",
    },
    forgot: {
      alignItems: "flex-start",
      marginBottom: 17,
      marginTop: -7,
    },
    footer: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 5,
      justifyContent: "center",
      marginTop: 14,
      paddingVertical: 8,
      marginBottom: 8,
    },
    footerText: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 13.5,
    },
  });
