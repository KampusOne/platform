import { requestRecordingPermissionsAsync } from "expo-audio";
export async function requestMic() {
  return (await requestRecordingPermissionsAsync()).granted;
}
