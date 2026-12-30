import type { IconName } from "@/data/product";

type IconProps = {
  name: IconName;
  size?: number;
  className?: string;
  strokeWidth?: number;
};

export function Icon({ name, size = 24, className, strokeWidth = 1.8 }: IconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className,
    "aria-hidden": true
  };

  switch (name) {
    case "target":
      return <svg {...common}><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5"/></svg>;
    case "shield":
      return <svg {...common}><path d="M12 3l7 3v5c0 4.8-2.9 8.5-7 10-4.1-1.5-7-5.2-7-10V6l7-3z"/><path d="m9 12 2 2 4-5"/></svg>;
    case "rail":
      return <svg {...common}><path d="M5 5h14M4 9h16M6 19l2-10M18 19l-2-10M7 15h10M6 19h12"/></svg>;
    case "layers":
      return <svg {...common}><path d="m12 3 9 5-9 5-9-5 9-5z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></svg>;
    case "wrench":
      return <svg {...common}><path d="M14.7 6.3a4 4 0 0 0-5-5L7 4l3 3 2.7-2.7a4 4 0 0 0 2 5L6 18.9a2.1 2.1 0 1 0 3 3l9.6-9.6a4 4 0 0 0 5-5L21 10l-3-3-3.3 3.3z" transform="scale(.88) translate(1.6 1.4)"/></svg>;
    case "droplet":
      return <svg {...common}><path d="M12 2s6 7 6 12a6 6 0 0 1-12 0c0-5 6-12 6-12z"/></svg>;
    case "gauge":
      return <svg {...common}><path d="M4 17a8 8 0 1 1 16 0"/><path d="m12 13 4-4M6 17h12"/></svg>;
    case "ruler":
      return <svg {...common}><path d="m4 17 13-13 3 3L7 20l-3-3z"/><path d="m13 6 2 2M10 9l2 2M7 12l2 2"/></svg>;
    case "blade":
      return <svg {...common}><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="m12 4 1.2 3M20 12l-3 1.2M12 20l-1.2-3M4 12l3-1.2"/></svg>;
    case "angle":
      return <svg {...common}><path d="M4 19h16M6 17 16 7M7 15a5 5 0 0 0 5 4"/></svg>;
    case "weight":
      return <svg {...common}><path d="M7 9h10l2 12H5L7 9z"/><path d="M9 9a3 3 0 0 1 6 0"/></svg>;
    case "cube":
      return <svg {...common}><path d="m12 2 8 4.5v9L12 20l-8-4.5v-9L12 2z"/><path d="m4 6.5 8 4.5 8-4.5M12 11v9"/></svg>;
    case "badge":
      return <svg {...common}><circle cx="12" cy="9" r="6"/><path d="m8.5 14-1 8 4.5-3 4.5 3-1-8"/><path d="m10 9 1.3 1.3L14 7.5"/></svg>;
    case "document":
      return <svg {...common}><path d="M6 2h8l4 4v16H6z"/><path d="M14 2v5h5M9 12h6M9 16h6"/></svg>;
    case "arrow":
      return <svg {...common}><path d="M19 12H5M10 7l-5 5 5 5"/></svg>;
    case "menu":
      return <svg {...common}><path d="M4 7h16M4 12h16M4 17h16"/></svg>;
    case "close":
      return <svg {...common}><path d="m6 6 12 12M18 6 6 18"/></svg>;
    case "phone":
      return <svg {...common}><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.7 19.7 0 0 1-8.6-3.1 19.3 19.3 0 0 1-6-6A19.7 19.7 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L8.1 10a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c1 .4 1.9.6 2.9.7a2 2 0 0 1 1.6 1.9z"/></svg>;
    case "check":
      return <svg {...common}><path d="m5 12 4 4L19 6"/></svg>;
    case "settings":
      return <svg {...common}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1z"/></svg>;
    default:
      return null;
  }
}
