import { useEffect, useRef, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import { useAuth } from "@/src/auth/auth-context";
import { ToolPage, ToolField, ToolButton } from "@/src/components/toolkit";
import {
  creatorState,
  type CreatorRole,
  type CreatorState,
} from "@/src/components/creator-access";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { useAppearance } from "@/src/lib/appearance";
import { pickAndUpload } from "@/src/lib/uploads";
import { api } from "@/src/lib/api";
import { selectedActivityDate } from "@/src/lib/campus-activity-date";

const headers = {
  VENDOR: [
    "Open your shop",
    "Give your shop its own name and photo. Set your pickup point before listing your first product.",
  ],
  TUTOR: [
    "Start teaching",
    "Share what you know with students on your campus. Your teaching profile is separate from your student profile.",
  ],
  RIDER: [
    "Ride on campus",
    "Tell the team where you can deliver. You can start accepting jobs after approval.",
  ],
} as const;
const normalize = (s: string) =>
  s.replace(/[\s()-]/g, "").replace(/^0/, "+234");
function ageAt(date: string) {
  const d = selectedActivityDate(date, "12:00"),
    today = new Date();
  if (!d) return -1;
  return (
    today.getFullYear() -
    d.getFullYear() -
    (today.getMonth() < d.getMonth() ||
    (today.getMonth() === d.getMonth() && today.getDate() < d.getDate())
      ? 1
      : 0)
  );
}
export default function Join() {
  const { user } = useAuth();
  const { role, verify } = useLocalSearchParams<{
    role?: string;
    verify?: string;
  }>();
  const selected = role === "TUTOR" || role === "RIDER" ? role : "VENDOR";
  return (
    <Form
      key={[user?.id, user?.universityId, selected, verify].join(".")}
      role={selected}
      verify={verify === "1" || selected === "RIDER"}
    />
  );
}
function Form({ role, verify: requestedVerification }: { role: CreatorRole; verify: boolean }) {
  const { theme: t } = useAppearance(),
    { profile } = useAuth();
  const [info, set] = useState<CreatorState | null | undefined>(),
    [reload, retry] = useState(0);
  const [step, go] = useState(0),
    [busy, working] = useState(false),
    [issue, error] = useState("");
  const [values, update] = useState<Record<string, string>>({
    legalName: [profile?.first_name, profile?.last_name]
      .filter(Boolean)
      .join(" "),
    matricNumber: profile?.matriculation_number ?? "",
    department: profile?.department_name ?? "",
    displayName: role === "RIDER" ? (profile?.display_name ?? "") : "",
    campus: profile?.university_name ?? "",
  });
  const [accepted, consent] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const lock = useRef(false),
    request = useRef(randomUUID());
  const v = (key: string) => values[key] ?? "";
  const setValue = (key: string, value: string) => {
    request.current = randomUUID();
    update((o) => ({ ...o, [key]: value }));
  };
  const seller = role === "VENDOR",
    rider = role === "RIDER",
    age = ageAt(v("birthDate"));
  const verify = requestedVerification || !!(info && ["NEEDS_CORRECTION","REJECTED"].includes(info.application));
  const pending = info && ["SUBMITTED", "IN_REVIEW"].includes(info.application);
  const caption = {
    color: t.textMuted,
    fontFamily: t.font.body,
    fontSize: 14,
    lineHeight: 21,
  };
  const heading = {
    color: t.text,
    fontFamily: t.font.displayStrong,
    fontSize: 24,
    letterSpacing: -0.5,
  };
  const label = seller
    ? "Business name"
    : rider
      ? "Rider name"
      : "Teaching name";
  useEffect(() => {
    const controller = new AbortController();
    error("");
    void creatorState(role, controller.signal, true, profile?.university_id)
      .then((r) => {
        if (controller.signal.aborted) return;
        setLegacy(r.legacy === true);
        set(r.state);
        if (r.state?.name)
          update((old) => ({ ...old, displayName: r.state!.name, phone:r.state!.phone??old.phone??"", statement:r.state!.statement??old.statement??"" }));
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          error(e instanceof Error && e.message ? e.message : "We couldn’t check your profile. Your details are still here.");
      });
    return () => controller.abort();
  }, [role, reload, profile?.university_id]);
  function field(
    key: string,
    label: string,
    placeholder = "",
    mode: "text" | "phone" | "number" | "long" | "email" = "text",
  ) {
    return (
      <ToolField
        label={label}
        placeholder={placeholder}
        value={v(key)}
        onChangeText={(value) => setValue(key, value)}
        keyboardType={
          mode === "phone"
            ? "phone-pad"
            : mode === "number"
              ? "number-pad"
              : mode === "email"
                ? "email-address"
                : "default"
        }
        editable={!busy}
        autoComplete="off"
        autoCorrect={false}
        secureTextEntry={key === "nin"}
        multiline={mode === "long"}
        maxLength={
          key === "nin"
            ? 11
            : mode === "long"
              ? 1000
              : key === "birthDate"
                ? 10
                : 120
        }
      />
    );
  }
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    working(true);
    error("");
    try {
      await work();
    } catch (e) {
      error(e instanceof Error ? e.message : "Please try again.");
    } finally {
      lock.current = false;
      working(false);
    }
  }
  function upload(key: string, title: string) {
    return (
      <ToolButton
        secondary
        disabled={busy}
        label={(v(key) ? "✓ Replace " : "Choose ") + title}
        onPress={() =>
          void run(async () => {
            const saved = await pickAndUpload(
              key === "avatar" ? "product" : "kyc",
            );
            if (saved) setValue(key, saved.id);
          })
        }
      />
    );
  }
  async function next() {
    if (!profile?.university_id)
      throw Error("Choose your university in Settings first.");
    if (v("displayName").trim().length < 2 || v("statement").trim().length < 20)
      throw Error(
        "Give your profile a name and describe your work in at least 20 characters.",
      );
    if (!/^\+234[789]\d{9}$/.test(normalize(v("phone"))))
      throw Error("Enter a Nigerian phone number.");
    if (age < 16 || age > 110)
      throw Error(
        "Use YYYY-MM-DD for your date of birth. You must be at least 16.",
      );
    if (legacy) {
      const latest = await creatorState(role, new AbortController().signal, true, profile.university_id);
      if (latest.legacy) throw Error("New profiles and identity checks are paused for your campus. Your details are still on this screen.");
      setLegacy(false);
      set(latest.state);
      if (latest.state) return;
    }
    if (verify && step === 0) {
      const readiness = await api<{privateIdentityReady:boolean}>("/v1/applications/requirements", {cache:"no-store"});
      if (!readiness.privateIdentityReady) throw Error("Secure identity checks are paused. You can return here to continue.");
      go(1);
      return;
    }
    if (!accepted)
      throw Error("Read and accept the responsibilities below to continue.");
    const common = {
      displayName: v("displayName"),
      statement: v("statement"),
      birthDate: v("birthDate"),
    };
    if (!verify) {
      await api("/v1/agents/creator", {
        method: "POST",
        body: JSON.stringify({
          ...common,
          role,
          phone: normalize(v("phone")),
          acceptedTerms: true,
          avatarMediaId: v("avatar") || undefined,
        }),
      });
      await api("/v1/account/capabilities", { cache: "reload" }).catch(
        () => {},
      );
      router.replace({ pathname: "/agent", params: { role } });
      return;
    }
    if (!/^\d{11}$/.test(v("nin")) || !v("studentDocumentId"))
      throw Error("Enter your 11 digit NIN and attach your student ID.");
    if (
      !v("department") ||
      !v("matricNumber") ||
      !v("legalName") ||
      v("address").trim().length < 10
    )
      throw Error(
        "Complete your student and contact details. Include a full address.",
      );
    if (
      !v("emergencyContactName") ||
      !/^\+234[789]\d{9}$/.test(normalize(v("emergencyContactPhone")))
    )
      throw Error("Enter an emergency contact and phone number.");
    if (rider && !v("riderProof"))
      throw Error("Attach your bike or operating evidence for review.");
    if (role === "TUTOR" && (!v("subjects") || !v("levels")))
      throw Error("Choose the subjects and levels you teach.");
    const payload = {
      ...common,
      agentType: role,
      universityId: profile.university_id,
      legalName: v("legalName"),
      isStudent: true,
      phoneE164: normalize(v("phone")),
      address: v("address"),
      emergencyContactName: v("emergencyContactName"),
      emergencyContactPhone: normalize(v("emergencyContactPhone")),
      acceptedAgentTerms: true,
      termsAccepted: true,
      termsVersion: "2026-09-21",
      nin: v("nin"),
      clientRequestId: request.current,
      department: v("department"),
      matricNumber: v("matricNumber"),
      studentDocumentId: v("studentDocumentId"),
      campus: v("campus"),
      ...(age < 18
        ? {
            guardianName: v("guardianName"),
            guardianEmail: v("guardianEmail"),
            guardianPhone: normalize(v("guardianPhone")),
            guardianRelationship: v("guardianRelationship"),
          }
        : {}),
      ...(rider
        ? { riderDocumentIds: [v("riderProof")], serviceLocation: v("address") }
        : seller
          ? {
              businessName: v("displayName"),
              businessAddress: v("address"),
              businessCategories: [v("category") || "Other"],
              campusPermission: v("permission") || "REVIEW",
            }
          : {
              tutorSubjects: v("subjects")
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              tutorLevels: v("levels")
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              experience: v("statement"),
            }),
    };
    await api("/v1/applications", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    set({
      ...info,
      name: v("displayName"),
      application: "SUBMITTED",
      status: null,
      id: null,
      verified: false,
      note: null,
      allowance: 0,
      used: 0,
      official: false,
      avatar: null,
    });
    update({});
  }
  const status = pending
    ? "Under review"
    : info?.status && info.status!=="ACTIVE"
      ? "Paused"
      : info?.verified || info?.application === "APPROVED"
        ? "Verified"
        : !verify && info?.id ? "Profile ready" : null;
  return (
    <ToolPage
      title={
        verify && !rider
          ? "Verify identity"
          : rider
            ? "Rider application"
            : seller
              ? "My shop"
              : "My tutorials"
      }
      onBack={() => {
        if (busy) return;
        if (step && !pending) {
          go(0);
          error("");
        } else
          router.canGoBack()
            ? router.back()
            : router.replace("/(tabs)/profile");
      }}
    >
      <View style={{ gap: 15 }}>
        {info === undefined ? (
          issue ? (
            <ToolButton label="Try again" onPress={() => retry((x) => x + 1)} />
          ) : (
            <ScreenSkeleton variant="list" compact />
          )
        ) : status ? (
          <View style={{ gap: 15, paddingVertical: 40 }}>
            <Ionicons
              name={pending ? "time-outline" : "person-circle-outline"}
              size={42}
              color={t.accentText}
            />
            <Text style={heading}>{status}</Text>
            <Text style={caption}>
              {pending
                ? "Your application is with the KampusOne team. We’ll email you when it has been reviewed."
                : info?.name}
            </Text>
            <ToolButton
              label={pending || !info?.id ? "Done" : "Open dashboard"}
              onPress={() =>
                !pending && info?.id ? router.replace({pathname:"/agent", params:{role}}) : router.canGoBack()
                  ? router.back()
                  : router.replace("/(tabs)/profile")
              }
            />
          </View>
        ) : (
          <>
            {info?.note ? <Text style={caption}>{info.note}</Text> : null}
            {legacy && <Text style={caption}>New profiles and identity checks are paused for your campus. You can review your details here and check again before continuing.</Text>}
            {step === 0 ? (
              <>
                <View
                  style={{
                    borderRadius: 22,
                    overflow: "hidden",
                    backgroundColor: rider ? "#243937" : "#542B20",
                  }}
                >
                  <Image
                    source={
                      rider
                        ? require("../assets/brand-scenes/rider.png")
                        : seller
                          ? require("../assets/brand-scenes/campus-life.png")
                          : require("../assets/brand-scenes/tutorials.png")
                    }
                    style={{ width: "100%", height: 148 }}
                    resizeMode="cover"
                  />
                  <View style={{ padding: 18, gap: 7 }}>
                    <Text style={{ ...heading, color: "white" }}>
                      {verify && !rider
                        ? seller?"Your business details":"Your teaching details"
                        : headers[role][0]}
                    </Text>
                    <Text style={{ ...caption, color: "#FFF3E8" }}>
                      {verify && !rider
                        ? "Confirm your details before submitting your ID."
                        : headers[role][1]}
                    </Text>
                  </View>
                </View>
                {!verify && (
                  <>
                    <Text style={caption}>
                      Publish five{" "}
                      {seller ? "products" : "materials or sessions"} before
                      verification. Your personal photo stays separate.
                    </Text>
                    {!legacy && upload("avatar", "profile photo (optional)")}
                  </>
                )}
                {field("displayName", label)}
                {field(
                  "statement",
                  seller
                    ? "What do you sell?"
                    : rider
                      ? "Where do you ride?"
                      : "What do you teach?",
                  "Describe your work in 20 characters or more",
                  "long",
                )}
                {field("phone", "Phone number", "0800 000 0000", "phone")}
                {field("birthDate", "Birth date", "YYYY-MM-DD")}
              </>
            ) : (
              <>
                <Text style={heading}>Confirm your identity</Text>
                <Text style={caption}>
                  Your ID and NIN are private. Your application goes to a
                  reviewer.
                </Text>
                {field("legalName", "Full legal name")}
                {field("department", "Department")}
                {field("matricNumber", "Matric number")}
                {field("campus", "Campus")}
                {field(
                  "address",
                  seller ? "Business address" : "Address and service area",
                )}
                {field("emergencyContactName", "Emergency contact’s name")}
                {field("emergencyContactPhone", "Emergency phone", "", "phone")}
                {age < 18 && (
                  <>
                    {field("guardianName", "Guardian’s name")}
                    {field("guardianPhone", "Guardian’s phone", "", "phone")}
                    {field("guardianEmail", "Guardian’s email", "", "email")}
                    {field("guardianRelationship", "Relationship to guardian")}
                  </>
                )}
                {seller && (
                  <>
                    <Text style={caption}>Shop category</Text>
                    <View
                      style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}
                    >
                      {[
                        "Restaurant",
                        "Supermarket",
                        "Groceries",
                        "Fashion",
                        "Beauty",
                        "Electronics",
                        "Printing",
                        "Other",
                      ].map((item) => (
                        <Pressable
                          key={item}
                          accessibilityRole="radio"
                          accessibilityState={{
                            checked: (v("category") || "Other") === item,
                          }}
                          disabled={busy}
                          onPress={() => setValue("category", item)}
                          style={{
                            padding: 12,
                            borderRadius: 10,
                            backgroundColor:
                              (v("category") || "Other") === item
                                ? t.surfaceTint
                                : t.surface,
                          }}
                        >
                          <Text style={{ color: t.text }}>{item}</Text>
                        </Pressable>
                      ))}
                    </View>
                    <Text style={caption}>Campus selling permission</Text>
                    {(["REVIEW", "GRANTED", "NOT_REQUIRED"] as const).map(
                      (value, i) => (
                        <Pressable
                          key={value}
                          accessibilityRole="radio"
                          accessibilityState={{
                            checked: (v("permission") || "REVIEW") === value,
                          }}
                          onPress={() => setValue("permission", value)}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 12,
                            minHeight: 42,
                          }}
                        >
                          <Ionicons
                            name={
                              (v("permission") || "REVIEW") === value
                                ? "radio-button-on"
                                : "radio-button-off"
                            }
                            size={20}
                            color={t.accentText}
                          />
                          <Text style={{ color: t.text }}>
                            {["Please check", "Granted", "Not required"][i]}
                          </Text>
                        </Pressable>
                      ),
                    )}
                  </>
                )}
                {role === "TUTOR" && (
                  <>
                    {field("subjects", "Subjects", "MTH 110, PHY 101")}
                    {field("levels", "Levels", "100, 200")}
                  </>
                )}
                {rider && upload("riderProof", "bike or operating evidence")}
                {upload("studentDocumentId", "student ID")}
                {field("nin", "NIN", "11 digits", "number")}
              </>
            )}
            {(!verify || step === 1) && (
              <>
                <Text style={caption}>
                  Use accurate details, fulfil your commitments and follow
                  campus rules. Only offer goods and teaching materials you have
                  permission to provide. Withdrawals require a verified bank
                  account.
                </Text>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: accepted }}
                  disabled={busy}
                  onPress={() => consent(!accepted)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    minHeight: 44,
                  }}
                >
                  <Ionicons
                    name={accepted ? "checkbox" : "square-outline"}
                    color={t.accentText}
                    size={22}
                  />
                  <Text style={{ ...caption, flex: 1, color: t.text }}>
                    I accept these responsibilities and consent to the review of
                    my details.
                  </Text>
                </Pressable>
              </>
            )}
            <ToolButton
              label={
                busy
                  ? "Please wait…"
                  : legacy ? "Check availability"
                  : !verify
                    ? "Get started"
                    : step
                      ? "Submit for review"
                      : "Continue"
              }
              disabled={busy}
              onPress={() => void run(next)}
            />
          </>
        )}
        {!!issue && (
          <Text
            accessibilityRole="alert"
            style={{ ...caption, color: t.accentText }}
          >
            {issue}
          </Text>
        )}
      </View>
    </ToolPage>
  );
}
