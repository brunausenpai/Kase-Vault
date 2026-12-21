import type { ItemType } from "./types";

export type CoverOrientation = "portrait" | "landscape";

export interface PlatformVisual {
  short: string;
  label: string;
  gradient: string;
  badgeBg: string;
  accent: string;
  orientation: CoverOrientation;
}

export const PLATFORM_VISUALS: Record<string, PlatformVisual> = {
  PS1: {
    short: "PS1",
    label: "PlayStation",
    gradient: "from-[#94a3b8] to-[#64748b]",
    badgeBg: "#64748b",
    accent: "#475569",
    orientation: "portrait",
  },
  PS2: {
    short: "PS2",
    label: "PlayStation 2",
    gradient: "from-[#3b82f6] to-[#1d4ed8]",
    badgeBg: "#2563eb",
    accent: "#1d4ed8",
    orientation: "portrait",
  },
  PS3: {
    short: "PS3",
    label: "PlayStation 3",
    gradient: "from-[#6366f1] to-[#312e81]",
    badgeBg: "#4f46e5",
    accent: "#4338ca",
    orientation: "portrait",
  },
  PS4: {
    short: "PS4",
    label: "PlayStation 4",
    gradient: "from-[#2563eb] to-[#1e40af]",
    badgeBg: "#1d4ed8",
    accent: "#1e40af",
    orientation: "portrait",
  },
  PS5: {
    short: "PS5",
    label: "PlayStation 5",
    gradient: "from-[#38bdf8] to-[#2563eb]",
    badgeBg: "#0284c7",
    accent: "#0369a1",
    orientation: "portrait",
  },
  PSP: {
    short: "PSP",
    label: "PlayStation Portable",
    gradient: "from-[#ec4899] to-[#8b5cf6]",
    badgeBg: "#db2777",
    accent: "#9333ea",
    orientation: "portrait",
  },
  "PS Vita": {
    short: "VITA",
    label: "PlayStation Vita",
    gradient: "from-[#38bdf8] to-[#4f46e5]",
    badgeBg: "#0284c7",
    accent: "#4338ca",
    orientation: "portrait",
  },
  "Xbox 360": {
    short: "360",
    label: "Xbox 360",
    gradient: "from-[#84cc16] to-[#16a34a]",
    badgeBg: "#16a34a",
    accent: "#15803d",
    orientation: "portrait",
  },
  Xbox: {
    short: "XBOX",
    label: "Xbox Clássico",
    gradient: "from-[#22c55e] to-[#15803d]",
    badgeBg: "#15803d",
    accent: "#166534",
    orientation: "portrait",
  },
  "Xbox One": {
    short: "XONE",
    label: "Xbox One",
    gradient: "from-[#16a34a] to-[#14532d]",
    badgeBg: "#166534",
    accent: "#14532d",
    orientation: "portrait",
  },
  "Nintendo Wii": {
    short: "Wii",
    label: "Nintendo Wii",
    gradient: "from-[#38bdf8] to-[#0ea5e9]",
    badgeBg: "#0ea5e9",
    accent: "#0284c7",
    orientation: "portrait",
  },
  "Wii U": {
    short: "WiiU",
    label: "Nintendo Wii U",
    gradient: "from-[#22d3ee] to-[#0284c7]",
    badgeBg: "#0284c7",
    accent: "#0369a1",
    orientation: "portrait",
  },
  GameCube: {
    short: "NGC",
    label: "Nintendo GameCube",
    gradient: "from-[#818cf8] to-[#4f46e5]",
    badgeBg: "#4f46e5",
    accent: "#4338ca",
    orientation: "portrait",
  },
  "Nintendo Switch": {
    short: "NSW",
    label: "Nintendo Switch",
    gradient: "from-[#f43f5e] to-[#e11d48]",
    badgeBg: "#e11d48",
    accent: "#be123c",
    orientation: "portrait",
  },
  "Nintendo DS": {
    short: "NDS",
    label: "Nintendo DS",
    gradient: "from-[#94a3b8] to-[#475569]",
    badgeBg: "#475569",
    accent: "#334155",
    orientation: "portrait",
  },
  "Nintendo 3DS": {
    short: "3DS",
    label: "Nintendo 3DS",
    gradient: "from-[#fb7185] to-[#e11d48]",
    badgeBg: "#e11d48",
    accent: "#be123c",
    orientation: "portrait",
  },
  SNES: {
    short: "SNES",
    label: "Super Nintendo",
    gradient: "from-[#a78bfa] to-[#6d28d9]",
    badgeBg: "#7c3aed",
    accent: "#6d28d9",
    orientation: "landscape",
  },
  N64: {
    short: "N64",
    label: "Nintendo 64",
    gradient: "from-[#f59e0b] to-[#ef4444]",
    badgeBg: "#ea580c",
    accent: "#dc2626",
    orientation: "landscape",
  },
  NES: {
    short: "NES",
    label: "Nintendo (NES)",
    gradient: "from-[#ef4444] to-[#991b1b]",
    badgeBg: "#dc2626",
    accent: "#991b1b",
    orientation: "portrait",
  },
  "Mega Drive": {
    short: "MD",
    label: "Mega Drive",
    gradient: "from-[#475569] to-[#1e293b]",
    badgeBg: "#334155",
    accent: "#1e293b",
    orientation: "portrait",
  },
};

export function getPlatformVisual(platform: string): PlatformVisual {
  return (
    PLATFORM_VISUALS[platform] ?? {
      short: platform.slice(0, 4).toUpperCase(),
      label: platform,
      gradient: "from-[#8b5cf6] to-[#38bdf8]",
      badgeBg: "#6366f1",
      accent: "#4f46e5",
      orientation: "portrait",
    }
  );
}

export function getItemOrientation(
  platform: string,
  itemType: ItemType
): CoverOrientation {
  if (itemType === "console") return "landscape";
  return getPlatformVisual(platform).orientation;
}
