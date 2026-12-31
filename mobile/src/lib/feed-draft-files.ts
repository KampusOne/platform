import { Platform } from "react-native";
import { getDeviceCacheRevision, isDeviceCacheOwner } from "./device-cache";

// Keep unfinished, selected media under the app-private draft root. The
// existing sign-out scrubber owns this directory. No gallery permissions.
function directory(owner:string, request:string) {
  if (!/^[0-9a-f-]{36}$/i.test(owner) || !/^[0-9a-f-]{36}$/i.test(request)) return;
  return `kampusone.message-draft.v1.${owner}.feed-${request}`;
}

export async function stageFeedDraft(
  owner:string, request:string, revision:number, index:number, uri:string,
): Promise<string> {
  const folder = directory(owner,request);
  if (!folder || Platform.OS === "web") return uri;
  const fs = await import("expo-file-system/legacy");
  if (!fs.documentDirectory) return uri;
  const root = fs.documentDirectory + "message-drafts/" + folder + "/";
  const file = root + String(index);
  if (uri === file) return file;
  const active = () => revision === getDeviceCacheRevision() && isDeviceCacheOwner(owner);
  if (!active()) return uri;
  const source = await fs.getInfoAsync(uri);
  if (!source.exists || !source.size || source.size > 50*1024*1024) return uri;
  const free = await fs.getFreeDiskStorageAsync();
  if (!active() || free < source.size + 64*1024*1024) return uri;
  await fs.makeDirectoryAsync(root,{intermediates:true});
  try {
    // Async native copy. Keep the original path until the copy is complete.
    await fs.copyAsync({from:uri,to:file+".partial"});
    const copy = await fs.getInfoAsync(file+".partial");
    if (!copy.exists || copy.size !== source.size || !active()) return uri;
    await fs.moveAsync({from:file+".partial",to:file});
    return file;
  } finally {
    if (!active()) await fs.deleteAsync(root,{idempotent:true});
    else await fs.deleteAsync(file+".partial",{idempotent:true});
  }
}

export async function discardFeedDraft(owner:string, request:string) {
  const folder = directory(owner,request);
  if (!folder || Platform.OS === "web") return;
  const fs = await import("expo-file-system/legacy");
  if (fs.documentDirectory) await fs.deleteAsync(fs.documentDirectory+"message-drafts/"+folder+"/",{idempotent:true});
}
