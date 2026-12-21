import {
  type IconSpec,
  circle,
  ellipsePath,
  rr,
  star4,
  DOWNLOAD_ARROW,
  DOWNLOAD_TRAY,
} from "./echo-app-icons-geometry";

export const APP_ICON_SPECS = {
  database: {
    // Luminous sapphire-slate glass + 3 tiered frosted/pearl data layers (non-white stop)
    bg: ["#4A74B8", "#2B4D8C", "#1B3366"],
    ambient: "#7CEBFF",
    shadow: "#102147",
    layers: [
      {
        d: rr(20, 61.5, 60, 15.5, 6),
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(20, 42.25, 60, 15.5, 6),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(218,242,255,0.74)", "rgba(130,194,255,0.52)"],
      },
      {
        d: rr(20, 23, 60, 15.5, 6),
        depth: "front",
        kind: "glass",
      },
      {
        d: `${circle(30, 30.75, 2.4)}${circle(30, 50, 2.4)}${circle(30, 69.25, 2.4)}`,
        depth: "front",
        kind: "flat",
        colors: ["#8CFFD4", "#1AD680"],
      },
      {
        d: `${rr(38, 29.3, 30, 3, 1.5)}${rr(38, 48.5, 30, 3, 1.5)}${rr(38, 67.7, 30, 3, 1.5)}`,
        depth: "front",
        kind: "flat",
        colors: ["rgba(56,120,210,0.56)", "rgba(255,255,255,0.82)"],
      },
    ],
  },

  checklist: {
    bg: ["#36E8BA", "#14B59A", "#0C8582"],
    ambient: "#9EFFEE",
    shadow: "#075454",
    layers: [
      {
        d: rr(19, 17, 56, 61, 11),
        depth: "back",
        kind: "frost",
        transform: "rotate(-6 47 47)",
        opacity: 0.72,
      },
      {
        d: rr(21, 18.5, 58, 63, 11),
        depth: "mid",
        kind: "glass",
      },
      {
        d: circle(36, 40, 8.5),
        depth: "front",
        kind: "tint",
        colors: ["#3CE3B8", "#0E9688"],
      },
      {
        d: "M32.2 40.2l2.6 2.6 5.2-5.4",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#FFFFFF"],
        stroke: 2.6,
      },
      {
        d: `${rr(49, 37, 21, 5.8, 2.9)}${rr(28, 56, 42, 5.8, 2.9)}${rr(28, 67, 28, 5.8, 2.9)}`,
        depth: "front",
        kind: "tint",
        colors: ["#9CE0DA", "#62BAB3"],
      },
    ],
  },

  shield: {
    bg: ["#FFD966", "#FFA62B", "#F07814"],
    ambient: "#FFF2B8",
    shadow: "#AD4D08",
    layers: [
      {
        d: "M50 15.5L77.5 26v21c0 17.6-11.7 30.5-27.5 37.5C34.2 77.5 22.5 64.6 22.5 47V26Z",
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M50 15.5L77.5 26v21c0 17.6-11.7 30.5-27.5 37.5Z",
        depth: "mid",
        kind: "frost",
        opacity: 0.45,
      },
      {
        d: "M37.5 49.8l8.8 8.8 17.2-17.6",
        depth: "front",
        kind: "flat",
        colors: ["#F58400", "#D96200"],
        stroke: 6.4,
      },
    ],
  },

  pulse: {
    bg: ["#3A4660", "#242D42", "#171E2E"],
    ambient: "#45F0A2",
    shadow: "#0E1420",
    layers: [
      {
        d: "M14 30H86M14 50H86M14 70H86M30 14V86M50 14V86M70 14V86",
        depth: "back",
        kind: "flat",
        colors: ["#9EFFE0", "#9EFFE0"],
        stroke: 1,
        opacity: 0.14,
      },
      {
        d: rr(16, 22, 68, 56, 12),
        depth: "mid",
        kind: "frost",
        opacity: 0.38,
      },
      {
        d: "M15 54H31l8.5-24L51 73l9-33 7 14H85",
        depth: "front",
        kind: "flat",
        colors: ["#C2FFE2", "#38EB96", "#16BD6E"],
        stroke: 5.4,
        halo: [50, 50, 32, "#38EB96"],
      },
    ],
  },

  downloads: {
    bg: ["#62CEFF", "#2488FA", "#125FE0"],
    ambient: "#A4ECFF",
    shadow: "#0A3991",
    layers: [
      { d: DOWNLOAD_TRAY, depth: "mid", kind: "frost" },
      { d: DOWNLOAD_ARROW, depth: "front", kind: "glass" },
    ],
  },

  trash: {
    layers: [
      {
        d: ellipsePath(50, 88.5, 22, 3.8),
        depth: "back",
        kind: "flat",
        colors: ["rgba(15,23,42,0.22)", "rgba(15,23,42,0.06)"],
      },
      {
        d: "M26.5 29h47L68.6 82.8a5.4 5.4 0 0 1-5.4 4.8H36.8a5.4 5.4 0 0 1-5.4-4.8Z",
        depth: "mid",
        kind: "tint",
        colors: [
          "rgba(255,255,255,0.94)",
          "rgba(228,238,252,0.82)",
          "rgba(196,214,238,0.88)",
        ],
      },
      {
        d: "M38 36.5L39.8 79.5M46 36.5L46.8 79.5M54 36.5L53.2 79.5M62 36.5L60.2 79.5",
        depth: "front",
        kind: "flat",
        colors: ["rgba(148,163,184,0.48)", "rgba(255,255,255,0.52)"],
        stroke: 1.8,
        opacity: 0.72,
      },
      { d: rr(23, 23, 54, 7, 3.5), depth: "front", kind: "glass" },
      {
        d: rr(42, 18, 16, 5.4, 2.7),
        depth: "front",
        kind: "tint",
        colors: ["#F8FAFC", "#CBD5E1"],
      },
    ],
  },

  "trash-full": {
    layers: [
      {
        d: rr(31, 18.5, 16, 18, 3.2),
        depth: "mid",
        kind: "glass",
        transform: "rotate(-14 39 27.5)",
      },
      {
        d: rr(45, 15.5, 17, 19, 3.2),
        depth: "mid",
        kind: "glass",
        transform: "rotate(9 53.5 25)",
      },
      {
        d: rr(54, 20.5, 14, 16, 3.2),
        depth: "mid",
        kind: "tint",
        colors: ["#EBF5FF", "#C4DCF8"],
        transform: "rotate(20 61 28.5)",
      },
      {
        d: ellipsePath(50, 88.5, 22, 3.8),
        depth: "back",
        kind: "flat",
        colors: ["rgba(15,23,42,0.22)", "rgba(15,23,42,0.06)"],
      },
      {
        d: "M26.5 31.5h47L68.6 82.8a5.4 5.4 0 0 1-5.4 4.8H36.8a5.4 5.4 0 0 1-5.4-4.8Z",
        depth: "front",
        kind: "tint",
        colors: [
          "rgba(255,255,255,0.94)",
          "rgba(228,238,252,0.82)",
          "rgba(196,214,238,0.88)",
        ],
      },
      {
        d: "M38 39L39.8 79.5M46 39L46.8 79.5M54 39L53.2 79.5M62 39L60.2 79.5",
        depth: "front",
        kind: "flat",
        colors: ["rgba(148,163,184,0.48)", "rgba(255,255,255,0.52)"],
        stroke: 1.8,
        opacity: 0.72,
      },
      { d: rr(23.5, 28.5, 53, 5.6, 2.8), depth: "front", kind: "glass" },
    ],
    group: { from: 0, to: 3, className: "mac-trash-contents" },
  },

  book: {
    bg: ["#3AE6C8", "#12AE9E", "#0C7F85"],
    tvBg: ["#3AE6C8", "#12AE9E", "#0C7F85"],
    ambient: "#A4FFF2",
    shadow: "#074F54",
    layers: [
      {
        d: "M17.5 34c10.5-2.2 22-.8 31 4.6v39c-9-5-20.5-6.2-31-4.2Z",
        depth: "mid",
        kind: "frost",
      },
      {
        d: "M82.5 34c-10.5-2.2-22-.8-31 4.6v39c9-5 20.5-6.2 31-4.2Z",
        depth: "front",
        kind: "glass",
      },
      {
        d: "M50 39.5V76",
        depth: "mid",
        kind: "flat",
        colors: ["rgba(12,127,133,0.34)", "rgba(12,127,133,0.16)"],
        stroke: 2.2,
      },
      {
        d: star4(50, 24.5, 9.5, 2.4),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFFF", "#A4FFF2"],
        halo: [50, 24.5, 16, "#9EFFF0"],
      },
    ],
    tvBackdrop: [
      {
        d: "M14 48c16-14 32-18 46-18M146 48c-16-14-32-18-46-18",
        kind: "flat",
        colors: ["rgba(200,255,248,0.20)", "rgba(200,255,248,0.05)"],
        stroke: 1.6,
      },
    ],
  },

  speaker: {
    // Fresh Rose-Magenta Audio (Apple Music / HarmonyOS Audio vibrancy)
    bg: ["#FF6B9D", "#E83878", "#B82268"],
    tvBg: ["#FF6B9D", "#E83878", "#B82268"],
    ambient: "#FFC8DC",
    shadow: "#7A1244",
    layers: [
      {
        d: "M69.5 29.5a27.5 27.5 0 0 1 0 41",
        depth: "back",
        kind: "flat",
        colors: ["#FFFFFF", "#FFD0E2"],
        stroke: 5,
        opacity: 0.65,
      },
      {
        d: "M60.5 38a16 16 0 0 1 0 24",
        depth: "mid",
        kind: "flat",
        colors: ["#FFFFFF", "#FFE2ED"],
        stroke: 5,
      },
      {
        d: "M21 39.5h11.5L51 24v52L32.5 60.5H21a4.5 4.5 0 0 1-4.5-4.5V44a4.5 4.5 0 0 1 4.5-4.5Z",
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: "M24 26a36 36 0 0 0 0 44M136 26a36 36 0 0 1 0 44",
        kind: "flat",
        colors: ["rgba(255,225,238,0.22)", "rgba(255,225,238,0.05)"],
        stroke: 1.6,
      },
    ],
  },

  puzzle: {
    bg: ["#8F70FF", "#5F3CF0", "#4222C8"],
    tvBg: ["#FF7B6B", "#E6406E", "#A31E4D"],
    ambient: "#7EEBFF",
    shadow: "#2A128A",
    layers: [
      {
        d: `${rr(15, 25, 34, 50, 9)}${circle(49, 50, 8.5)}`,
        depth: "mid",
        kind: "frost",
        evenodd: true,
      },
      {
        d: "M55 34a9 9 0 0 1 9-9h15a9 9 0 0 1 9 9v32a9 9 0 0 1-9 9H64a9 9 0 0 1-9-9v-7.5a8 8 0 1 1 0-15Z",
        depth: "front",
        kind: "tint",
        colors: ["#D4FCFF", "#52DCFF", "#188DF5"],
        halo: [66, 50, 22, "#5EE6FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M14 48h20M126 48h20",
        kind: "flat",
        colors: ["rgba(255,255,255,0.18)", "rgba(255,255,255,0.05)"],
        stroke: 1.8,
      },
    ],
  },

  chat: {
    bg: ["#7C88FF", "#5058F5", "#383AD4"],
    ambient: "#85EEFF",
    shadow: "#222496",
    layers: [
      {
        d: "M33 19h34a13 13 0 0 1 13 13v22a13 13 0 0 1-13 13H45L29.5 78.5V67A13 13 0 0 1 20 54V32a13 13 0 0 1 13-13Z",
        depth: "mid",
        kind: "glass",
      },
      {
        d: star4(50, 43, 13.5, 3.4),
        depth: "front",
        kind: "tint",
        colors: ["#64DFFF", "#5458F5", "#8B4AF5"],
      },
    ],
  },

  drive: {
    bg: ["#5478A8", "#355380", "#22395E"],
    ambient: "#52F2A8",
    shadow: "#14243D",
    layers: [
      {
        d: rr(18, 20, 64, 60, 11),
        depth: "mid",
        kind: "glass",
      },
      {
        d: `${rr(24, 28, 52, 12, 3.5)}${rr(24, 44, 52, 12, 3.5)}${rr(24, 60, 52, 12, 3.5)}`,
        depth: "front",
        kind: "tint",
        colors: ["#526C92", "#324668"],
      },
      {
        d: `${rr(29, 32.8, 26, 2.4, 1.2)}${rr(29, 48.8, 26, 2.4, 1.2)}${rr(29, 64.8, 26, 2.4, 1.2)}`,
        depth: "front",
        kind: "flat",
        colors: ["#D0DEF0", "#9AB0CC"],
      },
      {
        d: `${circle(68.5, 34, 2.3)}${circle(68.5, 50, 2.3)}${circle(68.5, 66, 2.3)}`,
        depth: "front",
        kind: "flat",
        colors: ["#8CFFC4", "#1EE07E"],
        halo: [68.5, 50, 12, "#42ED98"],
      },
    ],
  },

  link: {
    bg: ["#3AD4F5", "#188CF2", "#125EC8"],
    ambient: "#85F5FF",
    shadow: "#0B3A85",
    layers: [
      {
        d: rr(14, 24, 52, 35, 7),
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(18, 28, 44, 27, 4),
        depth: "mid",
        kind: "tint",
        colors: ["#9AF8EC", "#1EA6A2"],
      },
      {
        d: rr(59, 35, 25, 42, 7),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(63, 39.5, 17, 33, 4),
        depth: "front",
        kind: "tint",
        colors: ["#A8FAFF", "#28A6F5"],
      },
    ],
  },

  terminal: {
    bg: ["#3E485C", "#272F3F", "#191F2C"],
    ambient: "#52F0A2",
    shadow: "#0E121B",
    layers: [
      {
        d: rr(14, 18, 72, 64, 12),
        depth: "mid",
        kind: "frost",
        opacity: 0.34,
      },
      {
        d: "M24 36.5L39.5 49.5L24 62.5",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#D4FFF0"],
        stroke: 6.2,
      },
      {
        d: rr(45, 57, 22, 6, 3),
        depth: "front",
        kind: "flat",
        colors: ["#94FFE0", "#2CE092"],
        halo: [56, 60, 14, "#42EFA0"],
      },
    ],
  },

  kanban: {
    bg: ["#FFFFFF", "#F5F8FC", "#E6EEF8"],
    lightCanvas: true,
    ambient: "#94D4FF",
    shadow: "#64748B",
    layers: [
      {
        d: rr(18.5, 21, 18, 56, 6),
        depth: "front",
        kind: "tint",
        colors: ["#5CA8FF", "#1B6CF0"],
      },
      {
        d: rr(41, 21, 18, 39, 6),
        depth: "mid",
        kind: "tint",
        colors: ["#FFBF4D", "#F28500"],
      },
      {
        d: rr(63.5, 21, 18, 48, 6),
        depth: "front",
        kind: "tint",
        colors: ["#64DF88", "#1DB252"],
      },
    ],
  },

  chart: {
    bg: ["#2B6296", "#1A4370", "#112D52"],
    ambient: "#45EB9E",
    shadow: "#0A1D38",
    layers: [
      {
        d: "M16 74L34 57l14 6 18-23 18-11v53H16Z",
        depth: "mid",
        kind: "flat",
        colors: ["rgba(68,238,160,0.44)", "rgba(68,238,160,0)"],
      },
      {
        d: "M16 74L34 57l14 6 18-23 18-11",
        depth: "front",
        kind: "flat",
        colors: ["#BEFFD9", "#38E696"],
        stroke: 5.2,
      },
    ],
  },

  pen: {
    bg: ["#FF85B3", "#F5477C", "#D6245B"],
    ambient: "#FFD4E4",
    shadow: "#96123B",
    layers: [
      {
        d: "M50 15l21.5 35L60 73H40L28.5 50Z",
        depth: "front",
        kind: "glass",
      },
      {
        d: "M50 16v32",
        depth: "front",
        kind: "flat",
        colors: ["#F5477C", "#D6245B"],
        stroke: 3,
      },
      {
        d: circle(50, 51.5, 4.5),
        depth: "front",
        kind: "flat",
        colors: ["#F5477C", "#D6245B"],
      },
      { d: rr(37, 76.5, 26, 7.5, 3.75), depth: "mid", kind: "frost" },
    ],
  },

  quill: {
    bg: ["#FFD56B", "#FFA82E", "#ED7B10"],
    ambient: "#FFF2BE",
    shadow: "#B05206",
    layers: [
      {
        d: "M78 18C54 20 32 38 24 66l-4 15.5 14-5.5c26-8 43-30 44-58Z",
        depth: "front",
        kind: "glass",
      },
      {
        d: "M31 70L63 36",
        depth: "front",
        kind: "flat",
        colors: ["#F59216", "#D96F06"],
        stroke: 3,
      },
    ],
  },

  helix: {
    bg: ["#B892FF", "#8454F5", "#5C2ED8"],
    ambient: "#D8E8FF",
    shadow: "#3A199E",
    layers: [
      {
        d: "M39 30h22M36 50h28M39 70h22",
        depth: "back",
        kind: "flat",
        colors: ["#FFFFFF", "#FFFFFF"],
        stroke: 3.2,
        opacity: 0.58,
      },
      {
        d: "M33 20c0 17 34 17 34 30s-34 13-34 30",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#E8F0FC"],
        stroke: 6.2,
      },
      {
        d: "M67 20c0 17-34 17-34 30s34 13 34 30",
        depth: "mid",
        kind: "flat",
        colors: ["#BDF4FF", "#54CEFF"],
        stroke: 6.2,
      },
    ],
  },

  organization: {
    bg: ["#66C6E1", "#457FBD", "#293D81"],
    ambient: "#A1DBEB",
    shadow: "#172C67",
    layers: [
      { d: "M20 77V26L55 16V77Z", depth: "mid", kind: "frost" },
      { d: "M55 77V39L80 45V77Z", depth: "mid", kind: "glass" },
      {
        d: "M32 37H42M32 49H42M32 61H42M64 53H69M64 63H69",
        depth: "front",
        kind: "flat",
        colors: ["#264E82", "#18577B"],
        stroke: 5,
      },
    ],
  },

  people: {
    bg: ["#6CC6FF", "#2E88F8", "#1860D8"],
    ambient: "#A8F0FF",
    shadow: "#0E3F99",
    layers: [
      { d: circle(63, 36, 10), depth: "mid", kind: "frost" },
      {
        d: "M48 74c0-11.5 7-18 16-18s16 6.5 16 18Z",
        depth: "mid",
        kind: "frost",
      },
      { d: circle(40, 38, 12.5), depth: "front", kind: "glass" },
      {
        d: "M19 78c0-13.5 9-20.5 21-20.5S61 64.5 61 78Z",
        depth: "front",
        kind: "glass",
      },
    ],
  },

  mail: {
    bg: ["#52C2FF", "#207CF5", "#1252C8"],
    ambient: "#9EEEFF",
    shadow: "#0B358C",
    layers: [
      {
        d: rr(16, 27, 68, 46, 10),
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M21 31.5C21 29.2 23.2 28 26 28H74C76.8 28 79 29.2 79 31.5L50 51.5Z",
        depth: "front",
        kind: "frost",
        colors: ["rgba(235,248,255,0.88)", "rgba(182,226,255,0.62)"],
      },
      {
        d: "M21.5 34.5L50 54.5L78.5 34.5",
        depth: "front",
        kind: "flat",
        colors: ["#207CF5", "#0E4CC2"],
        stroke: 3.8,
      },
    ],
  },
} satisfies Record<string, IconSpec>;
