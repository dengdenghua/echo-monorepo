import type { Artwork, Paint } from "./icon-materials";

// Keep the white C and the separate dot legible even at favicon sizes.
export function core(p: Paint): Artwork {
  return {
    back: (
      <g transform="translate(0 2.2)" fill="#033b6c" fillOpacity="0.22">
        <path d="M76 17H47a33 33 0 0 0 0 66H76a8.5 8.5 0 0 0 0-17H47a16 16 0 0 1 0-32H76a8.5 8.5 0 0 0 0-17Z" />
        <circle cx="65" cy="50" r="10.5" />
      </g>
    ),
    middle: (
      <path
        d="M76 17H47a33 33 0 0 0 0 66H76a8.5 8.5 0 0 0 0-17H47a16 16 0 0 1 0-32H76a8.5 8.5 0 0 0 0-17Z"
        fill={p.gradient("#ffffff", "#dff6ff")}
      />
    ),
    front: (
      <g className="echo-part echo-core">
        <circle
          cx="65"
          cy="50"
          r="10.5"
          fill={p.gradient("#e2fff9", "#65efd9")}
        />
        <ellipse
          cx="62"
          cy="46.2"
          rx="3.5"
          ry="2.1"
          fill="#ffffff"
          fillOpacity="0.68"
        />
      </g>
    ),
  };
}
export function folder(p: Paint): Artwork {
  return {
    back: (
      <path
        d="M14 34Q14 23 24 23H39Q43 23 46 26L52 32H76Q86 32 86 42V64H14Z"
        fill="#b3eaff"
      />
    ),
    middle: (
      <rect
        className="echo-part echo-paper"
        x="21"
        y="36"
        width="58"
        height="26"
        rx="4"
        fill="#5faaff"
      />
    ),
    front: (
      <path
        d="M13 47Q13 43 17 43H83Q87 43 87 47V68Q87 79 76 79H24Q13 79 13 68Z"
        fill={p.gradient("#fff", "#e0f4ff")}
      />
    ),
  };
}

// Split alternating petals into two balanced groups with the same centre.
export function photo(): Artwork {
  const palette = [
    "#ff465c",
    "#ff9724",
    "#ffd128",
    "#52c950",
    "#0ebdce",
    "#2888ff",
    "#8455f3",
    "#ed50a2",
  ];
  const petals = palette.map((fill, i) => (
    <path
      key={fill}
      transform={"rotate(" + i * 45 + " 50 50)"}
      d="M50 49C42 44 36 34 37 25C38 16 45 10 54 10C61 10 65 14 65 21C65 31 59 42 50 49Z"
      fill={fill}
      fillOpacity=".88"
    />
  ));
  return {
    middle: (
      <g className="echo-part echo-petals">
        {petals.filter((_, i) => i % 2 === 0)}
      </g>
    ),
    front: (
      <g className="echo-part echo-petals">
        {petals.filter((_, i) => i % 2 === 1)}
      </g>
    ),
  };
}
export function cinema(): Artwork {
  return {
    middle: (
      <path
        d="M20 28Q20 15 31 21L72 45Q80 50 72 55L31 79Q20 85 20 72Z"
        fill="#ffbc84"
      />
    ),
    front: (
      <g className="echo-part echo-play">
        <path
          d="M37 23Q37 13 46 18L87 43Q96 50 87 57L46 82Q37 87 37 77Z"
          fill="#fff"
        />
        <path d="M37 25 72 45Q80 50 72 55L37 75Z" fill="#ffe9d9" />
      </g>
    ),
  };
}
export function grid(): Artwork {
  return {
    middle: (
      <>
        <rect x="18" y="18" width="27" height="27" rx="8" />
        <rect x="55" y="55" width="27" height="27" rx="8" />
      </>
    ),
    front: (
      <>
        <rect x="18" y="55" width="27" height="27" rx="8" fill="#e0d9ff" />
        <g className="echo-part echo-block">
          <rect
            x="55"
            y="17"
            width="27"
            height="27"
            rx="8"
            fill="#a3ffdf"
            transform="rotate(12 68.5 30.5)"
          />
        </g>
      </>
    ),
  };
}
export function monitor(): Artwork {
  return {
    middle: (
      <>
        <rect
          x="13"
          y="19"
          width="74"
          height="53"
          rx="10"
          stroke="#fff"
          strokeWidth="7"
          fill="none"
        />
        <rect x="32" y="79" width="36" height="6" rx="3" fill="#e1efff" />
      </>
    ),
    front: (
      <>
        <path
          d="M17 61 36 40Q39 36 43 40L54 51 62 44Q65 41 68 44L83 59V62Q83 68 77 68H23Q17 68 17 62Z"
          fill="#cfedff"
          fillOpacity=".66"
        />
        <circle
          className="echo-part echo-sun"
          cx="64"
          cy="34"
          r="5.5"
          fill="#fff"
        />
      </>
    ),
  };
}

// The globe opens at the cursor. Two curved lines leave enough space
// for the pointer to move independently at Dock and launcher sizes.
export function globe(): Artwork {
  return {
    middle: (
      <g fill="none" stroke="#fff" strokeLinecap="round">
        <path d="M79 34A33 33 0 1 0 46 82" strokeWidth="9" />
        <path d="M48 16Q27 32 38 65M16 51Q44 43 62 21" strokeWidth="7" />
      </g>
    ),
    front: (
      <path
        className="echo-part echo-web-cursor"
        d="M49 46Q47 40 53 42L86 54Q92 56 86 59L72 65Q70 66 69 68L63 83Q61 88 59 83Z"
        fill="#80ffe0"
      />
    ),
  };
}

export function gear(): Artwork {
  return {
    middle: (
      <g className="echo-part echo-cog" fill="#4c596d">
        {Array.from({ length: 8 }, (_, i) => (
          <path
            key={i}
            transform={"rotate(" + i * 45 + " 50 50)"}
            d="M41 25 43 14Q43 12 46 12H54Q57 12 57 14L59 25Z"
          />
        ))}
        <path
          fillRule="evenodd"
          d="M50 20A30 30 0 1 0 50 80A30 30 0 1 0 50 20ZM50 31A19 19 0 1 0 50 69A19 19 0 1 0 50 31Z"
        />
      </g>
    ),
    front: <circle cx="50" cy="50" r="11" fill="#536179" />,
  };
}
export function storeBag(p: Paint): Artwork {
  return {
    middle: (
      <path
        className="echo-part echo-handle"
        d="M35 39V33a15 15 0 0 1 30 0V39"
        fill="none"
        stroke="#e5fff6"
        strokeWidth="6"
      />
    ),
    front: (
      <>
        <path
          d="M20 38Q20 33 26 33H74Q80 33 80 38L84 72Q85 83 74 83H26Q15 83 16 72Z"
          fill={p.gradient("#fff", "#dcfff1")}
        />
        <path d="M36 52 50 44 64 52 50 60Z" fill="#40d49e" />
        <path d="M36 55 48.5 62V75L36 68Z" fill="#08b494" />
        <path d="M64 55 51.5 62V75L64 68Z" fill="#0a9d84" />
      </>
    ),
  };
}
