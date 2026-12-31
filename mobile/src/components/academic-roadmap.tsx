import {BreakEditor} from "./class-breaks";
import { selectionAsync } from "@/src/lib/haptics";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, FlatList, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import {
  campusDay,
  trailFocus,
  bendPoints,
  runnerPath,
  trailDestination,
  trailProgress,
  trailPosition,
} from "@/src/lib/academic-trail";
import type { CalendarDate } from "@/src/lib/calendar-recovery";
import { useInk, IconKey } from "./kira-design";
import { useReducedMotionPreference } from "./visual-system";
import { SyncStatus } from "./sync-status";

function stamp(day: string, year = false) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("en-NG", {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}
function span(item: CalendarDate) {
  return item.starts_on === item.ends_on
    ? stamp(item.starts_on, true)
    : stamp(item.starts_on, item.starts_on.slice(0, 4) !== item.ends_on.slice(0, 4)) +
        " – " +
        stamp(item.ends_on, true);
}
function scene(title: string) {
  if (/christmas|holiday|vacation|break/i.test(title)) return "leaf";
  if (/exam|test|assessment/i.test(title)) return "pencil";
  if (/resum|orient|registration|return/i.test(title)) return "school";
  if (/lecture|stud|revision/i.test(title)) return "book";
  if (/convocation|graduat/i.test(title)) return "ribbon";
  return "flag";
}
// Pivots sit at the hip and shoulder. The scroll offset drives the stride, so
// the runner stops when the road does and never needs a looping animation.
function Runner({
  phase,
  motion,
  step,
}: {
  phase: ReturnType<typeof Animated.modulo>;
  motion: boolean;
  step: number;
}) {
  const stride = (a: number, b: number) =>
    motion
      ? phase.interpolate({
          inputRange: [0, step / 6, step / 3],
          outputRange: [b + "deg", a + "deg", b + "deg"],
          extrapolate: "clamp",
        })
      : b + "deg";
  const limb = (arm: boolean, back: boolean) => {
    const length = arm ? 6 : 7;
    const swing = arm ? stride(back ? 72 : -12, back ? -12 : 72) : stride(back ? -62 : 31, back ? 31 : -62);
    const shade = back ? "#ffbf98" : "#fff";
    return (
      <Animated.View
        style={{
          position: "absolute",
          top: (arm ? 11 : 19) - length,
          left: arm ? 14 : 11,
          width: 4,
          height: 2 * length,
          transform: [{ rotate: swing }],
        }}
      >
        <View
          style={{
            position: "absolute",
            width: 4,
            height: length + 2,
            top: length - 1,
            backgroundColor: shade,
            borderRadius: 2,
          }}
        />
        <View
          style={{
            position: "absolute",
            width: 4,
            height: 8,
            top: 2 * length - 4,
            left: arm ? 3 : -3,
            backgroundColor: shade,
            borderRadius: 2,
            transform: [{ rotate: arm ? "-75deg" : "75deg" }],
          }}
        />
      </Animated.View>
    );
  };
  return (
    <View style={{ width: 34, height: 34 }}>
      {limb(true, true)}
      {limb(false, true)}
      <View
        style={{
          position: "absolute",
          top: 1,
          left: 16,
          width: 8,
          height: 8,
          borderRadius: 4,
          backgroundColor: "#fff",
        }}
      />
      <View
        style={{
          position: "absolute",
          top: 9,
          left: 12,
          width: 5,
          height: 12,
          borderRadius: 3,
          backgroundColor: "#fff",
          transform: [{ rotate: "20deg" }],
        }}
      />
      {limb(true, false)}
      {limb(false, false)}
    </View>
  );
}
// The original runner was painted inside every virtualized cell. It was
// clipped at row boundaries and faded in and out during the hand-off.
// A fixed native animation graph now tracks a single figure for the whole list.
function TrailRunner({
  width,
  center,
  step,
  count,
  scroll,
  motion,
  target,
}: {
  width: number;
  center: number;
  step: number;
  count: number;
  scroll: Animated.Value;
  motion: boolean;
  target: number;
}) {
  const { t, paper } = useInk();
  const path = useMemo(() => {
    const { input, horizontal, vertical } = runnerPath(width, step);
    const max = Math.max(0, (count - 1) * step);
    const y = scroll.interpolate({
      inputRange: [0, Math.max(1, max)],
      outputRange: [0, max],
      extrapolate: "clamp",
    });
    const loop = Animated.modulo(y, 2 * step);
    const tween = (outputRange: number[]) =>
      loop.interpolate({ inputRange: input, outputRange, extrapolate: "clamp" });
    const x = tween(horizontal);
    const dy = tween(vertical);
    const face = motion
      ? loop.interpolate({ inputRange: [0, step - 0.25, step, 2 * step], outputRange: [1, 1, -1, -1] })
      : target % 2
        ? -1
        : 1;
    return { x, dy, face, phase: Animated.modulo(y, step / 3) };
  }, [width, step, count, scroll, motion, target]);
  return (
    <Animated.View
      pointerEvents="none"
      accessible={false}
      style={{
        position: "absolute",
        top: Math.round(center) - 28,
        left: 15,
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: t.deepBrand,
        borderWidth: 3,
        borderColor: paper,
        alignItems: "center",
        justifyContent: "center",
        transform: [{ translateX: path.x }, { translateY: path.dy }],
      }}
    >
      <Animated.View style={{ transform: [{ scaleX: path.face }] }}>
        <Runner step={step} motion={motion} phase={path.phase} />
      </Animated.View>
    </Animated.View>
  );
}

function TrailStop({
  item,
  index,
  last,
  y,
  step,
  day,
  w,
  target,
  motion,
  open,
}: {
  item: CalendarDate;
  index: number;
  last: boolean;
  y: Animated.Value;
  step: number;
  day: string;
  w: number;
  target: number;
  motion: boolean;
  open: () => void;
}) {
  const { t, ink, muted, d, clay, soft, paper } = useInk();
  const active = item.starts_on <= day && item.ends_on >= day;
  const done = item.ends_on < day;
  const left = index % 2 === 0;
  const edge = 43,
    rail = 24,
    spanX = w - 2 * edge,
    r = Math.min(50, spanX * 0.24);
  const middle = step / 2,
    offset = index * step;
  const road = d ? "#48342c" : "#f6d8be";
  const filled = d ? "#ff9969" : "#d86d40";
  const stripe = d ? "#211916" : "#fffaf4";
  const points = bendPoints(spanX, r);
  // The same distance samples drive both the figure and the paint. Reveal
  // each section using a clipped transform, keeping work on the native driver.
  const samples = useMemo(()=>runnerPath(w,step).input,[w,step]);
  function paint(x1:number,y1:number,x2:number,y2:number,begin:number,end:number) {
    const length=Math.hypot(x2-x1,y2-y1);
    if (!length) return null;
    const shift=y.interpolate({inputRange:[begin,end],outputRange:[-length-rail,0],extrapolate:"clamp"});
    return <View pointerEvents="none" key={begin} style={{
      position:"absolute",width:length+rail,height:rail,
      left:(x1+x2-length-rail)/2,top:(y1+y2-rail)/2,
      transform:[{rotate:Math.atan2(y2-y1,x2-x1)+"rad"}],overflow:"hidden",borderRadius:rail/2,
    }}>
      <Animated.View style={{height:rail,width:length+rail,borderRadius:rail/2,backgroundColor:filled,
        transform:[{translateX:shift}]}}/>
    </View>;
  }
  const near = (values: number[]) =>
    y.interpolate({
      inputRange: [offset - step, offset, offset + step],
      outputRange: values,
      extrapolate: "clamp",
    });
  const tree = scene(item.title);
  const height = (last ? step : step - r) - (index === 0 ? 0 : r);
  return (
    <View style={{ height: step, width: w, overflow: "visible", zIndex: 1001 - index }}>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          width: spanX,
          top: 0,
          left: edge,
          height: step,
          transform: [{ scaleX: left ? 1 : -1 }],
        }}
      >
        {/* The straight sections join directly to the preceding and following bends. */}
        {!last && (
          <>
            <View
              style={{
                position: "absolute",
                top: step - r,
                left: -rail / 2,
                width: r + rail / 2,
                height: r + rail / 2,
                borderBottomLeftRadius: r + rail / 2,
                borderBottomWidth: rail,
                borderLeftWidth: rail,
                borderColor: road,
              }}
            />
            <View
              style={{
                position: "absolute",
                top: step - rail / 2,
                left: r - 0.5,
                height: rail,
                width: spanX - 2 * r + 1,
                backgroundColor: road,
              }}
            />
            <View
              style={{
                position: "absolute",
                top: step - rail / 2,
                left: spanX - r,
                width: r + rail / 2,
                height: r + rail / 2,
                borderTopRightRadius: r + rail / 2,
                borderTopWidth: rail,
                borderRightWidth: rail,
                borderColor: road,
              }}
            />
            {points.slice(1).map((point,i)=>{
              const before=points[i]!;
              return paint(before.x,step-r+before.y,point.x,step-r+point.y,offset+samples[i+1]!,offset+samples[i+2]!);
            })}
            {points.slice(1, -1).map((p, i) => (
              <View
                key={i}
                style={{
                  position: "absolute",
                  left: p.x - 1.2,
                  top: step - r + p.y - 4.5,
                  width: 2.4,
                  height: 9,
                  borderRadius: 2,
                  backgroundColor: stripe,
                  transform: [{ rotate: Math.min(6, i + 1, 17 - i) * 15 + "deg" }],
                }}
              />
            ))}
          </>
        )}
      </View>
      {/* Keep the upper straight clear of the incoming bend. */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: (left ? edge : w - edge) - rail / 2,
          top: index === 0 ? 0 : r,
          width: rail,
          height,
          backgroundColor: road,
        }}
      >
        {index===0 ? <View style={{position:"absolute",width:rail,height:middle,backgroundColor:filled}}/> :
          paint(rail/2,0,rail/2,middle-r,offset-samples[1]!,offset)}
        {!last && paint(rail/2,middle-(index===0 ? 0 : r),rail/2,height,offset,offset+samples[1]!)}
        {Array.from({ length: Math.floor(height / 19) }, (_, i) => (
          <View
            key={i}
            style={{
              position: "absolute",
              top: i * 19 + 5,
              left: rail / 2 - 1.2,
              width: 2.4,
              height: 9,
              borderRadius: 2,
              backgroundColor: stripe,
            }}
          />
        ))}
      </View>
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: middle - 21,
          left: (left ? edge : w - edge) - 21,
          width: 42,
          height: 42,
          borderRadius: 22,
          borderWidth: 4,
          borderColor: paper,
          backgroundColor: active ? t.deepBrand : d ? "#41332d" : "#ffeee1",
          alignItems: "center",
          justifyContent: "center",
          opacity: motion ? near([1, 0, 1]) : index === target ? 0 : 1,
        }}
      >
        <Ionicons name={done ? "checkmark" : tree} color={active ? "white" : clay} size={19} />
      </Animated.View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.title + ", " + span(item) + (active ? ", current period" : "")}
        onPress={open}
        style={({ pressed }) => ({
          position: "absolute",
          left: left ? 83 : 15,
          right: left ? 15 : 83,
          top: r * 0.75,
          bottom: r * 0.75,
          justifyContent: "center",
          opacity: pressed ? 0.72 : 1,
        })}
      >
        <LinearGradient
          colors={active ? (d ? ["#462418", "#321d18"] : ["#ffebd9", "#ffdcc1"]) : [paper, paper]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0.4 }}
          style={{ borderRadius: 24, padding: 14, gap: 6 }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ fontFamily: t.font.bold, color: clay, letterSpacing: 1.1, fontSize: 10.5 }}>
              {active ? "●  NOW" : (done ? "DONE" : "STOP") + "  " + String(index + 1).padStart(2, "0")}
            </Text>
            <View style={{ flex: 1 }} />
            <Animated.View style={{ transform: [{ translateY: motion ? near([9, 0, -9]) : 0 }] }}>
              <Ionicons name={tree} size={22} color={tree === "leaf" ? (d ? "#aec8a6" : "#447459") : clay} />
            </Animated.View>
          </View>
          <Text
            numberOfLines={3}
            style={{
              color: ink,
              fontFamily: t.font.displayStrong,
              fontSize: 20,
              lineHeight: 23,
              letterSpacing: -0.35,
            }}
          >
            {item.title}
          </Text>
          <Text
            style={{
              color: active ? (d ? "#ffddce" : "#74422f") : muted,
              fontFamily: t.font.medium,
              fontSize: 12.5,
              lineHeight: 18,
            }}
          >
            {span(item)}
          </Text>
          {!!item.semester && (
            <Text numberOfLines={1} style={{ color: muted, fontFamily: t.font.body, fontSize: 11 }}>
              {item.semester}
            </Text>
          )}
        </LinearGradient>
      </Pressable>
    </View>
  );
}

