import {
  type IconSpec,
  circle,
  ellipsePath,
  rr,
  ring,
  capsule,
  star4,
  ECHO_C_SHELL,
  HERO_PLAY_TRIANGLE,
  CARD_PLAY_TRIANGLE,
  ROUNDED_BOLT,
  SMOOTH_GEAR,
  HUB_TOP_FACE,
  HUB_LEFT_FACE,
  HUB_RIGHT_FACE,
  PHOTO_PETAL,
} from "./echo-app-icons-geometry";

export const CORE_ICON_SPECS = {
  "echo-brand": {
    bg: ["#2B74FF", "#1E4AE8", "#162DB8"],
    tvBg: ["#2B74FF", "#1E4AE8", "#162DB8"],
    ambient: "#5AE6FF",
    shadow: "#0E238A",
    layers: [
      {
        d: ECHO_C_SHELL,
        depth: "mid",
        kind: "frost",
        transform: "translate(46 50) scale(1.05) translate(-50 -50)",
        opacity: 0.62,
      },
      { d: ECHO_C_SHELL, depth: "front", kind: "glass" },
      {
        d: circle(67, 50, 9.5),
        depth: "front",
        kind: "tint",
        colors: ["#ECFFFF", "#5CE8FF", "#129CFF"],
        halo: [67, 50, 22, "#5AE6FF"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 42),
        kind: "flat",
        colors: ["rgba(120,232,255,0.16)", "rgba(56,180,255,0.02)"],
      },
      {
        d: "M-10 70C36 32 118 76 170 26V104H-10Z",
        kind: "flat",
        colors: ["rgba(140,235,255,0.14)", "rgba(56,180,255,0.01)"],
      },
    ],
  },

  play: {
    bg: ["#FF6B6B", "#F23557", "#D41A46"],
    tvBg: ["#FF6B6B", "#F23557", "#D41A46"],
    ambient: "#FFC2B8",
    shadow: "#8F0F2E",
    layers: [
      {
        d: ring(50, 50, 38, 36.8),
        depth: "back",
        kind: "flat",
        colors: ["rgba(255,255,255,0.16)", "rgba(255,255,255,0.03)"],
        evenodd: true,
      },
      {
        d: circle(50, 50, 30),
        depth: "mid",
        kind: "frost",
      },
      {
        d: circle(50, 50, 22.5),
        depth: "mid",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.04)"],
      },
      {
        d: HERO_PLAY_TRIANGLE,
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: "M-8 66C32 32 76 74 168 30V104H-8Z",
        kind: "flat",
        colors: ["rgba(255,210,200,0.16)", "rgba(255,130,150,0.02)"],
      },
    ],
  },

  flower: {
    // Luminous Pure Pearl Canvas (Apple/Huawei/Xiaomi Photos freshness)
    bg: ["#FFFFFF", "#F7F9FD", "#EBF0F8"],
    tvBg: ["#FFFFFF", "#F7F9FD", "#EBF0F8"],
    lightCanvas: true,
    ambient: "#FFD8B5",
    shadow: "#64748B",
    layers: [
      // 4 Diagonal translucent frosted glass petals (mid parallax plane)
      {
        d: PHOTO_PETAL,
        depth: "mid",
        kind: "tint",
        colors: ["#FFC44D", "#FF8B28"],
        opacity: 0.84,
        transform: "rotate(45 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "mid",
        kind: "tint",
        colors: ["#4CE89C", "#18C27C"],
        opacity: 0.84,
        transform: "rotate(135 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "mid",
        kind: "tint",
        colors: ["#A688FF", "#6C4EF6"],
        opacity: 0.84,
        transform: "rotate(225 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "mid",
        kind: "tint",
        colors: ["#FF7CB8", "#EC3D86"],
        opacity: 0.84,
        transform: "rotate(315 50 50)",
      },
      // 4 Cardinal overlapping petals + crisp pearl center gem (front parallax plane)
      {
        d: PHOTO_PETAL,
        depth: "front",
        kind: "tint",
        colors: ["#FF7566", "#F23B4B"],
        opacity: 0.86,
      },
      {
        d: PHOTO_PETAL,
        depth: "front",
        kind: "tint",
        colors: ["#FFE055", "#FFAA1D"],
        opacity: 0.86,
        transform: "rotate(90 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "front",
        kind: "tint",
        colors: ["#3CE8D6", "#12B5B8"],
        opacity: 0.86,
        transform: "rotate(180 50 50)",
      },
      {
        d: PHOTO_PETAL,
        depth: "front",
        kind: "tint",
        colors: ["#54D8FF", "#1E8EF5"],
        opacity: 0.86,
        transform: "rotate(270 50 50)",
      },
      {
        d: circle(50, 50, 5.4),
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 44),
        kind: "flat",
        colors: ["rgba(255,212,175,0.24)", "rgba(186,230,255,0.08)"],
      },
      {
        d: circle(80, 48, 56),
        kind: "flat",
        colors: ["rgba(203,213,225,0.10)", "rgba(203,213,225,0.01)"],
      },
    ],
  },

  grid: {
    bg: ["#9472FF", "#6842F5", "#4D29D9"],
    tvBg: ["#9472FF", "#6842F5", "#4D29D9"],
    ambient: "#B8DEFF",
    shadow: "#2D1699",
    layers: [
      {
        d: rr(20, 20, 26, 26, 8.5),
        depth: "mid",
        kind: "glass",
        opacity: 0.94,
      },
      {
        d: rr(54, 54, 26, 26, 8.5),
        depth: "mid",
        kind: "frost",
        colors: ["rgba(255,255,255,0.68)", "rgba(255,255,255,0.38)"],
      },
      { d: rr(20, 54, 26, 26, 8.5), depth: "front", kind: "glass" },
      {
        d: rr(54, 20, 26, 26, 8.5),
        depth: "front",
        kind: "tint",
        colors: ["#DCFFFF", "#5CE4FF", "#1CA0F8"],
        transform: "rotate(8 67 33)",
        halo: [67, 33, 21, "#5CE4FF"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 44),
        kind: "flat",
        colors: ["rgba(186,230,255,0.12)", "rgba(186,230,255,0.01)"],
      },
      {
        d: "M-10 72C38 28 118 80 170 24V104H-10Z",
        kind: "flat",
        colors: ["rgba(255,255,255,0.13)", "rgba(255,255,255,0.01)"],
      },
    ],
  },

  monitor: {
    // 100% front-facing minimalist frosted glass display (zero Vista tilt)
    bg: ["#48B8FF", "#1E7FF5", "#1256D4"],
    tvBg: ["#48B8FF", "#1E7FF5", "#1256D4"],
    ambient: "#94F0FF",
    shadow: "#0B3691",
    layers: [
      {
        d: rr(35, 73.5, 30, 5.2, 2.6),
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(14, 18.5, 72, 49, 11.5),
        depth: "mid",
        kind: "frost",
        opacity: 0.78,
      },
      {
        d: rr(16, 20, 68, 46, 10),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(20.5, 24.5, 59, 37, 6.5),
        depth: "front",
        kind: "tint",
        colors: ["#70E8FF", "#2A88FF", "#3A4DF2"],
      },
      {
        d: "M20.5 49C33 39 45 55 59 42C66 35 73 37 79.5 41V61.5H20.5Z",
        depth: "front",
        kind: "tint",
        colors: ["rgba(205,250,255,0.82)", "rgba(74,230,220,0.68)"],
        clipTo: rr(20.5, 24.5, 59, 37, 6.5),
      },
      {
        d: "M20.5 54C36 45 50 58 79.5 48V61.5H20.5Z",
        depth: "front",
        kind: "tint",
        colors: ["rgba(255,255,255,0.52)", "rgba(130,220,255,0.34)"],
        clipTo: rr(20.5, 24.5, 59, 37, 6.5),
      },
    ],
    tvBackdrop: [
      {
        d: "M-6 64C40 44 120 44 166 64",
        kind: "flat",
        colors: ["rgba(190,248,255,0.24)", "rgba(190,248,255,0.06)"],
        stroke: 2.0,
      },
    ],
  },

  gear: {
    // Clean Luminous Silver-Mist Canvas + smooth 8-lobe anodized gear & pearl ring
    bg: ["#F1F5FA", "#DFE7F2", "#C9D5E6"],
    tvBg: ["#F1F5FA", "#DFE7F2", "#C9D5E6"],
    lightCanvas: true,
    ambient: "#7CD4FF",
    shadow: "#475569",
    layers: [
      {
        d: ring(50, 50, 38.5, 37),
        depth: "back",
        kind: "flat",
        colors: ["rgba(100,116,139,0.20)", "rgba(100,116,139,0.06)"],
        evenodd: true,
      },
      {
        d: SMOOTH_GEAR,
        depth: "mid",
        kind: "tint",
        colors: ["#94A7BE", "#667994", "#485A75"],
        evenodd: true,
      },
      {
        d: ring(50, 50, 21, 12),
        depth: "front",
        kind: "glass",
        evenodd: true,
      },
      {
        d: circle(50, 50, 7.2),
        depth: "front",
        kind: "tint",
        colors: ["#B8F4FF", "#38A8FF", "#166CE8"],
        halo: [50, 50, 14, "#5CE0FF"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 46),
        kind: "flat",
        colors: ["rgba(148,163,184,0.12)", "rgba(148,163,184,0.01)"],
      },
      {
        d: "M-8 66C44 36 116 70 168 30V104H-8Z",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.02)"],
      },
    ],
  },

  search: {
    // Airy Ice-Sky Canvas + bold oceanic frosted search ring & translucent lens
    bg: ["#EAF5FF", "#D2EAFF", "#B5DCFF"],
    tvBg: ["#EAF5FF", "#D2EAFF", "#B5DCFF"],
    lightCanvas: true,
    ambient: "#5CC8FF",
    shadow: "#2B6CB0",
    layers: [
      {
        d: circle(45, 44, 33),
        depth: "back",
        kind: "flat",
        colors: ["rgba(56,168,255,0.14)", "rgba(56,168,255,0.03)"],
      },
      {
        d: circle(45, 44, 17.5),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(112,226,255,0.48)", "rgba(38,144,250,0.22)"],
      },
      {
        d: capsule(59, 58, 76, 75, 5.8),
        depth: "mid",
        kind: "tint",
        colors: ["#5CC4FF", "#1D78F2"],
      },
      {
        d: ring(45, 44, 24.5, 14.2),
        depth: "front",
        kind: "tint",
        colors: ["#4EB2FF", "#1C74F2", "#1252C8"],
        evenodd: true,
      },
      {
        d: "M35.5 39a11.5 11.5 0 0 1 11.5-10.5",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#E0F6FF"],
        stroke: 2.8,
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 52),
        kind: "flat",
        colors: ["rgba(56,168,255,0.10)", "rgba(56,168,255,0.01)"],
      },
      {
        d: "M-8 32C46 66 112 28 168 62V104H-8Z",
        kind: "flat",
        colors: ["rgba(255,255,255,0.28)", "rgba(255,255,255,0.02)"],
      },
    ],
  },

  "play-file": {
    // Modern frosted stacked media cards + floating play crystal (zero vintage film reel)
    bg: ["#B878FF", "#8546F5", "#5F2CE0"],
    tvBg: ["#B878FF", "#8546F5", "#5F2CE0"],
    ambient: "#F0C4FF",
    shadow: "#3C1799",
    layers: [
      {
        d: rr(18, 15, 54, 58, 12),
        depth: "back",
        kind: "frost",
        transform: "rotate(-10 45 44)",
        opacity: 0.85,
      },
      {
        d: rr(24, 21, 54, 58, 12),
        depth: "mid",
        kind: "glass",
      },
      {
        d: circle(51, 50, 16.5),
        depth: "front",
        kind: "tint",
        colors: ["#C982FF", "#8240F5", "#5B26D9"],
        halo: [51, 50, 22, "#D29CFF"],
      },
      {
        d: CARD_PLAY_TRIANGLE,
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 44),
        kind: "flat",
        colors: ["rgba(245,220,255,0.14)", "rgba(245,220,255,0.01)"],
      },
      {
        d: "M-8 26C48 64 114 26 168 62V104H-8Z",
        kind: "flat",
        colors: ["rgba(245,220,255,0.15)", "rgba(245,220,255,0.01)"],
      },
    ],
  },

  phone: {
    // Sleek front-facing frosted capsule controller + integrated signal dot & touch ring
    bg: ["#32E0E8", "#10A8D4", "#0C78B8"],
    tvBg: ["#32E0E8", "#10A8D4", "#0C78B8"],
    ambient: "#A4FFF8",
    shadow: "#074B80",
    layers: [
      {
        d: rr(30, 15, 40, 70, 17),
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(34.5, 19.5, 31, 61, 13),
        depth: "front",
        kind: "glass",
      },
      {
        d: circle(50, 25, 1.8),
        depth: "front",
        kind: "tint",
        colors: ["#C8FCFF", "#28AEFF"],
        halo: [50, 25, 6, "#7CEEFF"],
      },
      {
        d: ring(50, 41, 10.2, 6),
        depth: "front",
        kind: "tint",
        colors: ["#4AD8FF", "#1686F0"],
        evenodd: true,
      },
      {
        d: circle(50, 41, 3.1),
        depth: "front",
        kind: "tint",
        colors: ["#7CEBFF", "#1E92F5"],
      },
      {
        d: `${rr(42, 59, 16, 4.2, 2.1)}${rr(44.5, 67, 11, 3.8, 1.9)}`,
        depth: "front",
        kind: "tint",
        colors: ["#6EE4FF", "#2296F2"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 44),
        kind: "flat",
        colors: ["rgba(180,255,252,0.14)", "rgba(180,255,252,0.01)"],
      },
      {
        d: "M-8 66C42 36 114 70 168 32V104H-8Z",
        kind: "flat",
        colors: ["rgba(180,255,252,0.14)", "rgba(180,255,252,0.01)"],
      },
    ],
  },

  bolt: {
    // Sunset tangerine-gold + translucent frost halo disc + smooth-corner lightning + starlight
    bg: ["#FFC44D", "#FF7F3F", "#F24B4B"],
    tvBg: ["#FFC44D", "#FF7F3F", "#F24B4B"],
    ambient: "#FFF0A8",
    shadow: "#B52B1E",
    layers: [
      {
        d: circle(50, 50, 32),
        depth: "mid",
        kind: "frost",
      },
      {
        d: star4(73.5, 25.5, 7.5, 2.1),
        depth: "mid",
        kind: "frost",
        halo: [73.5, 25.5, 13, "#FFF3B8"],
      },
      {
        d: ROUNDED_BOLT,
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: circle(80, 48, 46),
        kind: "flat",
        colors: ["rgba(255,248,210,0.18)", "rgba(255,210,160,0.01)"],
      },
      {
        d: "M-8 74C42 40 116 66 168 22V104H-8Z",
        kind: "flat",
        colors: ["rgba(255,245,200,0.14)", "rgba(255,210,160,0.01)"],
      },
    ],
  },

  picture: {
    // Frameless twilight frosted art glass card + luminous sun + pastel alpine waves
    bg: ["#FFA87A", "#F26688", "#9D5BF2"],
    tvBg: ["#FFA87A", "#F26688", "#9D5BF2"],
    ambient: "#FFE3AE",
    shadow: "#6D288C",
    layers: [
      {
        d: rr(16, 20, 68, 60, 14),
        depth: "mid",
        kind: "frost",
      },
      {
        d: circle(63, 35.5, 8.2),
        depth: "mid",
        kind: "glass",
        halo: [63, 35.5, 18, "#FFE699"],
        clipTo: rr(16, 20, 68, 60, 14),
      },
      {
        d: "M16 58C28 45 40 43 52 53C63 62 72 48 84 54V66A14 14 0 0 1 70 80H30A14 14 0 0 1 16 66Z",
        depth: "mid",
        kind: "tint",
        colors: ["rgba(182,130,255,0.68)", "rgba(116,78,242,0.72)"],
        clipTo: rr(16, 20, 68, 60, 14),
      },
      {
        d: "M16 63C29 49 41 48 52 58C63 67 72 53 84 59V66A14 14 0 0 1 70 80H30A14 14 0 0 1 16 66Z",
        depth: "front",
        kind: "glass",
        opacity: 0.94,
        clipTo: rr(16, 20, 68, 60, 14),
      },
    ],
    tvBackdrop: [
      {
        d: "M12 68a78 28 0 0 1 136 0",
        kind: "flat",
        colors: ["rgba(255,240,200,0.22)", "rgba(255,190,150,0.05)"],
        stroke: 1.8,
      },
    ],
  },

  folder: {
    // TV: Fresh Mint-Emerald (Media Sources); Desktop: Clear Azure Blue (Finder)
    bg: ["#58C4FF", "#2284F8", "#145CD6"],
    tvBg: ["#3CE8B2", "#14B898", "#0D8A82"],
    ambient: "#9EFFF0",
    shadow: "#085C66",
    layers: [
      {
        d: "M17 31a8 8 0 0 1 8-8h14.5a7.5 7.5 0 0 1 5.8 2.8l3.2 4H75a8 8 0 0 1 8 8v28a8 8 0 0 1-8 8H25a8 8 0 0 1-8-8Z",
        depth: "mid",
        kind: "frost",
      },
      {
        d: rr(23, 33, 54, 15, 5),
        depth: "mid",
        kind: "tint",
        colors: ["#F4FFFD", "#D0FAF2"],
      },
      {
        d: rr(16, 40, 68, 37, 10),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(39, 55.5, 22, 4.5, 2.25),
        depth: "front",
        kind: "tint",
        colors: ["#4AE6CC", "#169EC2"],
      },
    ],
    tvBackdrop: [
      {
        d: circle(44, 22, 34),
        kind: "flat",
        colors: ["rgba(215,255,250,0.16)", "rgba(215,255,250,0.01)"],
      },
      {
        d: "M-8 68C44 38 110 76 168 34V104H-8Z",
        kind: "flat",
        colors: ["rgba(215,255,250,0.16)", "rgba(215,255,250,0.01)"],
      },
    ],
  },

  bag: {
    // Faceted translucent glass prism + glowing cyan crystal core (ECHO Hub)
    bg: ["#38E8A2", "#12B87E", "#0B8A66"],
    ambient: "#9EFFE6",
    shadow: "#075943",
    layers: [
      {
        d: HUB_LEFT_FACE,
        depth: "mid",
        kind: "frost",
      },
      {
        d: HUB_RIGHT_FACE,
        depth: "mid",
        kind: "tint",
        colors: ["rgba(216,255,242,0.72)", "rgba(128,232,202,0.52)"],
      },
      {
        d: HUB_TOP_FACE,
        depth: "front",
        kind: "glass",
      },
      {
        d: circle(50, 50, 9.2),
        depth: "front",
        kind: "tint",
        colors: ["#F2FFFF", "#5CE6FF", "#0E8CE8"],
        halo: [50, 50, 20, "#5CE6FF"],
      },
    ],
  },

  globe: {
    // Translucent frost meridian sphere + sweeping pearl orbital ring + AI beacon
    bg: ["#2CE8D2", "#0EB6B8", "#0A859E"],
    ambient: "#78FFF2",
    shadow: "#065666",
    layers: [
      {
        d: "M13.85 64.62A39 13 -22 0 1 86.15 35.38",
        depth: "back",
        kind: "flat",
        colors: ["rgba(255,255,255,0.48)", "rgba(180,255,255,0.22)"],
        stroke: 2.8,
      },
      {
        d: circle(50, 50, 24.5),
        depth: "mid",
        kind: "frost",
      },
      {
        d: ellipsePath(50, 50, 11.2, 24.2),
        depth: "mid",
        kind: "flat",
        colors: ["#1290B5", "#0B668A"],
        stroke: 2.0,
        opacity: 0.42,
      },
      {
        d: "M26 50H74",
        depth: "mid",
        kind: "flat",
        colors: ["#1290B5", "#0B668A"],
        stroke: 2.0,
        opacity: 0.38,
      },
      {
        d: "M13.85 64.62A39 13 -22 0 0 86.15 35.38",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#A8FCFF"],
        stroke: 3.4,
      },
      {
        d: circle(81.5, 34, 4.8),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFFF", "#8CF8FF", "#16B4EA"],
        halo: [81.5, 34, 12, "#8CF8FF"],
      },
    ],
  },
} satisfies Record<string, IconSpec>;
