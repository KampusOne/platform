import { router, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";
import {
  Disclosure,
  SettingsPage,
  SettingRow,
  SettingDivider,
  SettingNote,
} from "@/src/components/settings-layout";
import { useAppearance } from "@/src/lib/appearance";
import { privacySections, termsSections } from "@/src/lib/legal-copy";
export default function Legal() {
  const { document } = useLocalSearchParams<{ document?: string }>();
  const { theme } = useAppearance();
  const terms = document === "terms";
  const sections = terms ? termsSections : privacySections;
  return (
    <SettingsPage title={terms ? "Terms of service" : "Privacy policy"} footer={false}>
      <SettingNote>
        {terms
          ? "How accounts, campus services and payments work."
          : "How KampusOne uses your information and the choices you have."}
      </SettingNote>
      {sections.map((section) => (
        <Disclosure key={section.title} title={section.title}>
          {section.paragraphs.map((paragraph, i) => (
            <Text
              selectable
              key={i}
              style={{
                color: theme.text,
                fontSize: 14,
                lineHeight: 23,
                fontFamily: theme.font.body,
                marginBottom: 12,
              }}
            >
              {paragraph}
            </Text>
          ))}
        </Disclosure>
      ))}
      <SettingDivider />
      <SettingRow
        title={terms ? "Privacy policy" : "Terms of service"}
        icon="document-text-outline"
        onPress={() =>
          router.replace({ pathname: "/legal", params: { document: terms ? "privacy" : "terms" } })
        }
      />
      <SettingRow icon="help-circle-outline" title="Help & support" onPress={() => router.push("/support")} />
    </SettingsPage>
  );
}