function CampusEdge({
  h,
  w,
  end = false,
  right = false,
}: {
  h: number;
  w: number;
  end?: boolean;
  right?: boolean;
}) {
  const { t, d, ink, clay, paper } = useInk();
  const x = right ? w - 43 : 43;
  return (
    <View style={{ height: h, width: w, overflow: "hidden", justifyContent: "center", alignItems: "center" }}>
      <LinearGradient
        colors={d ? ["#1d2a22", "#232019"] : ["#ddebd9", "#fff0df"]}
        style={{ position: "absolute", width: "100%", height: h }}
      >
        <View
          style={{
            position: "absolute",
            width: w * 1.5,
            height: 16,
            top: h * 0.34,
            left: -w * 0.2,
            backgroundColor: paper,
            opacity: 0.8,
            transform: [{ rotate: "-9deg" }],
          }}
        />
        <View
          style={{
            position: "absolute",
            width: 18,
            height: h * 1.5,
            top: -30,
            right: w * 0.24,
            backgroundColor: paper,
            opacity: 0.6,
            transform: [{ rotate: "21deg" }],
          }}
        />
        {Array.from({ length: Math.ceil(h / 75) * 5 }, (_, i) => {
          const column = i % 5,
            left = (column * w) / 5 + 11,
            top = Math.floor(i / 5) * 75 + 9;
          return (
            <View key={i} style={{ position: "absolute", left, top, transform: [{ rotate: "-9deg" }] }}>
              {i % 4 !== 2 && (
                <View
                  style={{
                    width: w * 0.105,
                    height: 25 + (i % 3) * 8,
                    backgroundColor: d ? "#594437" : i % 2 ? "#cd9378" : "#d9ae90",
                    borderRadius: 4,
                    borderWidth: 3,
                    borderColor: d ? "#755746" : "#f6cfad",
                    borderBottomWidth: 6,
                  }}
                >
                  <View style={{ marginTop: 6, height: 3, backgroundColor: "#fff4e950" }} />
                </View>
              )}
              {[0, 1, 2].map((j) => (
                <View
                  key={j}
                  style={{
                    position: "absolute",
                    top: 27 + 7 * j,
                    left: 32 + j * 7,
                    width: 17,
                    height: 17,
                    borderRadius: 10,
                    borderBottomWidth: 3,
                    borderColor: d ? "#2f4732" : "#8bb083",
                    backgroundColor: d ? "#426348" : j === 1 ? "#98c48b" : "#b1d19a",
                  }}
                />
              ))}
            </View>
          );
        })}
      </LinearGradient>
      <View
        style={{
          position: "absolute",
          left: x - 12,
          width: 24,
          height: h,
          backgroundColor: d ? "#7e5037" : "#e7996f",
          alignItems: "center",
          gap: 9,
          paddingTop: 6,
        }}
      >
        {Array.from({ length: Math.ceil(h / 19) }, (_, i) => (
          <View key={i} style={{ backgroundColor: paper, height: 10, width: 2 }} />
        ))}
      </View>
      {end && (
        <View
          style={{
            width: 48,
            height: 24,
            position: "absolute",
            left: x - 24,
            top: h * 0.5 - 12,
            flexDirection: "row",
            flexWrap: "wrap",
          }}
        >
          {Array.from({ length: 18 }, (_, i) => (
            <View
              key={i}
              style={{
                width: 8,
                height: 8,
                backgroundColor: (i + Math.floor(i / 6)) % 2 ? "white" : "#2d2826",
              }}
            />
          ))}
        </View>
      )}
      <View
        style={{
          flexDirection: "row",
          gap: 7,
          alignItems: "center",
          backgroundColor: paper,
          paddingHorizontal: 17,
          paddingVertical: 9,
          borderRadius: 22,
        }}
      >
        <Ionicons name={end ? "flag" : "school"} color={clay} size={19} />
        <Text style={{ fontFamily: t.font.bold, color: ink, fontSize: 15 }}>
          {end ? "Finish line" : "Resumption"}
        </Text>
      </View>
    </View>
  );
}

