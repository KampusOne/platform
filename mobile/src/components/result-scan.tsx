import { randomUUID } from "expo-crypto";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as Picker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { Animated, Image, Platform, Pressable, Text, View } from "react-native";
import { api } from "@/src/lib/api";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { type Course, type GradingScale, termLabel, type Semester } from "@/src/lib/grade-record";
import { withRequestDeadline } from "@/src/lib/request-deadline";
import { Action, Sheet, useGradeStyles } from "./grade-book";
import { deviceOcrAvailable, readDeviceText } from "@/src/lib/device-ocr";
import { reviewResultText } from "@/src/lib/study-scan";
import { SkeletonBlock } from "./skeleton";
import { useReducedMotionPreference } from "./product-ui";

async function jpeg(asset: Picker.ImagePickerAsset) {
  const { width, height } = asset.width && asset.height ? asset : await Image.getSize(asset.uri);
  if (!width || !height) throw Error("Try a different picture.");
  const crop = ImageManipulator.manipulate(asset.uri);
  try {
    if (Math.max(width, height) > 2200) crop.resize(width >= height ? { width: 2200 } : { height: 2200 });
    const rendered = await crop.renderAsync();
    try {
      const photo = await rendered.saveAsync({ compress: 0.86, format: SaveFormat.JPEG, base64: true });
      if (Platform.OS !== "web" && photo.uri !== asset.uri) {
        try {
          new File(photo.uri).delete();
        } catch {
          /* OS cache can reclaim the temporary copy. */
        }
      }
      if (!photo.base64 || photo.base64.length > 2800000)
        throw Error("Crop closer to the table and try again.");
      return photo.base64;
    } finally {
      rendered.release();
    }
  } finally {
    crop.release();
  }
}

