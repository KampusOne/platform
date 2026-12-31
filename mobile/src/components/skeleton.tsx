import { type ReactNode, useEffect } from "react";
import { AccessibilityInfo, Animated, AppState, Easing, StyleSheet, View, type ColorValue, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import { useThemeStyles } from "@/src/lib/appearance";

import { useReadingPreferences } from "@/src/lib/reading-preferences";

// One native clock drives the placeholders on screen. Mounted lists never
// spawn per-row animation timers or individual accessibility listeners.
const phase = new Animated.Value(0);
const pulse = phase.interpolate({inputRange:[0,.5,1],outputRange:[1,.46,1]});
let subscribers = 0;
let detach: (()=>void) | undefined;
function startPulse() {
  let live = true, reduced = true, foreground = AppState.currentState === "active";
  let run: Animated.CompositeAnimation | undefined;
  function sync() {
    if (!live || reduced || !foreground) {
      run?.stop();
      run = undefined;
      phase.setValue(0);
    } else if (!run) {
      run = Animated.loop(Animated.timing(phase, {
        toValue:1, duration:1500, easing:Easing.linear, isInteraction:false, useNativeDriver:true,
      }));
      run.start();
    }
  }
  let received = false;
  const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", value=>{
    received=true; reduced=value; sync();
  });
  const app = AppState.addEventListener("change",state=>{foreground=state==="active";sync();});
  void AccessibilityInfo.isReduceMotionEnabled().then(value=>{
    if (live && !received) { reduced=value;sync(); }
  }).catch(()=>{});
  return ()=>{ live=false; motion.remove();app.remove();sync(); };
}
function usePulse() {
  const {reduceMotion} = useReadingPreferences();
  useEffect(()=>{
    if (reduceMotion) return;
    subscribers++;
    if (subscribers===1) detach=startPulse();
    return ()=>{
      if (--subscribers===0) { detach?.();detach=undefined; }
    };
  }, [reduceMotion]);
  return reduceMotion ? 1 : pulse;
}
export function SkeletonBlock({ width = "100%", height = 14, radius = 6, style }: {
  width?: DimensionValue; height?: DimensionValue; radius?: number; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useThemeStyles(() => ({}));
  const opacity=usePulse();
  return <Animated.View accessible={false} pointerEvents="none" style={[{ backgroundColor: theme.surfaceMuted, width, height, borderRadius: radius }, style, {opacity}]} />;
}
function LoadingRegion({ children, label, style }: { children: ReactNode; label: string; style?: StyleProp<ViewStyle> }) {
  return <View accessibilityLabel={label} accessibilityState={{ busy: true }} style={style}>{children}</View>;
}
export function FeedSkeleton({ count = 3 }: { count?: number }) {
  return <LoadingRegion label="Loading posts" style={styles.feed}>
    {Array.from({ length: count }, (_, i) => <View key={i} style={styles.post}>
      <SkeletonBlock width={38} height={38} radius={19} />
      <View style={styles.copy}><SkeletonBlock width="56%" /><SkeletonBlock /><SkeletonBlock width="84%" />
        {i === 0 ? <SkeletonBlock height={155} radius={12} /> : null}
        <View style={styles.actions}>{[0, 1, 2, 3, 4].map((n) => <SkeletonBlock key={n} width={26} height={10} />)}</View>
      </View>
    </View>)}
  </LoadingRegion>;
}
export function ProfileSkeleton() {
  const { theme } = useThemeStyles(() => ({}));
  return <LoadingRegion label="Loading profile" style={styles.profile}>
    <SkeletonBlock height={108} radius={0} />
    <View style={[styles.identity, {backgroundColor: theme.surface}]}>
      <SkeletonBlock width={88} height={88} radius={44} style={{marginTop:-44,borderWidth:4,borderColor:theme.surface}} />
      <SkeletonBlock width="55%" height={24} />
      <SkeletonBlock width="34%" height={12} />
      <View style={styles.actions}><SkeletonBlock width="28%" /><SkeletonBlock width={24} height={20} /></View>
      <SkeletonBlock width="84%" height={12} />
      <View style={styles.actions}>{[0,1,2].map(n=><SkeletonBlock key={n} width="24%" />)}</View>
      <SkeletonBlock height={84} radius={18} />
      <View style={styles.actions}>{[0,1,2,3].map(n=><SkeletonBlock key={n} width="19%" height={16} />)}</View>
      <FeedSkeleton count={1} />
    </View>
  </LoadingRegion>;
}
export function ListSkeleton({ count = 3 }: { count?: number }) {
  return <LoadingRegion label="Loading content" style={styles.list}>{Array.from({ length: count }, (_, i) =>
    <View key={i} style={styles.row}><SkeletonBlock width={44} height={44} radius={10} /><View style={styles.copy}><SkeletonBlock width="65%" /><SkeletonBlock width="90%" /></View></View>)}</LoadingRegion>;
}
export function ScreenSkeleton({ variant, compact }: { variant?: string; compact?: boolean } = {}) {
  const { theme } = useThemeStyles(() => ({}));
  if (variant === "timetable") return <LoadingRegion label="Loading timetable" style={[styles.list,{paddingHorizontal:16}]}>
    {!compact && <>
      <SkeletonBlock height={25} width="49%"/>
      <View style={styles.actions}>{Array.from({length:7},(_,i)=><SkeletonBlock key={i} width="12%" height={58} radius={14}/>)}</View>
    </>}
    <SkeletonBlock width="30%" height={23}/>
    {[0,1,2].map(i=><View key={i} style={{gap:10}}>
      <SkeletonBlock width="37%" height={12}/>
      <View style={[styles.row,{paddingVertical:9}]}>
        <SkeletonBlock width={48} height={52} radius={14}/>
        <View style={styles.copy}><SkeletonBlock width="78%" height={17}/><SkeletonBlock width="55%" height={13}/></View>
      </View>
    </View>)}
  </LoadingRegion>;
  if (variant === "profile") return <ProfileSkeleton />;
  if (variant === "feed") return <FeedSkeleton count={compact ? 2 : 3} />;
  if (variant === "list") return <ListSkeleton count={compact ? 3 : 6} />;
  if (variant === "dashboard") return <LoadingRegion label="Loading activity" style={styles.list}>
    <SkeletonBlock height={110} radius={20} />
    <View style={styles.actions}>{Array.from({length:7},(_,i)=><SkeletonBlock key={i} width="11%" height={44} radius={14}/>)}</View>
    <ListSkeleton count={2} />
  </LoadingRegion>;
  if (variant === "learning") return <LoadingRegion label="Loading guidelines" style={styles.list}>
    {[0,1,2].map(n => <View key={n} style={{gap:10}}>
      <SkeletonBlock width="44%" height={20} /><SkeletonBlock /><SkeletonBlock /><SkeletonBlock width="68%" />
    </View>)}
  </LoadingRegion>;
  if (compact) return <ListSkeleton count={2} />;
  return <LoadingRegion label="Loading page" style={[styles.screen, { backgroundColor: theme.canvas }]}>
    <SkeletonBlock width="48%" height={28} /><SkeletonBlock width="72%" />
    <SkeletonBlock height={152} radius={14} /><ListSkeleton count={4} />
  </LoadingRegion>;
}
/** Small actions retain their touch target. Page reads use a matching layout above. */
export function InlineLoading({ color, size, style }: { color?: ColorValue; size?: number | "small" | "large"; style?: StyleProp<ViewStyle> }) {
  const { theme } = useThemeStyles(() => ({}));
  const opacity=usePulse();
  const side = size==="large" ? 32 : typeof size==="number" ? Math.max(size,12) : 18;
  const unit = Math.floor((side-3)/2);
  return <Animated.View accessibilityLabel="Working" accessibilityState={{busy:true}} pointerEvents="none"
    style={[{width:side,height:side,alignSelf:"center",alignItems:"center",justifyContent:"center",gap:3},style,{opacity}]}>
    {[0,1].map(row=><View key={row} style={{flexDirection:"row",gap:3}}>
      {[0,1].map(column=><View key={column} style={{width:unit,height:unit,borderRadius:unit*.3,
        opacity:row===column?1:.48,backgroundColor:color??theme.accentText}}/>)}
    </View>)}
  </Animated.View>;
}
const styles = StyleSheet.create({
  screen: { width: "100%", maxWidth: 540, alignSelf: "center", padding: 24, paddingTop: 24, gap: 18, flex: 1 },
  feed: { width: "100%" }, post: { flexDirection: "row", gap: 9, paddingVertical: 16 }, copy: { flex: 1, gap: 10 },
  actions: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10 },
  list: { width: "100%", gap: 18, paddingVertical: 14 }, row: { flexDirection: "row", gap: 12, alignItems: "center" },
  profile: { width: "100%", maxWidth: 540, alignSelf: "center" }, identity: { paddingHorizontal: 20, marginTop: -20, borderTopLeftRadius: 28, borderTopRightRadius: 28, gap: 12 },
});
