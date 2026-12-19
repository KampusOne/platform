import { PlaybackSlider } from "./playback-slider";
import { playbackTime } from "@/src/lib/learning-playback";
import type { VideoTimelineProps } from "./video-timeline";

export function VideoTimeline({duration,value,onPreview,onSeek}: VideoTimelineProps) {
  return <PlaybackSlider label="Video position" duration={duration} value={value}
    step={0.1} disabled={!duration} color="#fff" trackColor="#fff6" valueText={playbackTime(value)}
    onPreview={onPreview} onSeek={seconds => { onPreview(null); onSeek(seconds); }} />;
}
