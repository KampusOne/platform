import { KeyboardScrollView as ScrollView } from "@/src/components/keyboard-viewport";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "@/src/lib/haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {
  Animated,
  Image,
  Keyboard,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { InlineLoading, ListSkeleton } from "@/src/components/skeleton";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { useKeyboardViewport } from "@/src/components/keyboard-viewport";

type IconName = keyof typeof Ionicons.glyphMap;
export type CampusMapDrawerPlace = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  verified_at?: string | null;
  search_aliases?: readonly string[] | null;
};
type RouteSummary = {
  distanceMetres: number;
  durationSeconds: number;
  notice: string | null;
  instructions: string[];
};
type Props = {
  campusId: string;
  bottomInset: number;
  topInset: number;
  error: string;
  loading: boolean;
  routeBusy: boolean;
  places: CampusMapDrawerPlace[];
  query: string;
  picker: "origin" | "destination" | null;
  originName: string | null;
  destinationName: string | null;
  destinationApproximate?: boolean;
  route: RouteSummary | null;
  alternatives: RouteSummary[];
  selectedRoute: number;
  onSelectRoute: (index: number) => void;
  locationError: string;
  locationLoading: boolean;
  photo: { url: string; attribution: string } | null;
  busyMessage?: string;
  locationRecovery?: boolean;
  locationSettingsNeeded?: boolean;
  onLocationSettings?: () => void;
  onCancel: () => void;
  onQueryChange: (value: string) => void;
  onPickPlace: (id: string) => void;
  onChoose: (kind: "origin" | "destination") => void;
  onPickOnMap: () => void;
  onUseCurrentLocation: () => void;
  onClearRoute: () => void;
  onSwap: () => void;
  onRetry: () => void;
  onHeightChange: (height: number) => void;
};
const RECENTS_KEY = "k1.campus-map.recent-destinations.v1";
const categoryIcons: Record<string, IconName> = {
  ACADEMIC: "school-outline",
  FOOD: "restaurant-outline",
  HEALTH: "medkit-outline",
  HOSTEL: "bed-outline",
  SERVICE: "help-buoy-outline",
  SPORT: "football-outline",
  TRANSPORT: "bus-outline",
};
export function formatMapDistance(metres: number) {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
}
export function CampusMapDrawer({
  campusId,
  bottomInset,
  topInset,
  error,
  loading,
  routeBusy,
  places,
  query,
  picker,
  originName,
  destinationName,
  destinationApproximate = false,
  route,
  alternatives,
  selectedRoute,
  onSelectRoute,
  locationError,
  locationLoading,
  photo,
  busyMessage,
  locationRecovery = false,
  locationSettingsNeeded = false,
  onLocationSettings,
  onCancel,
  onQueryChange,
  onPickPlace,
  onChoose,
  onPickOnMap,
  onUseCurrentLocation,
  onClearRoute,
  onSwap,
  onRetry,
  onHeightChange,
}: Props) {
  const { theme, styles, isDark } = useThemeStyles(makeStyles),
    { height } = useWindowDimensions(),
    reducedMotion = useReducedMotionPreference();
  const viewport = useKeyboardViewport();
  const [expanded, setExpanded] = useState(false),
    [recentIds, setRecentIds] = useState<string[]>([]),
    [keyboard, setKeyboard] = useState(0);
  const idle = !picker && !originName && !destinationName && !error;
  const searching = expanded && Boolean(picker || !destinationName);
  const collapsedHeight = idle
    ? 139
    : error
      ? locationRecovery
        ? 303
        : 242
      : route || routeBusy
        ? 202
        : 160;
  const accent = theme.accentText,
    apricot = isDark ? "#45251d" : "#ffeadb";
  const sheetBottom = keyboard > 0 ? (Platform.OS === "ios" ? keyboard + 8 : 8) : bottomInset;
  const availableHeight = Platform.OS === "android" && viewport.height > 0 ? viewport.height : height;
  const maximumHeight = Math.max(
    180,
    Math.min(545, availableHeight - sheetBottom - topInset - (keyboard ? 12 : 88)),
  );
  const targetHeight = expanded ? maximumHeight : Math.min(maximumHeight, collapsedHeight);
  const sheetHeight = useRef(new Animated.Value(targetHeight)).current,
    dragStart = useRef(targetHeight),
    previousPicker = useRef(picker);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) => setKeyboard(event.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => {
    let active = true;
    setRecentIds([]);
    void AsyncStorage.getItem(`${RECENTS_KEY}.${campusId}`)
      .then((value) => {
        if (!active || !value) return;
        const parsed: unknown = JSON.parse(value);
        if (Array.isArray(parsed))
          setRecentIds(parsed.filter((item): item is string => typeof item === "string").slice(0, 5));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [campusId]);
  useEffect(() => {
    onHeightChange(targetHeight);
    if (reducedMotion) {
      sheetHeight.setValue(targetHeight);
      return;
    }
    const animation = Animated.spring(sheetHeight, {
      toValue: targetHeight,
      useNativeDriver: false,
      damping: 23,
      stiffness: 210,
      mass: 0.75,
    });
    animation.start();
    return () => animation.stop();
  }, [targetHeight, reducedMotion, sheetHeight, onHeightChange]);
  useEffect(() => {
    if (previousPicker.current && !picker) setExpanded(false);
    previousPicker.current = picker;
  }, [picker]);
  const close = () => {
    Keyboard.dismiss();
    setExpanded(false);
    if (picker) onCancel();
  };
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 3,
        onPanResponderGrant: () =>
          sheetHeight.stopAnimation((value) => {
            dragStart.current = value;
          }),
        onPanResponderMove: (_, gesture) =>
          sheetHeight.setValue(
            Math.max(collapsedHeight, Math.min(maximumHeight, dragStart.current - gesture.dy)),
          ),
        onPanResponderRelease: (_, gesture) => {
          const next =
            gesture.vy < -0.35 ||
            (gesture.vy <= 0.35 && dragStart.current - gesture.dy > (collapsedHeight + maximumHeight) / 2);
          if (!next) {
            Keyboard.dismiss();
            if (picker) onCancel();
          }
          if (next === expanded) {
            if (reducedMotion) sheetHeight.setValue(targetHeight);
            else
              Animated.spring(sheetHeight, {
                toValue: targetHeight,
                useNativeDriver: false,
                damping: 23,
                stiffness: 210,
              }).start();
          } else setExpanded(next);
          void Haptics.selectionAsync();
        },
        onPanResponderTerminate: () => sheetHeight.setValue(targetHeight),
      }),
    [sheetHeight, collapsedHeight, maximumHeight, targetHeight, picker, onCancel, expanded, reducedMotion],
  );
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle)
      return places
        .filter((place) =>
          `${place.name} ${place.description ?? ""} ${place.search_aliases?.join(" ") ?? ""}`
            .toLowerCase()
            .includes(needle),
        )
        .sort(
          (a, b) =>
            Number(b.name.toLowerCase() === needle) - Number(a.name.toLowerCase() === needle) ||
            Number(b.name.toLowerCase().startsWith(needle)) -
              Number(a.name.toLowerCase().startsWith(needle)) ||
            a.name.localeCompare(b.name),
        )
        .slice(0, 30);
    const recent = recentIds
      .map((id) => places.find((place) => place.id === id))
      .filter((place): place is CampusMapDrawerPlace => Boolean(place));
    return [...recent, ...places.filter((place) => !recentIds.includes(place.id))].slice(0, 24);
  }, [query, places, recentIds]);
  const pick = (place: CampusMapDrawerPlace) => {
    if (picker !== "origin") {
      const next = [place.id, ...recentIds.filter((id) => id !== place.id)].slice(0, 5);
      setRecentIds(next);
      void AsyncStorage.setItem(`${RECENTS_KEY}.${campusId}`, JSON.stringify(next)).catch(() => {});
    }
    Keyboard.dismiss();
    setExpanded(false);
    onPickPlace(place.id);
    void Haptics.selectionAsync();
  };
  const choose = (kind: "origin" | "destination") => {
    onChoose(kind);
    setExpanded(true);
  };
  return (
    <Animated.View style={[styles.sheet, { height: sheetHeight, bottom: sheetBottom }]}>
      <View {...pan.panHandlers} style={styles.handleArea}>
        <View style={styles.handle} />
      </View>
      <LinearGradient
        pointerEvents="none"
        colors={[apricot + "ce", apricot + "00"]}
        style={{ position: "absolute", top: 0, height: 125, width: "100%", zIndex: -1 }}
      />
      {!searching ? (
        <View style={{ paddingHorizontal: 14, gap: 7 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                destinationName ? "Destination: " + destinationName : "Search campus destinations"
              }
              onPress={() => choose("destination")}
              style={[
                styles.searchBox,
                { flex: 1, backgroundColor: theme.surface, minHeight: 56, paddingHorizontal: 10 },
              ]}
            >
              <View style={[styles.placeIcon, { backgroundColor: apricot }]}>
                <Ionicons name={destinationName ? "location" : "search-outline"} color={accent} size={22} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                {destinationName && (
                  <Text
                    style={{ fontFamily: theme.font.semibold, fontSize: 10, letterSpacing: 1, color: accent }}
                  >
                    {destinationApproximate ? "APPROXIMATE" : "DESTINATION"}
                  </Text>
                )}
                <Text
                  numberOfLines={1}
                  style={{ fontFamily: theme.font.displayStrong, fontSize: 16, color: theme.text }}
                >
                  {destinationName || "Where on campus?"}
                </Text>
              </View>
              <Ionicons name={destinationName ? "search-outline" : "arrow-forward"} color={accent} size={19} />
            </Pressable>
            {!idle && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear directions"
                onPress={() => {
                  close();
                  onClearRoute();
                }}
                style={styles.smallButton}
              >
                <Ionicons name="close" size={22} color={theme.text} />
              </Pressable>
            )}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={originName ? "Starting point: " + originName : "Choose a starting point"}
              onPress={() => choose("origin")}
              style={[
                styles.actionRow,
                {
                  flex: 1,
                  paddingHorizontal: 10,
                  minHeight: 46,
                  backgroundColor: destinationName && !originName ? theme.deepBrand : "transparent",
                  borderRadius: 16,
                },
              ]}
            >
              <Ionicons
                name="navigate-outline"
                color={destinationName && !originName ? "#fff" : accent}
                size={19}
              />
              <Text
                numberOfLines={1}
                style={[styles.actionText, { color: destinationName && !originName ? "#fff" : theme.text }]}
              >
                {originName ? "From " + originName : "Choose a starting point"}
              </Text>
              <Ionicons
                name="chevron-forward"
                color={destinationName && !originName ? "#fff" : theme.textMuted}
                size={17}
              />
            </Pressable>
            {!!originName && !!destinationName && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Swap starting point and destination"
                onPress={onSwap}
                style={[styles.smallButton, { backgroundColor: apricot, borderRadius: 15 }]}
              >
                <Ionicons name="swap-vertical" color={accent} size={21} />
              </Pressable>
            )}
            {!!destinationName && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={expanded ? "Collapse directions" : "Expand directions"}
                accessibilityState={{ expanded }}
                onPress={() => (expanded ? close() : setExpanded(true))}
                style={[styles.smallButton, { backgroundColor: apricot, borderRadius: 15 }]}
              >
                <Ionicons name={expanded ? "chevron-down" : "chevron-up"} color={accent} size={22} />
              </Pressable>
            )}
          </View>
        </View>
      ) : (
        <View style={styles.header}>
          <Text style={styles.title}>{picker === "origin" ? "Starting point" : "Find a destination"}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close search"
            onPress={close}
            style={styles.smallButton}
          >
            <Ionicons name="close" size={22} color={theme.text} />
          </Pressable>
        </View>
      )}
      {!searching && (route || routeBusy || error) ? (
        <View style={styles.summary}>
          {routeBusy && !error ? (
            <InlineLoading size="small" color={theme.accentText} />
          ) : (
            <Ionicons
              name={error ? "alert-circle-outline" : "walk-outline"}
              size={17}
              color={error ? theme.error : theme.deepBrand}
            />
          )}
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={error ? undefined : 1}
            style={styles.summaryText}
          >
            {error ||
              (routeBusy
                ? busyMessage || "Finding a mapped walking route…"
                : route
                  ? `${Math.max(1, Math.ceil(route.durationSeconds / 60))} min walk · ${formatMapDistance(route.distanceMetres)}`
                  : "")}
          </Text>
          {error ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry map request"
              onPress={onRetry}
              style={styles.retry}
            >
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {!searching && locationRecovery ? (
        <View style={styles.recovery}>
          {locationSettingsNeeded && onLocationSettings ? (
            <Pressable accessibilityRole="button" onPress={onLocationSettings} style={styles.recoveryButton}>
              <Text style={styles.retryText}>Open settings</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => choose("origin")}
            style={styles.recoveryButton}
          >
            <Text style={styles.retryText}>Choose starting point</Text>
          </Pressable>
        </View>
      ) : null}
      {expanded ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.content}
        >
          {picker || !destinationName ? (
            <>
              <View style={[styles.searchBox, { backgroundColor: theme.surface }]}>
                <Ionicons name="search-outline" size={20} color={accent} />
                <TextInput
                  autoFocus={!!picker}
                  accessibilityLabel={
                    picker === "origin" ? "Search starting places" : "Search campus destinations"
                  }
                  value={query}
                  onChangeText={onQueryChange}
                  placeholder={
                    picker === "origin" ? "Where are you starting?" : "Search halls, buildings or places"
                  }
                  placeholderTextColor={theme.textMuted}
                  style={styles.searchInput}
                  autoCorrect={false}
                  returnKeyType="search"
                  onSubmitEditing={() => {
                    if (results.length === 1 && results[0]) pick(results[0]);
                  }}
                />
                {!!query && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Clear search"
                    hitSlop={10}
                    onPress={() => onQueryChange("")}
                  >
                    <Ionicons name="close-circle" size={20} color={theme.textMuted} />
                  </Pressable>
                )}
              </View>
              {(!query.trim() || !results.length) && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      Keyboard.dismiss();
                      setExpanded(false);
                      onPickOnMap();
                    }}
                    style={styles.actionRow}
                  >
                    <Ionicons name="pin-outline" size={20} color={theme.accentText} />
                    <Text style={styles.actionText}>Choose a point on the map</Text>
                    <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                  </Pressable>
                  {picker === "origin" ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={locationLoading}
                      onPress={() => {
                        Keyboard.dismiss();
                        setExpanded(false);
                        onUseCurrentLocation();
                      }}
                      style={styles.actionRow}
                    >
                      <Ionicons name="locate-outline" size={20} color={theme.accentText} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.actionText}>
                          {locationLoading ? "Getting your location…" : "Use my current location"}
                        </Text>
                        <Text style={styles.helper}>
                          {locationError || "Optional. You can plan from anywhere on campus."}
                        </Text>
                      </View>
                    </Pressable>
                  ) : null}
                </>
              )}
              {loading ? <ListSkeleton count={3} /> : null}
              <Text style={styles.section}>{query.trim() ? "Matching places" : "Campus places"}</Text>
              {results.map((place) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${place.name}${place.verified_at === null ? ", approximate location" : ""}`}
                  key={place.id}
                  onPress={() => pick(place)}
                  style={styles.place}
                >
                  <View style={[styles.placeIcon, { backgroundColor: apricot }]}>
                    <Ionicons
                      name={categoryIcons[place.category] ?? "location-outline"}
                      size={20}
                      color={accent}
                    />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={styles.placeName}>
                      {place.name}
                    </Text>
                    <Text numberOfLines={1} style={styles.helper}>
                      {(place.category || "Place").toLowerCase().replace(/_/g, " ")}
                      {place.verified_at === null ? " · Approximate location" : ""}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                </Pressable>
              ))}
              {!loading && !results.length ? (
                <Text style={styles.helper}>
                  {query
                    ? "No matching place. Try an alias or select a point on the map."
                    : "This campus directory is awaiting mapped places."}
                </Text>
              ) : null}
            </>
          ) : (
            <>
              {destinationApproximate ? (
                <View style={styles.routeNotice}>
                  <Ionicons name="information-circle-outline" size={18} color={theme.accentText} />
                  <Text style={[styles.helper, { flex: 1 }]}>
                    Approximate location. Follow local signs for the entrance.
                  </Text>
                </View>
              ) : null}
              {!originName ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => choose("origin")}
                  style={styles.actionRow}
                >
                  <Ionicons name="navigate-outline" size={20} color={theme.accentText} />
                  <Text style={styles.actionText}>Choose where your walk starts</Text>
                  <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                </Pressable>
              ) : null}
              {photo ? (
                <View style={styles.photoRow}>
                  <Image source={{ uri: photo.url }} style={styles.photo} />
                  <Text style={[styles.helper, { flex: 1 }]}>{photo.attribution}</Text>
                </View>
              ) : null}
              {alternatives.length > 1 ? (
                <>
                  <Text style={styles.section}>Choose a walking route</Text>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    {alternatives.map((option, index) => (
                      <Pressable
                        key={index}
                        accessibilityRole="button"
                        accessibilityState={{ selected: selectedRoute === index }}
                        onPress={() => onSelectRoute(index)}
                        style={{
                          flex: 1,
                          padding: 12,
                          borderRadius: 14,
                          borderWidth: 1,
                          borderColor: selectedRoute === index ? theme.deepBrand : theme.border,
                          backgroundColor: selectedRoute === index ? theme.surfaceTint : theme.surface,
                        }}
                      >
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12 }}>
                          {Math.max(1, Math.ceil(option.durationSeconds / 60))} min
                        </Text>
                        <Text style={styles.helper}>
                          {index === 0 ? "Shortest" : `Route ${index + 1}`} ·{" "}
                          {formatMapDistance(option.distanceMetres)}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}
              {route?.notice ? (
                <View style={styles.routeNotice}>
                  <Ionicons name="information-circle-outline" size={18} color={theme.accentText} />
                  <Text style={[styles.helper, { flex: 1 }]}>{route.notice}</Text>
                </View>
              ) : null}
              {route?.instructions.length ? (
                <>
                  <Text style={styles.section}>Mapped paths</Text>
                  {route.instructions.map((instruction, index) => (
                    <View key={`${index}.${instruction}`} style={styles.instruction}>
                      <Text style={styles.step}>{index + 1}</Text>
                      <Text style={styles.actionText}>{instruction}</Text>
                    </View>
                  ))}
                </>
              ) : null}
              <Text style={styles.helper}>
                Walking routes follow mapped campus paths. Check signs and local access conditions as you go.
              </Text>
            </>
          )}
        </ScrollView>
      ) : null}
    </Animated.View>
  );
}
const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    sheet: {
      position: "absolute",
      left: 12,
      right: 12,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 26,
      overflow: "hidden",
      ...theme.floatingShadow,
    },
    handleArea: { height: 20, alignItems: "center", justifyContent: "center" },
    handle: { height: 4, width: 44, borderRadius: 4, backgroundColor: theme.border },
    header: { height: 43, paddingLeft: 19, paddingRight: 8, flexDirection: "row", alignItems: "center" },
    title: { flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 16, letterSpacing: -0.35 },
    smallButton: { width: 44, height: 43, alignItems: "center", justifyContent: "center" },
    summary: {
      minHeight: 40,
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      marginHorizontal: 14,
      marginTop: 6,
      borderRadius: 14,
      backgroundColor: theme.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    summaryText: { flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 12 },
    retry: { padding: 8 },
    retryText: { color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 11 },
    recovery: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
    recoveryButton: {
      minHeight: 40,
      justifyContent: "center",
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor: theme.surfaceMuted,
    },
    content: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 22, gap: 8 },
    searchBox: {
      minHeight: 52,
      backgroundColor: theme.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 19,
      paddingHorizontal: 13,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    searchInput: {
      flex: 1,
      color: theme.text,
      fontFamily: theme.font.body,
      fontSize: 14,
      paddingVertical: 10,
    },
    actionRow: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10 },
    actionText: { flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13 },
    helper: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 11.5, lineHeight: 17 },
    section: { color: theme.textMuted, fontFamily: theme.font.semibold, fontSize: 11, marginTop: 5 },
    place: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 11 },
    placeIcon: {
      width: 38,
      height: 38,
      borderRadius: 12,
      backgroundColor: theme.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    placeName: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 },
    routeNotice: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      padding: 12,
      backgroundColor: theme.surfaceMuted,
      borderRadius: 12,
    },
    photoRow: { flexDirection: "row", gap: 12, alignItems: "center" },
    photo: { width: 62, height: 62, borderRadius: 10 },
    instruction: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 40 },
    step: { color: theme.deepBrand, fontFamily: theme.font.semibold, width: 24, fontSize: 12 },
  });
