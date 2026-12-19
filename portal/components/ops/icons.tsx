// Small stroke icons for the operations shell. Decorative unless given a label.
const paths: Record<string, string> = {
  rail: "M4 4h16v16H4zM10 4v16",
  pin: "m14 4 6 6-3 1-4 4-1 4-7-7 4-1 4-4zM4 20l5-5",
  mail: "M3.5 5.5h17v13h-17zM4 6l8 7 8-7",
  chart: "M4 20h16M6 16v-5M12 16V4M18 16V8",
  cart: "M2 4h3l2 11h11l3-8H6M9 19a1 1 0 1 1-2 0 1 1 0 1 1 2 0M19 19a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
  home: "M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z",
  calendar: "M7 3v3M17 3v3M4.5 9h15M5.5 5.5h13a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1zM8 13h2M14 13h2M8 16.5h2",
  inbox: "M4 13.5 6.2 6a1 1 0 0 1 1-.7h9.6a1 1 0 0 1 1 .7L20 13.5V18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 13.5h4.5l1.2 2h4.6l1.2-2H20",
  flag: "M5.5 20V4.5M5.5 5h11l-2 4 2 4h-11",
  spark: "M12 3.5 13.8 9l5.7 1.5-5.7 1.6L12 17.5l-1.8-5.4-5.7-1.6L10.2 9zM18.5 16.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z",
  wallet: "M4.5 7.5h14a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1V6.5A1.5 1.5 0 0 1 6 5h10.5M15.5 13.2h1.5",
  pulse: "M3.5 12.5h4l2-5 4 10 2-5h5",
  trophy: "M8 4.5h8v5a4 4 0 0 1-8 0zM8 6.5H5.5v1.5A2.5 2.5 0 0 0 8 10.5M16 6.5h2.5v1.5a2.5 2.5 0 0 1-2.5 2.5M12 13.5V17M8.5 19.5h7M10 17h4",
  grid: "M5 5h5.5v5.5H5zM13.5 5H19v5.5h-5.5zM5 13.5h5.5V19H5zM13.5 13.5H19V19h-5.5z",
  search: "M10.8 17a6.2 6.2 0 1 0 0-12.4 6.2 6.2 0 0 0 0 12.4zM15.3 15.3 20 20",
  menu: "M4.5 7h15M4.5 12h15M4.5 17h15",
  close: "M6 6l12 12M18 6 6 18",
  back: "M14.5 5.5 8 12l6.5 6.5",
  chevron: "M9.5 6l6 6-6 6",
  upload: "M12 15.5V4.5M7.5 9 12 4.5 16.5 9M5 15v3a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18v-3",
  check: "M5 12.5l4.5 4.5L19 7.5",
  alert: "M12 4.5 20.5 19h-17zM12 10v4M12 16.5v.5",
  refresh: "M19 12a7 7 0 1 1-2.1-5M19 4.5V9h-4.5",
  send: "M4.5 12 19.5 4.5 15 19.5l-3.2-6.3zM11.8 13.2l7.7-8.7",
  user: "M12 12a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6zM5 20a7 7 0 0 1 14 0",
  logout: "M14 4.5H6.5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1H14M10.5 12h9.5M16.5 8.5 20 12l-3.5 3.5",
  external: "M13.5 5.5h5v5M18.5 5.5 11 13M17 13.5v4a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4",
  clock: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 7.5V12l3 2",
  file: "M7 3.5h7l4 4V19.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1zM14 3.5V8h4",
};

export function OpsIcon({ name, size = 20, label }: { name: string; size?: number; label?: string }) {
  return (
    <svg className="ops-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={paths[name] ?? paths.grid} />
    </svg>
  );
}
