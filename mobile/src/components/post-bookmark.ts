import { router } from "expo-router";
import { useCallback } from "react";
import { Platform } from "react-native";
import { api } from "@/src/lib/api";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { useToast } from "./toast";

/** A save is successful only after the API confirms the requested state.
 * System notifications are optional. Delivery failure never rolls back a save. */
export function usePostBookmark() {
  const toast = useToast();
  return useCallback(async (postId: string, save: boolean) => {
    const revision = getDeviceCacheRevision();
    const receipt = await api<{bookmarked: boolean}>("/v1/student/feed/" + postId + "/bookmark", {
      method: save ? "PUT" : "DELETE",
    });
    if (receipt.bookmarked !== save) throw new Error("Couldn’t confirm this bookmark. Refresh your saved posts.");
    if (!save || getDeviceCacheRevision() !== revision) return;
    const body = "Post added to bookmarks";
    toast(body, "success", () => router.push({pathname:"/post", params:{id:postId}}));
    if (Platform.OS !== "web") {
      void import("expo-notifications").then(async notifications => {
        const permission = await notifications.getPermissionsAsync();
        if (!permission.granted || getDeviceCacheRevision() !== revision) return;
        await notifications.scheduleNotificationAsync({
          identifier: "k1-bookmark-" + postId,
          content: {title:"KampusOne", body, sound:false, categoryIdentifier:"k1-bookmark",
            data:{path:"/post?id=" + encodeURIComponent(postId)}},
          trigger:null,
        });
      }).catch(() => undefined);
    }
  }, [toast]);
}
