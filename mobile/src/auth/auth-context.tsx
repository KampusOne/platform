import { clearScreenSync } from "../lib/screen-read";
import * as Network from 'expo-network';
import { setNetworkOffline } from '../lib/network-state';
import { readOfflineSession, saveOfflineSession, removeOfflineSession } from '../lib/offline-session';
import {cacheScopeForUser} from "../lib/request-policy";
import { checkBuildVersion } from "@/src/lib/build-version";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert, AppState } from "react-native";

import {
  api,
  ApiError,
  authApi,
  onSessionChange,
  setAccessToken,
  restoreOfflineAccount,
  type Session,
  type SessionUser,
} from "@/src/lib/api";
import {
  clearDeviceCache,
  readCache,
  writeCache,
} from "@/src/lib/device-cache";
import { clearScheduledAlarms } from "@/src/lib/alarms";
import { applyPreferences, type Preferences } from "@/src/lib/preferences";
import { unregisterPushDevice } from "@/src/lib/push-registration";
import { removeRefreshToken } from "@/src/lib/session-storage";

type Profile = {
  username?: string | null;
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string;
  public_badge_verified?: boolean;
  public_badge_kind?: string | null;
  profile_image_url?: string | null;
  university_id: string | null;
  university_name: string | null;
  faculty_id?: string | null;
  department_id?: string | null;
  course_id?: string | null;
  course_name?: string | null;
  admission_year?: number | null;
  graduation_year?: number | null;
  matriculation_number?: string | null;
  faculty_name?: string | null;
  department_name?: string | null;
  level_code?: string | null;
  current_session?: string | null;
  onboarding_completed_at: string | null;
  settings?: Partial<Preferences>;
};

type AuthState = "loading" | "anonymous" | "authenticated";
type ProfileState = "idle" | "loading" | "ready" | "error";