export function ResultScan({
  close,
  semester,
  scale,
  onRead,
}: {
  close: () => void;
  semester: Semester;
  scale: GradingScale;
  onRead: (courses: Course[], row: number | null) => void;
}) {
  const { theme, styles } = useGradeStyles();
  const [asset, setAsset] = useState<Picker.ImagePickerAsset | null>(null);
  const [row, setRow] = useState(""),
    [group, setGroup] = useState(false);
  const [stage, setStage] = useState(""),
    [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const session = useRef(getDeviceCacheRevision()).current;
  const motion = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotionPreference();
  const busy = !!stage;
  const [reading, setReading] = useState<string | null>(null);
  const preview = reading === null ? null : reviewResultText(reading, scale);
  const local = !!asset && !group && deviceOcrAvailable();
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!busy || reduced) return;
    const a = Animated.loop(
      Animated.sequence(
        [1, 0].map((toValue) =>
          Animated.timing(motion, { toValue, duration: 1100, useNativeDriver: true, isInteraction: false }),
        ),
      ),
    );
    a.start();
    return () => a.stop();
  }, [busy, reduced, motion]);
  function dismiss() {
    active.current?.abort();
    close();
  }
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const operation = new AbortController();
    active.current = operation;
    setError("");
    try {
      await work(operation.signal);
    } catch (e) {
      if (!operation.signal.aborted) setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      if (!operation.signal.aborted) setStage("");
      active.current = null;
    }
  }
  function check(signal: AbortSignal) {
    if (signal.aborted || getDeviceCacheRevision() !== session)
      throw Error("Your session changed. Choose the photo again.");
  }
  function pick(camera: boolean) {
    void run(async (signal) => {
      if (camera && Platform.OS !== "web" && !(await Picker.requestCameraPermissionsAsync()).granted)
        throw Error("Allow camera access or pick a photo from your gallery.");
      const result = await (camera ? Picker.launchCameraAsync : Picker.launchImageLibraryAsync)({
        mediaTypes: ["images"],
        quality: 1,
        // The native editor can force a square crop and cut off a class list.
        allowsEditing: false,
      });
      check(signal);
      if (result.canceled) return;
      const picked = result.assets[0];
      if (!picked || (picked.fileSize ?? 0) > 15 * 1024 * 1024)
        throw Error("Select a result photo under 15 MB.");
      setReading(null);
      setAsset(picked);
    });
  }
  function readHere() {
    if (!local || !asset || busy) return;
    void run(async (signal) => {
      check(signal);
      setStage("Reading on this phone…");
      const result = await readDeviceText(asset.uri, signal);
      check(signal);
      if (!result) throw Error("No clear text found. Try a closer photo in good light.");
      if (result.length > 5000) throw Error("Crop the photo to your results table and try again.");
      setReading(result);
    });
  }
  function scan() {
    if (!asset || busy || (group && !Number(row))) return;
    void run(async (signal) => {
      setStage("Preparing image…");
      const image = await withRequestDeadline(() => jpeg(asset), 30000, signal);
      check(signal);
      const serial = group ? Number(row) : null;
      setStage(serial ? "Reading row " + serial + "…" : "Reading your courses…");
      const result = await api<{ row: number | null; courses: Course[] }>("/v1/learning/grade-plans/scan", {
        method: "POST",
        timeoutMs: 75000,
        signal,
        body: JSON.stringify({ requestId: randomUUID(), image, consent: true, row: serial }),
      });
      check(signal);
      if (result.row !== serial || !result.courses?.length)
        throw Error("Check the row number and try a clearer crop.");
      onRead(result.courses, serial);
    });
  }
  return (
    <Sheet title="Scan results" close={dismiss}>
      <View style={styles.row}>
        <Text style={[styles.meta, styles.flex]}>{termLabel(semester)}</Text>
      </View>
      {asset ? (
        <View style={{ borderRadius: 18, overflow: "hidden", backgroundColor: theme.surfaceMuted }}>
          <Image source={{ uri: asset.uri }} resizeMode="contain" style={{ width: "100%", height: 176 }} />
          {busy && (
            <View
              style={{
                position: "absolute",
                inset: 0,
                padding: 18,
                backgroundColor: theme.surface,
                justifyContent: "center",
              }}
            >
              <Animated.View
                accessibilityState={{ busy: true }}
                accessibilityLabel={stage}
                style={{
                  gap: 16,
                  opacity: reduced ? 1 : motion.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }),
                }}
              >
                {[0, 1, 2, 3].map((i) => (
                  <View key={i} style={styles.row}>
                    <SkeletonBlock width="22%" />
                    <SkeletonBlock width={i % 2 ? "33%" : "43%"} />
                    <SkeletonBlock width="10%" />
                    <SkeletonBlock width="8%" />
                  </View>
                ))}
              </Animated.View>
            </View>
          )}
        </View>
      ) : (
        <Text style={styles.body}>
          Keep the course codes, units and grades in frame. For a class list, keep your serial number and
          column headings visible. Cover other students’ details.
        </Text>
      )}
      {!busy && (
        <View style={styles.row}>
          <Action icon="camera-outline" label="Camera" onPress={() => pick(true)} />
          <Action icon="images-outline" label="Gallery" onPress={() => pick(false)} />
        </View>
      )}
      <View style={[styles.row, { padding: 4, backgroundColor: theme.surfaceMuted, borderRadius: 16 }]}>
        {["My results", "Class list"].map((title, i) => (
          <Pressable
            key={title}
            disabled={busy}
            onPress={() => {
              if (group !== !!i) {
                setGroup(!!i);
                setReading(null);
                setError("");
              }
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: group === !!i }}
            style={[
              styles.flex,
              styles.action,
              { borderRadius: 12, backgroundColor: group === !!i ? theme.surface : "transparent" },
            ]}
          >
            <Text style={[styles.label, group === !!i && styles.active]}>{title}</Text>
          </Pressable>
        ))}
      </View>
      {group && (
        <TextInput
          accessibilityLabel="Result serial number"
          editable={!busy}
          keyboardType="number-pad"
          value={row}
          maxLength={6}
          placeholder="Your serial number, e.g. 64"
          placeholderTextColor={theme.textMuted}
          onChangeText={(v) => setRow(v.replace(/\D/g, ""))}
          style={[
            styles.body,
            {
              padding: 14,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: theme.border,
              backgroundColor: theme.surface,
            },
          ]}
        />
      )}
      {local &&
        !busy &&
        (preview && reading !== null ? (
          <View style={{ gap: 12 }}>
            <Text style={styles.label}>Check your rows</Text>
            <Text style={styles.meta}>
              Keep one course per line, for example MTH201 Calculus 3 B. Remove headings and check every
              unit and grade.
            </Text>
            <TextInput
              multiline
              scrollEnabled
              accessibilityLabel="Scanned result text"
              value={reading}
              maxLength={5000}
              autoCorrect={false}
              onChangeText={setReading}
              style={[
                styles.body,
                {
                  height: 158,
                  textAlignVertical: "top",
                  padding: 14,
                  backgroundColor: theme.surfaceMuted,
                  borderRadius: 14,
                },
              ]}
            />
            {preview.check.length > 0 && (
              <Text accessibilityRole="alert" style={styles.error}>
                Check lines {preview.check.slice(0, 8).join(", ")}
                {preview.check.length > 8 ? "…" : ""}. Remove duplicates and check the format.
              </Text>
            )}
            {preview.courses.length > 40 && (
              <Text style={styles.error}>A result can contain up to 40 courses.</Text>
            )}
            {preview.courses.slice(0, 40).map((c) => (
              <View key={c.course_code} style={styles.row}>
                <View style={styles.flex}>
                  <Text style={styles.label}>{c.course_code}</Text>
                  <Text style={styles.meta}>{c.title}</Text>
                </View>
                <Text style={styles.body}>{c.units} units</Text>
                <Text style={styles.label}>{c.grade}</Text>
              </View>
            ))}
            <Action
              primary
              label="Review courses"
              icon="checkmark-outline"
              disabled={!preview.courses.length || preview.courses.length > 40 || !!preview.check.length}
              onPress={() => {
                if (session === getDeviceCacheRevision()) onRead(preview.courses, null);
                else setError("Your session changed. Choose the photo again.");
              }}
            />
            <Action label="Discard scanned text" onPress={() => setReading(null)} />
          </View>
        ) : (
          <>
            <Action primary label="Read on this phone" icon="phone-portrait-outline" onPress={readHere} />
            <Text style={styles.meta}>
              Your photo stays on this phone. Works best with one course per line.
            </Text>
          </>
        ))}
      {reading === null && (
        <Text style={styles.meta}>
          Choosing “Send to Kira” shares this image with Kira’s AI provider for one image import. Review and
          edit the courses before saving.
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {reading === null && (
        <Action
          primary={!local}
          icon="scan-outline"
          label={stage || "Send to Kira"}
          onPress={scan}
          disabled={!asset || busy || (group && !Number(row))}
        />
      )}
    </Sheet>
  );
}
