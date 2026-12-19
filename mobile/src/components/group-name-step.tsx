import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Switch, Text, View } from "react-native";
import { ToolPage } from "./toolkit";
import { Action, Field, row, useCampus } from "./campus-ui";
import { useReducedMotionPreference } from "./visual-system";

export function GroupNameStep({
  name, description, manual, onName, onDescription, onManual, onBack, onCreate, busy, status,
}: {
  name: string; description: string; manual: boolean; onName: (v: string) => void;
  onDescription: (v: string) => void; onManual: (v: boolean) => void;
  onBack: () => void; onCreate: () => void; busy: boolean; status: ReactNode;
}) {
  const { title, sub, label, t, clay, line } = useCampus();
  const [details, setDetails] = useState(false);
  const enter = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotionPreference();
  const valid = name.trim().length >= 3;
  useEffect(() => {
    if (reduced) {
      enter.setValue(1);
      return;
    }
    enter.setValue(0);
    const anim = Animated.timing(enter, { toValue: 1, duration: 250, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
  }, [enter, details, reduced]);

  return (
    <ToolPage title="New group chat" onBack={() => {
      if (busy) return;
      if (details) setDetails(false);
      else onBack();
    }}>
      <View style={{ ...row, marginVertical: 16 }}>
        {[true, details].map((done, i) =>
          <View key={i} style={{ flex: 1, borderRadius: 4, height: 4, backgroundColor: done ? clay : line }} />
        )}
      </View>
      <Animated.View style={{ gap: 22, opacity: enter, transform: [{ translateX: enter.interpolate({
        inputRange: [0, 1], outputRange: [details ? 28 : -28, 0],
      }) }] }}>
        {details ? <>
          <Text accessibilityRole="header" style={{ ...title, fontSize: 30, lineHeight: 37 }}>{name.trim()}</Text>
          <Field title="Description · optional" placeholder="What brings everyone together?"
            multiline maxLength={500} editable={!busy} value={description} onChangeText={onDescription} />
          <View style={row}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={label}>Approve manually</Text>
              <Text style={sub}>{manual ? "You review each request to join by link." :
                "Anyone at your school with an invite link can join. This chat stays out of Explore."}</Text>
            </View>
            <Switch disabled={busy} accessibilityLabel="Approve manually" value={manual} onValueChange={onManual} />
          </View>
          {status}
          <Action text={busy ? "Creating…" : "Create group chat"} disabled={!valid || busy} onPress={onCreate} />
        </> : <>
          <Text accessibilityRole="header" style={{ ...title, fontSize: 31, lineHeight: 41 }}>
            What would you like to call your <Text style={{ fontFamily: t.font.calligraphy, color: clay, fontSize: 38 }}>group chat?</Text>
          </Text>
          <Field title="Group name" autoFocus placeholder="At least 3 characters" returnKeyType="next"
            onSubmitEditing={() => valid && setDetails(true)} maxLength={90} value={name} onChangeText={onName} />
          <Action text="Next" icon="arrow-forward" disabled={!valid} onPress={() => setDetails(true)} />
        </>}
      </Animated.View>
    </ToolPage>
  );
}