type AuthContextValue = {
  state: AuthState;
  sessionRestoreError: string;
  profileState: ProfileState;
  profileError: string;
  user: SessionUser | null;
  profile: Profile | null;
  beginSession(session: Session): Promise<void>;
  retrySessionRestore(): Promise<void>;
  reloadProfile(): Promise<void>;
  signOut(): Promise<boolean>;
  finishAccountDeletion(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>("loading");
  const [sessionRestoreError, setSessionRestoreError] = useState("");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileState, setProfileState] = useState<ProfileState>("idle");
  const [profileError, setProfileError] = useState("");
  const renewAfter = useRef(0);
  const sessionVersion = useRef(0),
    sessionUserId = useRef<string | null>(null),
    freshProfileGeneration = useRef(-1);

  const reloadProfile = useCallback(async () => {
    const generation = sessionVersion.current,
      expectedUser = sessionUserId.current;
    setProfileState((current) => (current === "ready" ? current : "loading"));
    setProfileError("");
    try {
      const response = await api<{ profile: Profile }>("/v1/student/me");
      if (
        generation !== sessionVersion.current ||
        response.profile.id !== expectedUser
      )
        return;
      freshProfileGeneration.current = generation;
      setProfile(response.profile);
      applyPreferences(response.profile.settings);
      setProfileState("ready");
      void writeCache(`profile.${response.profile.id}`, response.profile);
    } catch (caught) {
      if (generation !== sessionVersion.current) return;
      setProfileState((current) => (current === "ready" ? current : "error"));
      setProfileError(
        caught instanceof Error
          ? caught.message
          : "Your student profile could not be loaded.",
      );
      throw caught;
    }
  }, []);

  const applySession = useCallback(
    (session: Session) => {
      renewAfter.current = Date.now() + Math.max(0,session.expiresIn - 120) * 1000;
      setAccessToken(session.accessToken, session.user.id, cacheScopeForUser(session.user));
      if (sessionUserId.current !== session.user.id) {
        sessionVersion.current++;
        const generation = sessionVersion.current;
        sessionUserId.current = session.user.id;
        setProfile(null);
        setProfileState("loading");

        // A returning student should never stare at an empty router while the
        // same profile is fetched again. The network remains authoritative and
        // replaces this account-local device cache as soon as it arrives.
        void readCache<Profile>(`profile.${session.user.id}`)
          .then((savedProfile) => {
            if (
              !savedProfile?.onboarding_completed_at ||
              savedProfile.id !== session.user.id ||
              generation !== sessionVersion.current ||
              sessionUserId.current !== session.user.id ||
              freshProfileGeneration.current === generation
            )
              return;
            setProfile(savedProfile);
            setProfileError("");
            setProfileState("ready");
            applyPreferences(savedProfile.settings);
          })
          .catch(() => undefined);
      }
      setSessionRestoreError("");
      setUser(session.user);
      setState("authenticated");
      void saveOfflineSession(session).catch(() => undefined);
      void writeCache("last-session", { user: session.user }, 30 * 86400_000).catch(() => undefined);

      // Start the dashboard read beside the profile read instead of waiting for
      // profile -> redirect -> screen mount -> home. The transport deduplicates
      // the request if Today mounts while this is still in flight.
      if (session.user.universityId)
        void api("/v1/student/home").catch(() => undefined);

      // Accept sign-in immediately. Profile loading has its own visible retry state.
      void reloadProfile().catch(() => undefined);
    },
    [reloadProfile],
  );

  useEffect(
    () =>
      onSessionChange((session) => {
        if (session) {
          void applySession(session);
        } else {
          sessionVersion.current++;
          sessionUserId.current = null;
          setSessionRestoreError("");
          setUser(null);
          setProfile(null);
          setProfileState("idle");
          setProfileError("");
          setState("anonymous");
          clearScreenSync();
          void clearDeviceCache().catch(() => undefined);
          void removeOfflineSession().catch(() => undefined);
          applyPreferences();
          void clearScheduledAlarms().catch(() => undefined);
        }
      }),
    [applySession],
  );

  const retrySessionRestore = useCallback(async () => {
    // The network listener also fires on ordinary radio changes and foreground.
    // Only rotate near expiry. A real server rejection still goes via transport.
    if (sessionUserId.current && Date.now() < renewAfter.current) return;
    setSessionRestoreError("");
    try {
      const session = await authApi.refresh();
      if (!session) {
        setState((current) => (current === "loading" ? "anonymous" : current));
      }
    } catch (caught) {
      // An unavailable API does not prove the device's refresh session is
      // invalid. Keep any known credentials untouched and let the entry screen
      // offer an explicit retry or a privacy-safe path to interactive sign-in.
      setSessionRestoreError(
        caught instanceof ApiError?caught.message:"We couldn’t check this device’s session. Please try again.",
      );
    }
  }, []);

  useEffect(() => {
    let active = true;
    let networkEventSeen = false;
    const generation = sessionVersion.current;
    // Device connectivity can be slow to resolve. It must not hold the secure
    // session, cached profile and first screen behind an unrelated native read.
    void Network.getNetworkStateAsync().then(network => {
      if (active && !networkEventSeen)
        setNetworkOffline(network.isConnected === false || network.isInternetReachable === false);
    }).catch(() => undefined);
    void (async () => {
      const savedUser = await readOfflineSession().catch(() => null);
      if (savedUser && active && generation === sessionVersion.current) {
        restoreOfflineAccount(savedUser);
        const savedProfile = await readCache<Profile>(
          `profile.${savedUser.id}`,
        ).catch(() => null);
        if (savedProfile?.onboarding_completed_at && active && generation === sessionVersion.current) {
          sessionUserId.current = savedUser.id;
          setUser(savedUser);
          setProfile(savedProfile);
          setProfileState("ready");
          setState('authenticated');
          applyPreferences(savedProfile.settings);
        }
      }
      if (active) await retrySessionRestore();
    })();
    const subscription = Network.addNetworkStateListener(value => {
      if (!active) return;
      networkEventSeen = true;
      setNetworkOffline(value.isConnected === false || value.isInternetReachable === false);
      if (value.isConnected !== false && value.isInternetReachable !== false && active) void retrySessionRestore();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [retrySessionRestore]);


  useEffect(() => {
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener("change", next => {
      if (next === "active" && previous !== "active" && sessionUserId.current) {
        // Returning to the foreground must not evict all academic and store reads.
        // Session refresh validates credentials while account isolation remains enforced.
        void retrySessionRestore();
      }
      previous = next;
    });
    return () => subscription.remove();
  }, [retrySessionRestore]);

  const signOut = useCallback(
    async function requestSignOut(): Promise<boolean> {
      let serverRevoked = false;
      try {
        // Concurrent, bounded cleanup avoids forcing the user to wait for
        // slow push endpoints before their credentials can be removed.
        const pushCleanup = sessionUserId.current
          ? unregisterPushDevice(sessionUserId.current).catch(() => undefined)
          : Promise.resolve();
        const result = await authApi.logout();
        serverRevoked = result.serverRevoked;
        await pushCleanup;
      } catch (caught) {
        const detail =
          caught instanceof Error
            ? caught.message
            : "The server could not be reached.";
        Alert.alert(
          "Couldn’t sign out",
          `${detail}\n\nYou are still signed in. Check your connection and try again.`,
          [
            { style: "cancel", text: "Stay signed in" },
            {
              onPress: () => {
                void requestSignOut();
              },
              text: "Try again",
            },
          ],
        );
        return false;
      }

      sessionVersion.current++;
      sessionUserId.current = null;
      setAccessToken(null);
      clearScreenSync();
      setSessionRestoreError("");
      setUser(null);
      setProfile(null);
      setProfileState("idle");
      setProfileError("");
      setState("anonymous");
      await clearDeviceCache().catch(() => undefined);
      await removeOfflineSession().catch(() => undefined);
      applyPreferences();
      await clearScheduledAlarms().catch(() => undefined);
      if (!serverRevoked) {
        Alert.alert(
          "Signed out on this device",
          "Your phone's sign-in credential was removed. The server could not confirm that the remote session was revoked. When you are back online, review your device sessions from Account & security.",
        );
      }
      return true;
    },
    [],
  );

  const finishAccountDeletion = useCallback(async () => {
    sessionVersion.current++;
    sessionUserId.current=null;
    setAccessToken(null);
    setUser(null);setProfile(null);setState("anonymous");
    setProfileState("idle");setProfileError("");setSessionRestoreError("");
    applyPreferences();
    await Promise.allSettled([removeRefreshToken(),removeOfflineSession(),clearDeviceCache(),clearScheduledAlarms()]);
  },[]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      sessionRestoreError,
      profileState,
      profileError,
      user,
      profile,
      beginSession: async (session) => {
        // The cookie/token has already been securely accepted; update checks never block rendering.
        void checkBuildVersion();
        await applySession(session);
      },
      retrySessionRestore,
      reloadProfile,
      signOut,
      finishAccountDeletion,
    }),
    [
      applySession,
      profile,
      profileError,
      profileState,
      reloadProfile,
      retrySessionRestore,
      sessionRestoreError,
      signOut,
      finishAccountDeletion,
      state,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}
