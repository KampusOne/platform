import { Redirect } from "expo-router";

// Old app links still resolve to Home.
export default function LegacyToolsLink() {
  return <Redirect href="/(tabs)" />;
}
