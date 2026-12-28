const shapes = {
  today: "M4 9h16M7 3v3M17 3v3M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm4 9 2 2 4-4",
  growth: "M4 20V4M4 20h16M8 16l4-5 3 3 5-7",
  money: "M3 6h18v12H3zM7 6v12M17 6v12M10 15V9l4 6V9M9 11h6M9 13h6",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-3.5 2.6-6 6-6s6 2.5 6 6M16 4.3a3.5 3.5 0 0 1 0 6.4M17.5 14.3c2.1.8 3.5 2.9 3.5 5.7",
  content: "M4 10v4l3 .6V9.4L4 10Zm3-.6L18 5v14L7 14.6M9 15.4V19h3v-2.4M18 9.5c1.500.4 2.500 1.300 2.500 2.500S19.500 14.100 18 14.500",
  campus: "M3 20h18M5 20V9l7-5 7 5v11M9 20v-5h6v5M9 11h.01M12 11h.01M15 11h.01",
  controls: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5",
  noah: "M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm4 8V8l6 5V8",
  all: "M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4.500 4.500",
  close: "m6 6 12 12M18 6 6 18", plus: "M12 5v14M5 12h14", check: "m5 12.500 4.500 4.500L19 7.500", right: "m9 6 6 6-6 6", left: "m15 6-6 6 6 6", up: "M12 20V5M6 11l6-6 6 6",
  alert: "M12 4 3 19h18L12 4Zm0 6v4M12 16.500h.01", info: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-8v4M12 8.500h.01", down: "M12 4v11M7 11l5 5 5-5M5 20h14", refresh: "M19 12a7 7 0 1 1-2.100-5M19 4v4h-4",
  link: "M10 14a4 4 0 0 0 5.700 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3A4 4 0 0 0 11 18.700l1-1", copy: "M9 9h10v11H9zM5 15V4h10", play: "M8 5v14l11-7L8 5Z", pause: "M8 5v14M16 5v14",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", edit: "M5 19h3.500L19 8.500 15.500 5 5 15.500V19Z", eye: "M3 12s3.200-6 9-6 9 6 9 6-3.200 6-9 6-9-6-9-6Zm9 2.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z", clock: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-12.500V12l3 2",
  expand: "M14 5h5v5M10 19H5v-5M19 5l-6 6M5 19l6-6", table: "M4 5h16v14H4zM4 10h16M4 14.500h16M10 5v14", out: "M10 5H5v14h5M15 8l4 4-4 4M19 12H9", upload: "M12 19V8M7 12l5-5 5 5M5 4h14", bolt: "M13 3 5 14h6l-1 7 8-11h-6l1-7Z", music: "M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0Zm10-2a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0Z",
  heading: "M6 5v14M18 5v14M6 12h12", bold: "M7 5h6a3.500 3.500 0 0 1 0 7H7zM7 12h7a3.500 3.500 0 0 1 0 7H7z", italic: "M10 5h8M6 19h8M14 5l-4 14", list: "M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01", numbers: "M10 6h10M10 12h10M10 18h10M4 4.500 5.500 4v5M4 15h2.500L4 19h2.500",
  quote: "M5 16V11a4 4 0 0 1 4-4M5 12h4v5H5zM14 16V11a4 4 0 0 1 4-4M14 12h4v5h-4z", tip: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900V15h7v-1.100A6 6 0 0 0 12 3Z", button: "M4 8h16v8H4zM8 12h8", divider: "M4 12h16M8 7h8M8 17h8", image: "M4 5h16v14H4zM4 16l4.500-4.500 3.500 3.500 3-3 5 5M15.500 9h.01",
} as const;
export type IconName = keyof typeof shapes;
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={shapes[name]} /></svg>;
}
