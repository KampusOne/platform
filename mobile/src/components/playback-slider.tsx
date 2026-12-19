import { useRef } from "react";
import Slider from "@react-native-community/slider";

export type PlaybackSliderProps = {
  label?: string;
  value: number;
  step?: number;
  duration: number;
  disabled: boolean;
  color: string;
  trackColor: string;
  valueText: string;
  onPreview: (value: number) => void;
  onSeek: (value: number) => void;
};

export function PlaybackSlider(props: PlaybackSliderProps) {
  const editing = useRef(false);
  return (
    <Slider
      accessibilityLabel={props.label || "Audio position"}
      accessibilityValue={{ min: 0, max: props.duration, now: props.value, text: props.valueText }}
      minimumValue={0}
      maximumValue={props.duration || 1}
      step={props.step ?? 1}
      value={props.value}
      disabled={props.disabled}
      minimumTrackTintColor={props.color}
      maximumTrackTintColor={props.trackColor}
      thumbTintColor={props.color}
      onSlidingStart={(value) => {
        editing.current = true;
        props.onPreview(value);
      }}
      onValueChange={(value) => {
        if (editing.current) props.onPreview(value);
      }}
      onSlidingComplete={(value) => {
        editing.current = false;
        props.onSeek(value);
      }}
      style={{ width: "100%", height: 44 }}
    />
  );
}
