import { forwardRef, useState } from "react";
import { StyleSheet, TextInput, useWindowDimensions, type TextInputProps } from "react-native";
import { fieldHint } from "@/src/lib/field-hint";

export type ResponsiveInput = TextInput;
const units = (n:unknown) => typeof n === "number" ? n : 0;

// Measure the actual editor after icons, clear buttons and local padding.
// No overlay sits above the editor or intercepts taps and selection gestures.
export const ResponsiveInput = forwardRef<TextInput,TextInputProps>(function ResponsiveInput(
  {style, placeholder, accessibilityLabel, onLayout, ...props}, ref,
) {
  const {fontScale,width:screen}=useWindowDimensions();
  const [width, measure]=useState(0);
  const input=StyleSheet.flatten(style) ?? {};
  const scale=props.allowFontScaling===false ? 1 : Math.min(fontScale,props.maxFontSizeMultiplier || Infinity);
  const font=(input.fontSize ?? 14)*scale;
  const padding=input.paddingHorizontal ?? input.padding;
  const vertical=input.paddingVertical ?? input.padding;
  const available=(width || screen - 68)
    - units(input.paddingLeft ?? input.paddingStart ?? padding)
    - units(input.paddingRight ?? input.paddingEnd ?? padding)
    - units(input.borderWidth)*2;
  const hint=placeholder && !props.multiline ? fieldHint(placeholder,available,font) : placeholder;
  const line=Math.ceil(Math.max(font*1.35,units(input.lineHeight)*scale)
    + units(input.paddingTop ?? vertical)+units(input.paddingBottom ?? vertical));
  const grow=scale>1 && !props.multiline && typeof input.height==="number" && input.height<line;
  return <TextInput
    ref={ref}
    {...props}
    selectionColor="#70ADFF"
    accessibilityLabel={accessibilityLabel || placeholder}
    placeholder={hint}
    style={[
      {minWidth:0},
      !props.multiline && {textAlignVertical:"center"},
      style,
      grow && {height:line},
    ]}
    onLayout={event=>{
      onLayout?.(event);
      if (placeholder && !props.multiline) {
        const next=Math.floor(event.nativeEvent.layout.width);
        if (next>0 && next!==width) measure(next);
      }
    }}
  />;
});
