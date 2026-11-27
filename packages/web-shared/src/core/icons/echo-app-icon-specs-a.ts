import type { IconSpec } from "./echo-app-icon-primitives";
import {
  circle,
  ellipsePath,
  rr,
  ring,
  ECHO_C_SHELL,
  DOWNLOAD_ARROW,
  DOWNLOAD_TRAY,
  HEX_GEAR,
  HUB_TOP_FACE,
  HUB_LEFT_FACE,
  HUB_RIGHT_FACE,
} from "./echo-app-icon-primitives";

export const ICONS_A = {
  "echo-brand": {
    bg: ["#4862FF", "#2838D6", "#131B82"],
    tvBg: ["#2D44A8", "#182466", "#0B1033"],
    ambient: "#38D6FF",
    layers: [
      { d: ECHO_C_SHELL, depth: "mid", kind: "glass" },
      {
        d: circle(66.5, 50, 9.2),
        depth: "front",
        kind: "tint",
        colors: ["#EEFFFF", "#5CE1FF", "#0E8CE8"],
        halo: [66.5, 50, 22, "#4CE2FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M34 16a46 46 0 0 0 0 64M126 16a46 46 0 0 1 0 64",
        kind: "flat",
        colors: ["rgba(110,224,255,0.22)", "rgba(56,214,255,0.06)"],
        stroke: 1.6,
      },
    ],
  },

  folder: {
    bg: ["#5AC4FF", "#1F7EF2", "#0D52C4"],
    tvBg: ["#2BC2D4", "#0F85A3", "#07435C"],
    ambient: "#85F2FF",
    layers: [
      {
        d: "M16 30a7 7 0 0 1 7-7h16.5a7 7 0 0 1 5.4 2.6l3.4 4.2H77a7 7 0 0 1 7 7V68a7 7 0 0 1-7 7H23a7 7 0 0 1-7-7Z",
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.68)", "rgba(210,248,255,0.42)"],
      },
      {
        d: rr(21.5, 31.5, 57, 15, 4),
        depth: "mid",
        kind: "tint",
        colors: ["#E5FCFF", "#B4EFF8"],
      },
      {
        d: rr(15.5, 37.5, 69, 40.5, 8.5),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(37, 54.5, 26, 4.2, 2.1),
        depth: "front",
        kind: "flat",
        colors: ["#45D4E8", "#0F8DA8"],
      },
    ],
    tvBackdrop: [
      {
        d: "M12 22h22M126 22h22M12 74h26M122 74h26",
        kind: "flat",
        colors: ["rgba(180,250,255,0.2)", "rgba(180,250,255,0.06)"],
        stroke: 2,
      },
    ],
  },

  grid: {
    // Original Echo 2x2 Bento Glass Grid (3 pearl tiles + 1 tilted cyan active tile)
    bg: ["#3D6AE0", "#21409E", "#102059"],
    tvBg: ["#6B5BFF", "#3D2BBF", "#1D136E"],
    ambient: "#7AE8FF",
    layers: [
      { d: rr(20, 20, 26, 26, 7.5), depth: "mid", kind: "glass" },
      { d: rr(20, 54, 26, 26, 7.5), depth: "front", kind: "glass" },
      {
        d: rr(54, 54, 26, 26, 7.5),
        depth: "mid",
        kind: "glass",
        opacity: 0.9,
      },
      {
        d: rr(54, 20, 26, 26, 7.5),
        depth: "front",
        kind: "tint",
        colors: ["#C8FCFF", "#4AD8FF", "#1492F0"],
        transform: "rotate(12 67 33)",
        halo: [67, 33, 22, "#4CE2FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M14 28H146M14 68H146M30 10V86M130 10V86",
        kind: "flat",
        colors: ["rgba(255,255,255,0.16)", "rgba(255,255,255,0.04)"],
        stroke: 1.2,
      },
    ],
  },

  bag: {
    // Original Echo Hub: Isometric 3D faceted glass prism + glowing cyan core
    bg: ["#3CC2FF", "#1E68EB", "#122B8A"],
    ambient: "#68E8FF",
    layers: [
      {
        d: HUB_LEFT_FACE,
        depth: "mid",
        kind: "tint",
        colors: ["#DCEBFF", "#A6C8FA"],
      },
      {
        d: HUB_RIGHT_FACE,
        depth: "mid",
        kind: "tint",
        colors: ["#B4D4FF", "#7AA8F5"],
      },
      {
        d: HUB_TOP_FACE,
        depth: "front",
        kind: "glass",
      },
      {
        d: circle(50, 50, 9.5),
        depth: "front",
        kind: "tint",
        colors: ["#F2FFFF", "#5CE6FF", "#0E8CE8"],
        halo: [50, 50, 22, "#5CE6FF"],
      },
    ],
  },

  globe: {
    // Original Echo AI Browser: Deep ocean aurora + meridian glass globe + tilted orbital light ring
    bg: ["#1AD2E6", "#186AE8", "#0E297E"],
    ambient: "#4AF2EA",
    layers: [
      {
        d: circle(50, 50, 25.5),
        depth: "mid",
        kind: "tint",
        colors: [
          "rgba(255,255,255,0.92)",
          "rgba(210,242,255,0.72)",
          "rgba(148,212,255,0.82)",
        ],
      },
      // Globe meridian & latitude glass curves
      {
        d: ellipsePath(50, 50, 12, 25),
        depth: "mid",
        kind: "flat",
        colors: ["#1B72EB", "#0E4CB5"],
        stroke: 2.3,
        opacity: 0.48,
      },
      {
        d: "M25.5 50H74.5",
        depth: "mid",
        kind: "flat",
        colors: ["#1B72EB", "#0E4CB5"],
        stroke: 2.3,
        opacity: 0.42,
      },
      // Sweeping tilted orbital ring around the globe
      {
        d: "M16 57.5A37 13.5 -24 1 0 84 42.5A37 13.5 -24 1 0 16 57.5Z",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#7CEEFF"],
        stroke: 4.2,
      },
      // Starlight AI node on orbit
      {
        d: circle(75, 36.5, 5.2),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFFF", "#7EF4FF", "#1BB8F5"],
        halo: [75, 36.5, 13, "#7EF4FF"],
      },
    ],
  },

  flower: {
    // Original Echo Photos: Two fanned Liquid Glass gallery frames with golden sun & alpine peaks
    bg: ["#FFB457", "#F0587E", "#6538D9"],
    ambient: "#FFD27D",
    layers: [
      // Back tilted frosted glass photo frame
      {
        d: rr(21, 21, 56, 56, 9.5),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.58)", "rgba(240,232,255,0.3)"],
        transform: "rotate(-10 49 49)",
      },
      // Front crisp pearl-framed gallery card
      {
        d: rr(22, 22, 58, 58, 10),
        depth: "front",
        kind: "glass",
        transform: "rotate(3 51 51)",
      },
      // Inner scenic canvas
      {
        d: rr(26.5, 26.5, 49, 49, 6.8),
        depth: "front",
        kind: "tint",
        colors: ["#FFE29E", "#FF9472", "#5D54E0"],
        transform: "rotate(3 51 51)",
      },
      {
        d: circle(61, 38, 6.2),
        depth: "front",
        kind: "tint",
        colors: ["#FFFFE0", "#FFD44D"],
        clipTo: rr(26.5, 26.5, 49, 49, 6.8),
        transform: "rotate(3 51 51)",
      },
      {
        d: "M26.5 64L42 48.5l13 12 9-8.5 11.5 11.5v5.2a6.8 6.8 0 0 1-6.8 6.8H33.3a6.8 6.8 0 0 1-6.8-6.8Z",
        depth: "front",
        kind: "tint",
        colors: ["#38BDF8", "#1D4ED8"],
        clipTo: rr(26.5, 26.5, 49, 49, 6.8),
        transform: "rotate(3 51 51)",
      },
    ],
  },

  phone: {
    // Original Echo Screen Cast: Recessed backdrop screen + borderless handheld glass slab (no Dynamic Island)
    bg: ["#3AD4F2", "#1F6EEB", "#13328F"],
    ambient: "#72F2FF",
    layers: [
      {
        d: rr(18, 22, 48, 36, 7),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.42)", "rgba(186,230,255,0.18)"],
      },
      {
        d: rr(42, 20, 38, 62, 9),
        depth: "front",
        kind: "glass",
      },
      {
        d: rr(46, 25, 30, 50, 5.5),
        depth: "front",
        kind: "tint",
        colors: ["#5CE6FF", "#267BF5", "#1C3FAA"],
      },
      {
        d: "M53 56a12 12 0 0 1 16 0M57 62a6 6 0 0 1 8 0",
        depth: "front",
        kind: "flat",
        colors: ["#FFFFFF", "#BAF6FF"],
        stroke: 3,
      },
    ],
  },

  database: {
    bg: ["#FFFFFF", "#F2F5FA", "#DCE3EE"],
    layers: [
      {
        d: rr(20, 61.5, 60, 16, 6.5),
        depth: "mid",
        kind: "tint",
        colors: ["#388BFF", "#1354D8"],
      },
      {
        d: rr(20, 42.5, 60, 16, 6.5),
        depth: "mid",
        kind: "tint",
        colors: ["#55A6FF", "#2370EC"],
      },
      {
        d: rr(20, 23.5, 60, 16, 6.5),
        depth: "front",
        kind: "tint",
        colors: ["#7BC4FF", "#388AF7"],
      },
      {
        d: `${circle(30.5, 31.5, 2.5)}${circle(30.5, 50.5, 2.5)}${circle(30.5, 69.5, 2.5)}`,
        depth: "front",
        kind: "flat",
        colors: ["#B8FFF0", "#64F5D2"],
      },
      {
        d: `${rr(39, 29.9, 29, 3.2, 1.6)}${rr(39, 48.9, 29, 3.2, 1.6)}${rr(39, 67.9, 29, 3.2, 1.6)}`,
        depth: "front",
        kind: "flat",
        colors: ["rgba(255,255,255,0.88)", "rgba(255,255,255,0.68)"],
      },
    ],
  },

  checklist: {
    // Original Echo Task Space: Emerald-teal squircle + pearl task card + bold check & progress bars
    bg: ["#3CE3B8", "#109E90", "#085259"],
    ambient: "#85FFDF",
    layers: [
      {
        d: rr(21, 18, 58, 64, 11),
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
        d: `${rr(49, 37, 21, 6, 3)}${rr(28, 56, 42, 6, 3)}${rr(28, 67, 28, 6, 3)}`,
        depth: "front",
        kind: "tint",
        colors: ["#94D8D2", "#5EB5AE"],
      },
    ],
  },

  shield: {
    bg: ["#FFD559", "#FF9E1B", "#E36A00"],
    layers: [
      {
        d: "M50 15.5L77.5 26v21c0 17.6-11.7 30.5-27.5 37.5C34.2 77.5 22.5 64.6 22.5 47V26Z",
        depth: "mid",
        kind: "glass",
      },
      {
        d: "M50 15.5L77.5 26v21c0 17.6-11.7 30.5-27.5 37.5Z",
        depth: "mid",
        kind: "flat",
        colors: ["rgba(255,255,255,0.45)", "rgba(226,232,240,0.28)"],
      },
      {
        d: "M37.5 49.8l8.8 8.8 17.2-17.6",
        depth: "front",
        kind: "flat",
        colors: ["#F58400", "#D96200"],
        stroke: 6.8,
      },
    ],
  },

  pulse: {
    bg: ["#2E3542", "#171B22", "#0B0D12"],
    ambient: "#28DF88",
    layers: [
      {
        d: "M14 30H86M14 50H86M14 70H86M30 14V86M50 14V86M70 14V86",
        depth: "back",
        kind: "flat",
        colors: ["#64F5B0", "#64F5B0"],
        stroke: 1,
        opacity: 0.1,
      },
      {
        d: "M14 54H31l8.5-25L51 74l9-34 7 14H86",
        depth: "front",
        kind: "flat",
        colors: ["#A8FFD2", "#2AE088", "#10B566"],
        stroke: 5.5,
        halo: [50, 50, 32, "#2AE088"],
      },
    ],
  },

  gear: {
    // Original Echo Hexagonal-Core Precision Gear on dark slate titanium (desktop) & warm silver-titanium (TV)
    bg: ["#525E73", "#2B3445", "#151A24"],
    tvBg: ["#8592A6", "#535F73", "#2B3342"],
    ambient: "#8ED2FF",
    layers: [
      {
        d: ring(50, 50, 21.5, 16),
        depth: "mid",
        kind: "flat",
        colors: ["rgba(255,255,255,0.28)", "rgba(255,255,255,0.08)"],
        evenodd: true,
      },
      {
        d: HEX_GEAR,
        depth: "mid",
        kind: "glass",
        evenodd: true,
      },
      {
        d: circle(50, 50, 6.8),
        depth: "front",
        kind: "tint",
        colors: ["#C8F7FF", "#46B8FF", "#1678E8"],
        halo: [50, 50, 17, "#46B8FF"],
      },
    ],
    tvBackdrop: [
      {
        d: "M20 48a60 60 0 0 1 120 0M28 48a52 52 0 0 0 104 0",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.06)"],
        stroke: 1.5,
      },
    ],
  },

  downloads: {
    bg: ["#6BD0FF", "#2282F5", "#0C58D4"],
    ambient: "#85E3FF",
    layers: [
      { d: DOWNLOAD_TRAY, depth: "mid", kind: "glass", opacity: 0.9 },
      { d: DOWNLOAD_ARROW, depth: "front", kind: "glass" },
    ],
  },

  trash: {
    layers: [
      {
        d: ellipsePath(50, 87.5, 22, 4),
        depth: "back",
        kind: "flat",
        colors: ["rgba(9,20,40,0.26)", "rgba(9,20,40,0.08)"],
      },
      {
        d: "M27 29.5h46L68.4 82a5.2 5.2 0 0 1-5.2 4.8H36.8A5.2 5.2 0 0 1 31.6 82Z",
        depth: "mid",
        kind: "tint",
        colors: [
          "rgba(248,251,255,0.96)",
          "rgba(220,229,242,0.9)",
          "rgba(184,197,216,0.94)",
        ],
      },
      {
        d: "M39.5 38l1.5 40.5M50 38v40.5M60.5 38L59 78.5",
        depth: "front",
        kind: "flat",
        colors: ["#8A99B0", "#708199"],
        stroke: 2.3,
        opacity: 0.72,
      },
      { d: rr(23.5, 22.5, 53, 7.5, 3.75), depth: "front", kind: "glass" },
      {
        d: rr(41.5, 17, 17, 5.8, 2.9),
        depth: "front",
        kind: "tint",
        colors: ["#EDF2F8", "#B2BFD2"],
      },
    ],
  },

  "trash-full": {
    layers: [
      {
        d: rr(32, 18, 16, 18, 3),
        depth: "mid",
        kind: "glass",
        transform: "rotate(-14 40 27)",
      },
      {
        d: rr(45, 15.5, 17, 19, 3),
        depth: "mid",
        kind: "glass",
        transform: "rotate(10 53 25)",
      },
      {
        d: rr(54, 20, 14, 16, 3),
        depth: "mid",
        kind: "tint",
        colors: ["#F0F6FF", "#C4D7F2"],
        transform: "rotate(22 61 28)",
      },
      {
        d: ellipsePath(50, 87.5, 22, 4),
        depth: "back",
        kind: "flat",
        colors: ["rgba(9,20,40,0.26)", "rgba(9,20,40,0.08)"],
      },
      {
        d: "M27 32h46l-4.4 50a5.2 5.2 0 0 1-5.2 4.8H36.6a5.2 5.2 0 0 1-5.2-4.8Z",
        depth: "front",
        kind: "tint",
        colors: [
          "rgba(248,251,255,0.96)",
          "rgba(220,229,242,0.9)",
          "rgba(184,197,216,0.94)",
        ],
      },
      {
        d: "M39.5 40.5L41 78.5M50 40.5v38M60.5 40.5L59 78.5",
        depth: "front",
        kind: "flat",
        colors: ["#8A99B0", "#708199"],
        stroke: 2.3,
        opacity: 0.72,
      },
      { d: rr(24.5, 29.5, 51, 5.5, 2.75), depth: "front", kind: "glass" },
    ],
    group: { from: 0, to: 3, className: "mac-trash-contents" },
  },

  play: {
    bg: ["#FF6272", "#DF1E3E", "#8A0A22"],
    tvBg: ["#FF5A6E", "#D61B3C", "#6E081D"],
    ambient: "#FF9CA8",
    layers: [
      {
        d: ring(50, 50, 39, 37.5),
        depth: "back",
        kind: "flat",
        colors: ["rgba(255,255,255,0.24)", "rgba(255,255,255,0.06)"],
        evenodd: true,
      },
      {
        d: circle(50, 50, 29.5),
        depth: "mid",
        kind: "tint",
        colors: ["rgba(255,255,255,0.34)", "rgba(255,255,255,0.14)"],
      },
      {
        d: "M42 34.5c0-3.1 3.4-5 6-3.3l22.2 15.5c2.4 1.6 2.4 5 0 6.6L48 68.8c-2.6 1.7-6-.2-6-3.3Z",
        depth: "front",
        kind: "glass",
      },
    ],
    tvBackdrop: [
      {
        d: "M12 24h10M12 40h10M12 56h10M12 72h10M138 24h10M138 40h10M138 56h10M138 72h10",
        kind: "flat",
        colors: ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.08)"],
        stroke: 3,
      },
    ],
  },
} satisfies Record<string, IconSpec>;
