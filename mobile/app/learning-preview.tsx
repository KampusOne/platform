import { useEffect, useState } from "react";
import { Redirect,useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";
import { ToolButton, ToolPage } from "@/src/components/toolkit";
import { SkeletonBlock } from "@/src/components/skeleton";
import { LearningResourceDetails, type LearningResource } from "@/src/components/learning-resource-details";
import { api } from "@/src/lib/api";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { sharedMaterialViewer,validSharedId } from "@/src/lib/shared-links";

export default function LearningPreview() {
  const { id,fromShare } = useLocalSearchParams<{ id?: string;fromShare?: string }>();
  const { user } = useAuth();
  const { theme } = useAppearance();
  const scope = `${user?.id}:${user?.universityId}:${id}`;
  const [result, setResult] = useState<{ scope: string; resource: LearningResource } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setResult(null);
    setError("");
    if (!validSharedId(id)) {
      setError("This resource link is not valid.");
      setLoading(false);
      return () => controller.abort();
    }
    void api<{ resource: LearningResource }>(`/v1/student/tutorial-resources/${id}`, {
      cache: "no-store", signal: controller.signal,
    }).then(({ resource }) => {
      if (!controller.signal.aborted) setResult({ scope, resource });
    }).catch((e: unknown) => {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "This resource could not load.");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [id, scope, retry]);

  if (result?.scope === scope && !loading && !error) {
    const destination=sharedMaterialViewer(result.resource,fromShare);
    if(destination)return <Redirect href={destination}/>;
    return <LearningResourceDetails key={scope} resource={result.resource} fromShare={fromShare==="1"} />;
  }
  return <ToolPage title="Resource">
    {error && !loading ? <>
      <Text accessibilityRole="alert" style={{ color: theme.text, fontFamily: theme.font.body }}>{error}</Text>
      <ToolButton label="Retry" onPress={() => setRetry(n => n + 1)} />
    </> : <View accessibilityLabel="Opening resource" accessibilityState={{ busy: true }} style={{gap:18}}>
      <SkeletonBlock height={232} radius={18}/>
      <SkeletonBlock width="42%" height={12}/><SkeletonBlock width="92%" height={26}/><SkeletonBlock width="48%"/>
      <View style={{flexDirection:"row", alignItems:"center", gap:12}}>
        <SkeletonBlock width={42} height={42} radius={21}/><SkeletonBlock width="47%" height={18}/>
      </View>
      <SkeletonBlock width="56%" height={18}/><SkeletonBlock/><SkeletonBlock width="80%"/>
      <SkeletonBlock height={126} radius={22}/>
    </View>}
  </ToolPage>;
}
