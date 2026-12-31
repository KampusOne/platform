// Always resolve the authored canvas independently of device theme.
export const palettes = {
  paper: ["#FFFFFF", "#FFFFFF"],
  cream: ["#FFF4DF", "#FFF4DF"],
  ink: ["#1B1818", "#1B1818"],
  apricot: ["#FFF4E8", "#FFC09A"],
  mint: ["#F0FFF9", "#B0DFD2"],
  sky: ["#F5FAFF", "#B8D7F3"],
  rose: ["#FFF1EC", "#FFBBC5"],
  lagoon: ["#066361", "#0A304D"],
  sunset: ["#A92860", "#83234B", "#733816"],
  ember: ["#7F300F", "#441B28"],
  night: ["#111629", "#374474"],
  tropical: ["#9DEAF3", "#A4FAB5", "#FFF597"],
  glow: ["#FFB8AF", "#FFF2C3", "#FFCE8A"],
  orchid: ["#B5C9FF", "#F4C3EB", "#FFADB6"],
  ocean: ["#064487", "#256993", "#004B60"],
  lime: ["#D5F691", "#85E7BD"],
} as const;
export const inks = {
  auto: null, white: "#FFFFFF", black: "#211B1C", peach: "#FF8C61", gold: "#FFD357",
  aqua: "#43E7D7", blue: "#2261D8", pink: "#FD4985",
};
export const faces = {classic:"Classic",bold:"Strong",script:"Ink",serif:"Editorial",mono:"Type"};
export type Palette = keyof typeof palettes;
export type Presentation = {
  background: Palette;
  ink: keyof typeof inks;
  face: keyof typeof faces;
  size: "small"|"medium"|"large";
  position: "top"|"middle"|"bottom";
  plate: boolean;
  x?:number; y?:number; zoom?:number;
};
export const originalStyle: Presentation = {
  background:"paper", face:"bold", size:"medium", position:"middle", plate:false, ink:"auto",
};

export function storyCanvas(value: Presentation | null | undefined, legacy: Palette | null | undefined, media: boolean) {
  const style = value ?? {...originalStyle, background:legacy ?? "paper", ...(media ? {
    position:"bottom" as const, size:"small" as const, plate:true, face:"classic" as const,
  }: {})};
  const dark = ["ink","lagoon","sunset","ember","night","ocean"].includes(style.background);
  const background = palettes[style.background] ?? palettes.paper;
  const ink = dark ? "#FFFFFF" : "#221B18";
  const secondary = dark ? "#F9E8DE" : "#63534E";
  const text = inks[style.ink] ?? ink;
  const lightText = ["#FFFFFF",inks.gold,inks.aqua,inks.peach].includes(text);
  const plate = style.plate ? lightText ? "#140F11DE" : "#FFFFFFEE" : "transparent";
  const position = style.position === "top" ? "flex-start" : style.position === "bottom" ? "flex-end" : "center";
  return { style, background, dark, ink, secondary, text, plate, position } as const;
}

export function storyFontSize(style: Presentation, length: number, width: number, height: number) {
  const base = style.size === "small" ? 18 : style.size === "large" ? 42 : 30;
  const fit = Math.sqrt(Math.max(160,width-48) * Math.max(180,height-265) / Math.max(1,length));
  return Math.max(13,Math.round(Math.min(base*(style.zoom??1), width / 5, fit)));
}
