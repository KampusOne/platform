import { useCallback, useState } from "react";
import { router, useFocusEffect } from "expo-router";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { VerifiedBadge } from "@/src/components/verified-badge";

export type FeaturedBrand = {
  id: string;
  agent_type: "VENDOR" | "TUTOR" | "RIDER";
  display_name: string;
  profile_image_url: string | null;
  verified?: boolean;
};

const medals = [
  { title: "Gold", ring: "#D5A13A", fill: "#FFE099", ink: "#684003" },
  { title: "Silver", ring: "#97A6B5", fill: "#E6EDF4", ink: "#394958" },
  { title: "Bronze", ring: "#C17D56", fill: "#F5C49E", ink: "#673519" },
];

export function PopularShops({brands}:{brands?:FeaturedBrand[]|undefined}={}) {
  const { theme } = useAppearance();
  const [legacy,setLegacy]=useState<FeaturedBrand[]>([]);
  // The shops endpoint now embeds these in its first response. Older Workers
  // may omit the field entirely, so keep a compatibility path during rollout.
  useFocusEffect(useCallback(()=>{
    if(brands!==undefined)return;
    let active=true;
    void api<{brands:FeaturedBrand[]}>("/v1/featured-brands/public").then(result=>{
      if(active)setLegacy(result.brands);
    }).catch(()=>{});
    return ()=>{active=false;};
  },[brands]));
  const shops=brands??legacy;
  if (!shops.length) return null;

  return (
    <View style={{ marginTop: 17 }}>
      <Text style={{ fontFamily: theme.font.displayStrong, fontSize: 18, color: theme.text, marginBottom: 12 }}>Top campus brands</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {shops.map((shop,index) => {
          const medal = medals[index];
          const roleName = /^(.*?)\s+(vendor|tutor|rider)$/i.exec(shop.display_name.trim());
          const labelStyle = { fontFamily: theme.font.medium, fontSize: 12, textAlign: 'center' as const, color: theme.text };
          const badge = shop.verified === true ? <VerifiedBadge size={11} label={`Verified ${shop.agent_type.toLowerCase()}`} /> : null;
          return (
          <Pressable
            key={shop.id}
            accessibilityRole="button"
            accessibilityLabel={`View ${shop.display_name}'s ${shop.agent_type.toLowerCase()} profile${shop.verified === true ? ", verified" : ""}`}
            accessibilityHint={medal ? medal.title + " · Rank " + (index + 1) : "Rank " + (index + 1)}
            onPress={() => router.push({ pathname: "/student-service", params: { id: shop.id } })}
            style={({ pressed }) => ({ width: 94, alignItems: "center", gap: 9, opacity: pressed ? 0.7 : 1 })}
          >
            <View style={{ width: 58, height: 58, borderRadius: 29, borderWidth: 2, borderColor: medal?.ring ?? theme.border, padding: 3 }}>
              {shop.profile_image_url ? (
                <Image fadeDuration={0} accessible={false} source={{ uri: shop.profile_image_url }} style={{ width: "100%", height: "100%", borderRadius: 30 }} />
              ) : (
                <View style={{ flex: 1, borderRadius: 30, backgroundColor: theme.surfaceMuted, justifyContent: "center", alignItems: "center" }}>
                  <Ionicons name="storefront-outline" size={26} color={theme.brand} />
                </View>
              )}
            </View>
            {medal && <View style={{ position:"absolute", top: 37, right: 13, width:25, height:25, borderRadius:13,
                borderWidth:2,borderColor:theme.canvas, alignItems:"center",justifyContent:"center", backgroundColor:medal.fill }}>
              <Text style={{fontFamily:theme.font.bold,fontSize:12,color:medal.ink}}>{index + 1}</Text>
            </View>}
            {roleName ? <View style={{ alignItems: 'center', width: '100%' }}>
              <Text numberOfLines={1} style={labelStyle}>{roleName[1]}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 }}><Text style={labelStyle}>{roleName[2]}</Text>{badge}</View>
            </View> : <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3, width: "100%" }}>
              <Text numberOfLines={2} style={[labelStyle, { flexShrink: 1 }]}>{shop.display_name}</Text>{badge}
            </View>}
          </Pressable>
        ); })}
      </ScrollView>
    </View>
  );
}
