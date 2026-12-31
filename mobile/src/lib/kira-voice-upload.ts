export const MAX_KIRA_VOICE_BYTES=8*1024*1024;
type NativeRecordingFile={readonly exists:boolean;readonly size:number;arrayBuffer:()=>Promise<ArrayBuffer>};
/** RN global fetch accepts ArrayBuffer bytes; it does not accept an Expo File host object. */
export async function nativeKiraVoiceBody(file:NativeRecordingFile):Promise<ArrayBuffer> {
  if(!file.exists)throw new Error('The recording could not be read. Record it again.');
  if(!Number.isFinite(file.size)||file.size<0)throw new Error('The recording size could not be read. Record it again.');
  if(file.size>MAX_KIRA_VOICE_BYTES)throw new Error('Record a shorter voice message.');
  const body=await file.arrayBuffer();
  if(!(body instanceof ArrayBuffer))throw new Error('The recording could not be read. Record it again.');
  if(!body.byteLength)throw new Error('This recording is empty. Record it again.');
  if(body.byteLength>MAX_KIRA_VOICE_BYTES)throw new Error('Record a shorter voice message.');
  return body;
}

// Android can append complete AAC frames while MediaRecorder is still running.
// A partial final frame belongs to the next read. Never advance past it.
export function aacWindow(bytes: Uint8Array) {
  let offset = 0, samples = 0, rate = 0;
  while (offset + 7 <= bytes.length) {
    if (bytes[offset] !== 255 || (bytes[offset + 1]! & 246) !== 240) break;
    const hz = [96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350][(bytes[offset+2]!>>2)&15];
    const length = ((bytes[offset+3]! & 3) << 11) | (bytes[offset+4]! << 3) | (bytes[offset+5]! >> 5);
    if (!hz || (rate && rate !== hz) || length < 8 || offset+length > bytes.length) break;
    rate = hz;
    samples += 1024 * ((bytes[offset+6]! & 3) + 1);
    offset += length;
  }
  return {length:offset, durationMs:rate ? Math.round(1000*samples/rate) : 0};
}