export function AcademicRoadmap({ events }: { events: CalendarDate[] }) {
  const { t, ink, clay, paper, muted, pale } = useInk(),
    reduced = useReducedMotionPreference();
  const [day, update] = useState(() => campusDay());
  const [size, resize] = useState({ w: 0, h: 0 });
  const { fontScale } = useWindowDimensions();
  const list = useRef<FlatList<CalendarDate>>(null);
  const [chosen, show] = useState("");
  const { index, status } = trailFocus(events, day);
  const step = Math.round((size.w < 355 ? 267 : 245) * Math.max(1, fontScale));
  const ready = size.h > 0;
  const todayStop = trailPosition(events,day);
  const focus = todayStop * step;
  const offset = useRef(new Animated.Value(focus)).current;
  const row = events.find((e) => e.id === chosen) ?? events[index];
  useEffect(() => {
    const timer = setInterval(() => update(campusDay()), 30000);
    return () => clearInterval(timer);
  }, []);
  const lastSnap = useRef(todayStop),
    position = useRef(focus),
    start = useRef(focus);
  const frame = useRef<number | null>(null),
    idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  function cancelTravel() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    if (idle.current !== null) clearTimeout(idle.current);
    frame.current = null;
    idle.current = null;
  }
  function arrive(stop: number) {
    if (lastSnap.current !== stop && !reduced) void selectionAsync();
    lastSnap.current = stop;
    show(stop === todayStop ? "" : events[Math.round(stop)]!.id);
  }
  function travel(stop: number) {
    if (stop < 0 || stop >= events.length) return;
    cancelTravel();
    const destination = stop * step;
    const jump = (value: number) => {
      position.current = value;
      list.current?.scrollToOffset({ offset: value, animated: false });
    };
    if (reduced || Math.abs(destination - position.current) < 1) {
      jump(destination);
      arrive(stop);
      return;
    }
    let begun: number | undefined;
    let from = position.current;
    function drive(now: number) {
      begun ??= now;
      const progress = trailProgress(now - begun, (destination - from) / step);
      if (!progress) from = position.current;
      else jump(from + (destination - from) * progress);
      if (progress < 1) frame.current = requestAnimationFrame(drive);
      else {
        frame.current = null;
        arrive(stop);
      }
    }
    frame.current = requestAnimationFrame(drive);
  }
  useEffect(() => {
    if (!ready) return;
    cancelTravel();
    lastSnap.current = todayStop;
    position.current = focus;
    show("");
    offset.setValue(focus);
    frame.current = requestAnimationFrame(() => {
      list.current?.scrollToOffset({ offset: focus, animated: false });
      frame.current = null;
    });
    return cancelTravel;
  }, [ready, focus, offset, index, events[index]?.id, events.length, step, reduced,todayStop]);
  const trackScroll = (y: number) => {
    position.current = y;
    if (Platform.OS !== "web" || frame.current !== null) return;
    if (idle.current !== null) clearTimeout(idle.current);
    // Wheel and trackpad gestures do not always emit a native drag-end event.
    if (Math.abs(y - lastSnap.current * step) > 0.75) {
      idle.current = setTimeout(
        () => travel(trailDestination(lastSnap.current * step, y, step, events.length)),
        100,
      );
    }
  };
  const pad = Math.max(0, (size.h - step) / 2);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: paper }}>
      <View style={{ flex: 1, maxWidth: 560, width: "100%", alignSelf: "center" }}>
        <View
          style={{
            flexDirection: "row",
            gap: 6,
            paddingHorizontal: 10,
            alignItems: "center",
            paddingVertical: 5,
          }}
        >
          <IconKey
            icon="arrow-back"
            label="Go back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
          />
          <Text style={{ flex: 1, color: ink, fontFamily: t.font.displayStrong, fontSize: 21 }}>
            Academic calendar
          </Text>
          <BreakEditor events={events}/>
        </View>
        <SyncStatus path="/v1/calendar" />
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: 20,
            paddingBottom: 10,
            borderBottomWidth: 1,
            borderColor: pale,
          }}
        >
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ fontFamily: t.font.bold, fontSize: 11, color: clay, letterSpacing: 1 }}>
              {chosen ? "SELECTED" : status.toUpperCase() + " · " + stamp(day, true)}
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.84}
              style={{ fontFamily: t.font.displayStrong, color: ink, fontSize: 19 }}
            >
              {row?.title}
            </Text>
            {row && <Text style={{ color: muted, fontFamily: t.font.body, fontSize: 12 }}>{span(row)}</Text>}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => travel(todayStop)}
            style={{
              backgroundColor: pale,
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 17,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Ionicons name="locate-outline" color={clay} size={18} />
            <Text style={{ fontFamily: t.font.bold, color: clay }}>Today</Text>
          </Pressable>
        </View>
        <View
          style={{ flex: 1, overflow: "hidden" }}
          onLayout={(e) => {
            const { width: w, height: h } = e.nativeEvent.layout;
            resize({ w, h });
          }}
        >
          {!!size.w && !!size.h && (
            <Animated.FlatList
              ref={list}
              data={events}
              keyExtractor={(r) => r.id}
              ListHeaderComponent={<CampusEdge h={pad} w={size.w} />}
              ListFooterComponent={<CampusEdge h={pad} w={size.w} end right={events.length % 2 === 0} />}
              decelerationRate={0}
              onScrollBeginDrag={(e) => {
                cancelTravel();
                start.current = e.nativeEvent.contentOffset.y;
              }}
              onScrollEndDrag={(e) => {
                const y = e.nativeEvent.contentOffset.y;
                position.current = y;
                travel(trailDestination(start.current, y, step, events.length, e.nativeEvent.velocity?.y));
              }}
              getItemLayout={(_, i) => ({ length: step, offset: pad + i * step, index: i })}
              initialNumToRender={6}
              windowSize={5}
              removeClippedSubviews={false}
              scrollEventThrottle={16}
              onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: offset } } }], {
                useNativeDriver: Platform.OS !== "web",
                listener: (event: { nativeEvent: { contentOffset: { y: number } } }) =>
                  trackScroll(event.nativeEvent.contentOffset.y),
              })}
              showsVerticalScrollIndicator={false}
              bounces={false}
              renderItem={({ item, index: i }) => (
                <TrailStop
                  item={item}
                  index={i}
                  target={lastSnap.current}
                  last={i === events.length - 1}
                  day={day}
                  open={() => travel(i)}
                  motion={!reduced}
                  y={offset}
                  step={step}
                  w={size.w}
                />
              )}
            />
          )}
          {size.w > 86 && size.h > 0 && events.length > 0 && (
            <TrailRunner
              width={size.w}
              center={pad + step / 2}
              step={step}
              count={events.length}
              scroll={offset}
              motion={!reduced}
              target={lastSnap.current}
            />
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}
