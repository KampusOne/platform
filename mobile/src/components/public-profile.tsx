import { ProfileRefresh } from "./profile-rail";
import { type ReactNode, useState, useRef, useEffect } from "react";
import { Animated, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { isStudentAvatar } from "@/src/lib/student-avatars";
import { ProfileCoverGradient } from "./avatar-picker";
import { ProfileAvatar } from "./profile-avatar";
import { ImageViewer } from "./image-viewer";
import { MediaImage } from "./media-image";
import { SkeletonBlock } from "./skeleton";
import { useCampus, row } from "./campus-ui";
import { useReducedMotionPreference } from "./visual-system";
import { Reveal } from "./kira-design";

const banner = 132;
const inset = 18;
const portrait = 80;
const overlap = 37;

type Metric = { label: string; value: string | number; onPress?: () => void };
type Props = {
  refresh?: { active: boolean; pull: Animated.Value };
  name: string;
  cover: string | null;
  avatar: string | null;
  business?: boolean;
  owner: boolean;
  followed: boolean;
  pending: boolean;
  messaging: boolean;
  onFollow: () => void;
  onEdit: () => void;
  onMessage: () => void;
  biography: string | null;
  detail: string;
  stats: Metric[];
  children?: ReactNode;
  menu?: ReactNode;
  byline?: ReactNode;
  footer?: ReactNode;
};

export function PublicProfileSkeleton({ business = false }: { business?: boolean }) {
  const { t } = useCampus();
  return <View accessibilityLabel="Loading profile" accessibilityState={{ busy: true }}>
    <SkeletonBlock height={banner} radius={0} />
    <View style={{ paddingHorizontal: inset, gap: 13 }}>
      <View style={{ ...row, alignItems: "flex-end", marginTop: -overlap - 21, justifyContent: "space-between" }}>
        <View style={{ backgroundColor: t.surface, padding: 4, borderRadius: business ? 20 : 44 }}>
          <SkeletonBlock width={portrait} height={portrait} radius={business ? 16 : 36} />
        </View>
        <View style={row}><SkeletonBlock width={44} height={44} radius={22} /><SkeletonBlock width={96} height={44} radius={22} /></View>
      </View>
      <SkeletonBlock height={24} width="62%" />
      <SkeletonBlock width="34%" />
      <SkeletonBlock width="89%" />
      <SkeletonBlock width="72%" />
      <SkeletonBlock width="58%" height={20} radius={8} />
      <View style={{ ...row, justifyContent: "space-between", paddingVertical: 12 }}>
        <SkeletonBlock width="32%" height={19} /><SkeletonBlock width="22%" />
      </View>
      {business ? <View style={row}>
        <SkeletonBlock width="47%" height={170} radius={16} />
        <SkeletonBlock width="47%" height={170} radius={16} />
      </View> : <View style={{ ...row, alignItems: "flex-start" }}>
        <SkeletonBlock width={38} height={38} radius={19} />
        <View style={{ flex: 1, gap: 12 }}><SkeletonBlock width="56%" /><SkeletonBlock /><SkeletonBlock width="78%" /></View>
      </View>}
    </View>
  </View>;
}

function Biography({ value }: { value: string }) {
  const { copy, clay, label } = useCampus();
  const [open, setOpen] = useState(false);
  const long = value.length > 126 || value.split("\n").length > 3;
  return <View>
    <Text selectable style={copy} numberOfLines={long && !open ? 3 : undefined}>{value}</Text>
    {long ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
      onPress={() => setOpen(v => !v)} hitSlop={6} style={{ alignSelf: "flex-start", paddingVertical: 6 }}>
      <Text style={[label, { color: clay, fontSize: 13 }]}>{open ? "Show less" : "Read more"}</Text>
    </Pressable> : null}
  </View>;
}

export function PublicProfileHeader(props: Props) {
  const { t, line, pale, clay, ink, muted, title, label, sub } = useCampus();
  const [image, setImage] = useState<{ uri: string; label: string }>();
  const { name, cover, avatar, owner, followed, business } = props;
  const reduced = useReducedMotionPreference();
  const previous = useRef(followed);
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const changed = previous.current !== followed;
    previous.current = followed;
    if (!changed || reduced) { scale.setValue(1); return; }
    scale.setValue(0.94);
    const motion = Animated.spring(scale, { toValue: 1, friction: 6, useNativeDriver: true });
    motion.start();
    return () => motion.stop();
  }, [followed, reduced, scale]);
  const filled = !owner && !followed;
  const main = owner ? "Edit profile" : followed ? "Following" : "Follow";
  const message = business ? "Contact agent" : "Message";
  const canView = Boolean(avatar && !isStudentAvatar(avatar));
  return <Reveal>
    <View style={{ height: banner, overflow:"hidden" }}>
      {cover ? <Pressable accessibilityRole="button" accessibilityLabel="View cover photo"
        onPress={() => setImage({ uri: cover, label: name + "’s cover photo" })}>
        <MediaImage uri={cover} accessibilityLabel={name + " cover"} resizeMode="cover" style={{ width: "100%", height: banner }} />
      </Pressable> : <ProfileCoverGradient />}
      {props.refresh && <ProfileRefresh cover={cover} {...props.refresh} />}
      {props.menu ? <View style={{ position: "absolute", top: 10, right: 13 }}>{props.menu}</View> : null}
    </View>
    <View style={{ marginTop: -overlap - 21, paddingHorizontal: inset, paddingBottom: 12, gap: 8 }} pointerEvents="box-none">
      <LinearGradient pointerEvents="none" colors={business ? [pale, t.surface] : [t.surface, t.surface]} start={{x:0,y:0}} end={{x:0.55,y:0.85}}
        style={{ position: "absolute", left: 0, right: 0, top: overlap, bottom: 0, borderTopLeftRadius:28, borderTopRightRadius:28 }} />
      <View pointerEvents="box-none" style={{ ...row, justifyContent: "space-between", flexWrap: "wrap", alignItems: "flex-end" }}>
        <Pressable accessibilityRole={canView ? "button" : "image"} accessibilityLabel={canView ? "View profile photo" : name}
          disabled={!canView} onPress={() => setImage({ uri: avatar!, label: name + "’s profile photo" })}
          style={{ padding: 4, borderRadius: business ? 20 : 44, backgroundColor: t.surface }}>
          <ProfileAvatar name={name} imageUrl={avatar} size={portrait} square={Boolean(business)} />
        </Pressable>
        <View style={{ ...row, gap: 8, flexWrap: "wrap", justifyContent: "flex-end", paddingTop: overlap + 4 }}>
          {!owner ? <Pressable accessibilityRole="button" accessibilityLabel={message}
            accessibilityState={{ busy: props.messaging }} disabled={props.messaging} onPress={props.onMessage}
            style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center",
              borderWidth: 1, borderColor: line, backgroundColor: t.surface, opacity: pressed || props.messaging ? 0.55 : 1 })}>
            <Ionicons name="chatbubble-ellipses-outline" color={ink} size={20} />
          </Pressable> : null}
          <Animated.View style={{ transform: [{ scale }] }}>
          <Pressable accessibilityRole="button" accessibilityLabel={main} accessibilityHint={followed && !owner ? "Unfollow this account" : undefined}
            accessibilityState={{ busy: props.pending, selected: followed && !owner }} disabled={props.pending}
            onPress={owner ? props.onEdit : props.onFollow}
            style={({ pressed }) => ({ ...row, gap: 6, minHeight: 44, paddingHorizontal: 16, justifyContent: "center",
              borderRadius: 24, borderWidth: 1, backgroundColor: filled ? "#A54329" : t.surface, borderColor: filled ? "#A54329" : line,
              opacity: props.pending ? 0.6 : pressed ? 0.8 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
            <Ionicons name={owner ? "create-outline" : followed ? "checkmark" : "add"} color={filled ? "white" : clay} size={17} />
            <Text style={[label, { color: filled ? "white" : ink, fontSize: 13 }]}>{main}</Text>
          </Pressable>
          </Animated.View>
        </View>
      </View>
      <View style={{ gap: 2 }}>
        <View style={[row, { gap: 6 }]}>
          <Text style={[title, { fontSize: 24, lineHeight: 30, flexShrink: 1 }]}>{name}</Text>
          {props.children}
        </View>
        {props.byline}
      </View>
      {props.biography?.trim() ? <Biography value={props.biography.trim()} /> : null}
      {props.detail ? <View style={[row, { gap: 7, alignItems: "flex-start" }]}>
        <Ionicons name={business ? "location-outline" : "school-outline"} color={muted} size={16} />
        <Text style={[sub, { flex: 1 }]}>{props.detail}</Text>
      </View> : null}
      <View style={{ ...row, flexWrap: "wrap", gap: 17 }}>
        {props.stats.map(stat => <Pressable key={stat.label} accessibilityRole={stat.onPress ? "button" : "text"}
          accessibilityLabel={(stat.onPress ? "View " : "") + stat.value + " " + stat.label.toLowerCase()}
          disabled={!stat.onPress} onPress={stat.onPress}
          style={({ pressed }) => ({ flexDirection: "row", minHeight: 36, gap: 5, justifyContent: "center", alignItems: "center", opacity: pressed ? 0.55 : 1 })}>
          <Text style={[label, { fontSize: 14, color: ink }]}>{stat.value}</Text>
          <Text style={[sub, { textAlign: "center" }]}>{stat.label}</Text>
        </Pressable>)}
      </View>
      {props.footer}
    </View>
    {image ? <ImageViewer uri={image.uri} label={image.label} onClose={() => setImage(undefined)} /> : null}
  </Reveal>;
}
