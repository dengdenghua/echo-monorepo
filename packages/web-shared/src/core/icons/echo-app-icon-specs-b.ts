import type { IconSpec } from "./echo-app-icon-primitives";
import {
  circle,
  rr,
  ring,
  capsule,
  star4,
} from "./echo-app-icon-primitives";

export const ICONS_B = {
  book: {
    // Original Echo Knowledge Base: Deep lagoon-teal + open glass codex + spine + rising Echo star
    bg: ["#32DFC6", "#0E9A94", "#075059"],
    tvBg: ["#2AD4BC", "#0D8C86", "#06454E"],
    ambient: "#8CFCEB",
    layers: [
      {
        d: "M17.5 34c10.5-2.2 22-.8 31 4.6v39c-9-5-20.5-6.2-31-4.2Z",
        depth: "mid",
        kind: "tint",
        colors: ["#FFFFFF", "#E6F7F5", "#C7EAE6"],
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
        colors: ["rgba(10,120,115,0.34)", "rgba(10,120,115,0.18)"],
        stroke: 2.2,
      },
      {
        d: star4(50, 24.5, 9.5, 2.4),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFFF", "#9EFFF2"],
        halo: [50, 24.5, 16, "#8CFCEB"],
      },
    ],
    tvBackdrop: [
      {
        d: "M16 48c16-14 32-18 46-18M144 48c-16-14-32-18-46-18",
        kind: "flat",
        colors: ["rgba(168,255,244,0.24)", "rgba(168,255,244,0.06)"],
        stroke: 1.6,
      },
    ],
  },

  monitor: {
    bg: ["#2B3954", "#182236", "#0C1220"],
    tvBg: ["#1E4B7A", "#112B4C", "#09162B"],
    ambient: "#45B8FF",
    layers: [
      {
        d: "M43 66h14l3 10.5H40Z",
        depth: "mid",
        kind: "tint",
        colors: ["#9AA8BE", "#69778F"],
      },
      {
        d: rr(31, 75, 38, 5, 2.5),
        depth: "mid",
        kind: "glass",
      },
      {
        d: rr(14, 18.5, 72, 49.5, 7.5),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(18, 22.5, 64, 41.5, 4.5),
        depth: "front",
        kind: "tint",
        colors: ["#5CE0FF", "#1E84F5", "#1242AB"],
      },
      {
        d: "M18 51c14-10 28 6 44-6 8-5.5 14-4 20-1v20H18Z",
        depth: "front",
        kind: "flat",
        colors: ["rgba(156,246,255,0.72)", "rgba(20,184,166,0.58)"],
        clipTo: rr(18, 22.5, 64, 41.5, 4.5),
      },
    ],
    tvBackdrop: [
      {
        d: "M10 62c38-8 102-8 140 0",
        kind: "flat",
        colors: ["rgba(92,224,255,0.22)", "rgba(92,224,255,0.08)"],
        stroke: 2,
      },
    ],
  },

  search: {
    bg: ["#63C9FF", "#1E7BF2", "#0B46B5"],
    tvBg: ["#48B2FF", "#186CE0", "#0A3380"],
    ambient: "#85E4FF",
    layers: [
      {
        d: ring(46, 44, 33, 31.5),
        depth: "back",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.05)"],
        evenodd: true,
      },
      {
        d: circle(46, 44, 19.2),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.36)", "rgba(186,236,255,0.16)"],
      },
      {
        d: capsule(60, 58, 76.5, 74.5, 4.9),
        depth: "mid",
        kind: "glass",
      },
      {
        d: ring(46, 44, 24, 15),
        depth: "front",
        kind: "glass",
        evenodd: true,
      },
    ],
    tvBackdrop: [
      {
        d: ring(80, 48, 60, 58.6),
        kind: "flat",
        colors: ["rgba(255,255,255,0.18)", "rgba(255,255,255,0.04)"],
        evenodd: true,
      },
    ],
  },

  "play-file": {
    // Distinct royal violet local video document card + folded corner + play badge
    bg: ["#9C66FF", "#6830D8", "#34147E"],
    tvBg: ["#9C66FF", "#6830D8", "#34147E"],
    ambient: "#C69CFF",
    layers: [
      {
        d: "M22 25a8 8 0 0 1 8-8h30l18 18v40a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8Z",
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M60 17v12a6 6 0 0 0 6 6h12Z",
        depth: "mid",
        kind: "tint",
        colors: ["#E4D4FF", "#B494F6"],
      },
      {
        d: circle(50, 53, 14.5),
        depth: "front",
        kind: "tint",
        colors: ["#9C66FF", "#5B26CC"],
      },
      {
        d: "M46.2 46.8c0-1.5 1.7-2.4 3-1.5l9.4 6.2c1.2.8 1.2 2.2 0 3l-9.4 6.2c-1.3.9-3 0-3-1.5Z",
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: "M14 26v44M146 26v44M22 34v28M138 34v28",
        kind: "flat",
        colors: ["rgba(232,216,255,0.22)", "rgba(232,216,255,0.06)"],
        stroke: 3,
      },
    ],
  },

  picture: {
    // Warm sunset amber-coral TV card with aligned front layers & clean clipPath (zero parallax drift!)
    bg: ["#FFFFFF", "#F1F5FA", "#DCE3EE"],
    tvBg: ["#FFA94D", "#E85D4A", "#7A2848"],
    ambient: "#FFD27D",
    layers: [
      {
        d: rr(14, 19, 72, 62, 10),
        depth: "mid",
        kind: "glass",
      },
      {
        d: rr(18.5, 23.5, 63, 53, 7),
        depth: "front",
        kind: "tint",
        colors: ["#FFE0A8", "#FF9A70", "#5BC4FF"],
      },
      {
        d: circle(63, 36, 6.5),
        depth: "front",
        kind: "tint",
        colors: ["#FFF9C8", "#FFD24C"],
        clipTo: rr(18.5, 23.5, 63, 53, 7),
      },
      {
        d: "M18.5 64l19.5-19.5 15.5 14.5 11-10 17 15.5v5a7 7 0 0 1-7 7h-49a7 7 0 0 1-7-7Z",
        depth: "front",
        kind: "tint",
        colors: ["#3E9BFF", "#1560D4"],
        clipTo: rr(18.5, 23.5, 63, 53, 7),
      },
      {
        d: "M18.5 68.5l17.5-15.5 19.5 16.5 26-10v10a7 7 0 0 1-7 7h-49a7 7 0 0 1-7-7Z",
        depth: "front",
        kind: "tint",
        colors: ["#2ED4C4", "#0E8F8C"],
        opacity: 0.9,
        clipTo: rr(18.5, 23.5, 63, 53, 7),
      },
    ],
    tvBackdrop: [
      {
        d: "M12 68a76 28 0 0 1 136 0",
        kind: "flat",
        colors: ["rgba(255,235,190,0.24)", "rgba(255,180,120,0.08)"],
        stroke: 1.8,
      },
    ],
  },

  speaker: {
    bg: ["#3B4250", "#1E232B", "#0E1015"],
    tvBg: ["#475366", "#272F3D", "#121720"],
    ambient: "#45C8FF",
    layers: [
      {
        d: "M60.5 38a16 16 0 0 1 0 24",
        depth: "mid",
        kind: "flat",
        colors: ["#9AEBFF", "#2EB8F5"],
        stroke: 5,
      },
      {
        d: "M69.5 29.5a27.5 27.5 0 0 1 0 41",
        depth: "back",
        kind: "flat",
        colors: ["#9AEBFF", "#2EB8F5"],
        stroke: 5,
        opacity: 0.62,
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
        colors: ["rgba(110,218,255,0.2)", "rgba(110,218,255,0.05)"],
        stroke: 1.6,
      },
    ],
  },

  puzzle: {
    // Original Echo Modular Plugin: Left pearl socket module + right cyan plug module on warm coral-rose TV tile
    bg: ["#8566FF", "#4E2FD9", "#241278"],
    tvBg: ["#FF7B54", "#D93860", "#6B1538"],
    ambient: "#5EE6FF",
    layers: [
      // Left pearl base module with circular socket cutout (evenodd)
      {
        d: `${rr(15, 25, 34, 50, 9)}${circle(49, 50, 8.5)}`,
        depth: "mid",
        kind: "glass",
        evenodd: true,
      },
      // Right glowing cyan plugin module with matching circular tenon tab
      {
        d: `M55 34a9 9 0 0 1 9-9h15a9 9 0 0 1 9 9v32a9 9 0 0 1-9 9H64a9 9 0 0 1-9-9v-7.5a8 8 0 1 1 0-15Z`,
        depth: "front",
        kind: "tint",
        colors: ["#CAFCFF", "#4AD6FF", "#1685F0"],
        halo: [66, 50, 24, "#5EE6FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M12 48h20M128 48h20",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.06)"],
        stroke: 2,
      },
    ],
  },

  chat: {
    bg: ["#8378FF", "#5246F0", "#2B20B8"],
    ambient: "#6EE7FF",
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
        colors: ["#55D6FF", "#4E54F5", "#7B3FE8"],
      },
    ],
  },

  drive: {
    bg: ["#4E6B8F", "#2B3F5B", "#162133"],
    ambient: "#45E696",
    layers: [
      {
        d: rr(21, 17, 58, 66, 11),
        depth: "mid",
        kind: "glass",
      },
      {
        d: ring(50, 44, 16.5, 6.5),
        depth: "front",
        kind: "tint",
        colors: ["#4C5E78", "#273345"],
        evenodd: true,
      },
      {
        d: rr(29, 70, 28, 3.6, 1.8),
        depth: "front",
        kind: "flat",
        colors: ["#8A9BB2", "#687A94"],
      },
      {
        d: circle(67, 71.8, 2.8),
        depth: "front",
        kind: "flat",
        colors: ["#7CFFB8", "#1ED66C"],
        halo: [67, 71.8, 8, "#34E88A"],
      },
    ],
  },

  link: {
    bg: ["#4CE3CF", "#14A89E", "#086B6B"],
    layers: [
      {
        d: rr(14, 24, 52, 35, 6),
        depth: "mid",
        kind: "glass",
      },
      {
        d: rr(18, 28, 44, 27, 3.2),
        depth: "mid",
        kind: "tint",
        colors: ["#7CF5E6", "#149690"],
      },
      {
        d: rr(59, 35, 25, 42, 6.5),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(63, 39.5, 17, 33, 3.5),
        depth: "front",
        kind: "tint",
        colors: ["#9AF8FF", "#1E9CE8"],
      },
    ],
  },

  terminal: {
    bg: ["#4A4F5A", "#262A32", "#14171C"],
    layers: [
      {
        d: rr(12, 16, 76, 68, 12),
        depth: "mid",
        kind: "tint",
        colors: ["#1B1E24", "#0C0E12"],
      },
      {
        d: "M27 38.5l12 10.5-12 10.5",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#DCE4F0"],
        stroke: 5.5,
      },
      {
        d: rr(44, 57, 19, 5.2, 2.6),
        depth: "front",
        kind: "glass",
      },
    ],
  },

  kanban: {
    bg: ["#FFFFFF", "#F2F5FA", "#DCE3EE"],
    layers: [
      {
        d: rr(18.5, 21, 18, 56, 5.5),
        depth: "front",
        kind: "tint",
        colors: ["#5CA8FF", "#1B6CF0"],
      },
      {
        d: rr(41, 21, 18, 39, 5.5),
        depth: "mid",
        kind: "tint",
        colors: ["#FFBF4D", "#F28500"],
      },
      {
        d: rr(63.5, 21, 18, 48, 5.5),
        depth: "front",
        kind: "tint",
        colors: ["#64DF88", "#1DB252"],
      },
    ],
  },

  chart: {
    bg: ["#1A3858", "#0E2238", "#06111E"],
    ambient: "#34E08E",
    layers: [
      {
        d: "M16 74L34 57l14 6 18-23 18-11v53H16Z",
        depth: "mid",
        kind: "flat",
        colors: ["rgba(56,228,148,0.4)", "rgba(56,228,148,0)"],
      },
      {
        d: "M16 74L34 57l14 6 18-23 18-11",
        depth: "front",
        kind: "flat",
        colors: ["#AAFFD2", "#32DE8B"],
        stroke: 5.2,
      },
    ],
  },

  pen: {
    bg: ["#FF80AB", "#F24472", "#D91B4B"],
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
        colors: ["#F24472", "#C91844"],
        stroke: 3,
      },
      {
        d: circle(50, 51.5, 4.5),
        depth: "front",
        kind: "flat",
        colors: ["#F24472", "#C91844"],
      },
      { d: rr(37, 76.5, 26, 7.5, 3.5), depth: "mid", kind: "glass" },
    ],
  },

  quill: {
    bg: ["#FFD063", "#FFA324", "#E67500"],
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
        colors: ["#F08C14", "#CF6800"],
        stroke: 3,
      },
    ],
  },

  helix: {
    bg: ["#B08CFF", "#7C4DF2", "#5126CC"],
    layers: [
      {
        d: "M39 30h22M36 50h28M39 70h22",
        depth: "back",
        kind: "flat",
        colors: ["#FFFFFF", "#FFFFFF"],
        stroke: 3.2,
        opacity: 0.55,
      },
      {
        d: "M33 20c0 17 34 17 34 30s-34 13-34 30",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#E2E8F5"],
        stroke: 6.2,
      },
      {
        d: "M67 20c0 17-34 17-34 30s34 13 34 30",
        depth: "mid",
        kind: "flat",
        colors: ["#B0F2FF", "#4CCAF2"],
        stroke: 6.2,
      },
    ],
  },

  bolt: {
    bg: ["#FFE459", "#FFBD14", "#EB8800"],
    layers: [
      {
        d: "M56 14L25.5 54.5h22L42.5 86 74.5 44.5h-22Z",
        depth: "front",
        kind: "glass",
      },
    ],
  },

  people: {
    bg: ["#68C2FF", "#2880F5", "#1058D0"],
    layers: [
      { d: circle(63, 36, 10), depth: "mid", kind: "glass", opacity: 0.72 },
      {
        d: "M48 74c0-11.5 7-18 16-18s16 6.5 16 18Z",
        depth: "mid",
        kind: "glass",
        opacity: 0.72,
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
    bg: ["#56B8FF", "#1C74EA", "#0E42A8"],
    ambient: "#7EE0FF",
    shadow: "#08245E",
    layers: [
      {
        d: rr(16, 26, 68, 48, 11),
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M22 31C22 28.5 24.5 27 27.5 27H72.5C75.5 27 78 28.5 78 31L50 50Z",
        depth: "front",
        kind: "tint",
        colors: ["#E4F3FF", "#A8D8FF"],
        opacity: 0.72,
      },
      {
        d: "M23 35L50 54L77 35",
        depth: "front",
        kind: "flat",
        colors: ["#1C74EA", "#0E42A8"],
        stroke: 4.5,
      },
      {
        d: circle(76, 25, 6.8),
        depth: "front",
        kind: "tint",
        colors: ["#7EE8FF", "#18A6E8"],
        halo: [76, 25, 13, "#7EE8FF"],
      },
    ],
  },
} satisfies Record<string, IconSpec>;
