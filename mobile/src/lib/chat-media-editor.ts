import type { ImagePickerAsset } from 'expo-image-picker';
import { Platform } from 'react-native';
import { File } from 'expo-file-system';
import { getDeviceCacheRevision } from './device-cache';
import { requestPhotoEdit } from './photo-edit-session';
import { requestVideoEdit } from './video-edit-session';
import { compactChatVideo, getPostVideoDurationMs } from './post-video-processing';
import { prepareJpeg } from './uploads';
import { stageChatVideo } from './message-upload';

async function editedAsset(asset: ImagePickerAsset, uri: string, mimeType: string, name: string) {
  const fileSize = Platform.OS === 'web' ? (await (await fetch(uri)).blob()).size : new File(uri).size;
  return { ...asset, uri, mimeType, fileName: name, fileSize };
}

export async function prepareChatMedia(asset: ImagePickerAsset, edit = true): Promise<ImagePickerAsset | null> {
  const revision = getDeviceCacheRevision();
  const valid = () => revision === getDeviceCacheRevision();
  if ((asset.fileSize ?? 0) > 500 * 1024 * 1024) throw Error("Choose a file up to 500 MB.");
  if (asset.type !== 'video') {
    if (asset.mimeType === 'image/gif' || /\.gif$/i.test(asset.fileName || '')) return asset;
    const original = await prepareJpeg(asset, 1440, 0.8);
    if (!valid()) return null;
    const image = edit ? await requestPhotoEdit('post', original) : original;
    if (!image || !valid()) return null;
    return editedAsset({ ...asset, width: image.width, height: image.height }, image.uri, 'image/jpeg', 'photo.jpg');
  }
  const durationMs = await getPostVideoDurationMs(asset.uri, asset.duration ?? undefined);
  if (!valid()) return null;
  const clip = {
    uri: asset.uri, name: asset.fileName || 'video.mp4',
    type: asset.mimeType || 'video/mp4', durationMs,
    width: asset.width, height: asset.height, maxDurationMs: Math.max(1000, durationMs),
  };
  const result = edit || !['video/mp4','video/webm'].includes(clip.type) ? await requestVideoEdit(clip) : clip;
  if (!result || !valid()) return null;
  const selected = await editedAsset({
    ...asset, duration: result.durationMs,
    width: result.width || asset.width, height: result.height || asset.height,
  }, result.uri, result.type, result.uri === clip.uri ? clip.name : result.type === 'video/webm' ? 'video.webm' : 'video.mp4');
  if (!valid()) return null;
  if (selected.mimeType === 'video/mp4' && Platform.OS !== 'web') {
    stageChatVideo(selected.uri, compactChatVideo(result));
  }
  return selected;
}
