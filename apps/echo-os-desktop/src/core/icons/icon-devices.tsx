import type { Artwork, Paint } from "./icon-materials";

export function link(): Artwork {
  return {
    middle: (
      <>
        <path
          d="M47 67H23Q13 67 13 57V29Q13 20 23 20H65Q75 20 75 29V32"
          fill="none"
          stroke="#c7ffff"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <rect x="24" y="74" width="26" height="6" rx="3" fill="#c7ffff" />
      </>
    ),
    front: (
      <g className="echo-part echo-phone">
        <rect
          x="57"
          y="40"
          width="30"
          height="45"
          rx="7"
          stroke="#fff"
          fill="none"
          strokeWidth="6"
        />
        <rect x="66" y="75" width="12" height="3" rx="1.5" />
      </g>
    ),
  };
}
export function remote(): Artwork {
  return {
    middle: <rect x="28" y="10" width="44" height="80" rx="13" />,
    front: (
      <>
        <rect x="42" y="15" width="16" height="4" rx="2" fill="#1799a3" />
        <path
          className="echo-part echo-pad"
          d="M39 41H61M50 30V52"
          stroke="#00afaa"
          strokeWidth="7"
          strokeLinecap="round"
        />
        <rect x="38" y="63" width="9" height="14" rx="4.5" fill="#58d7c6" />
        <rect x="53" y="63" width="9" height="14" rx="4.5" fill="#159d9f" />
      </>
    ),
  };
}
export function phone(): Artwork {
  return {
    middle: (
      <rect
        x="27"
        y="12"
        width="46"
        height="76"
        rx="12"
        stroke="#fff"
        fill="none"
        strokeWidth="7"
      />
    ),
    front: (
      <>
        <rect x="41" y="17" width="18" height="5" rx="2.5" />
        <rect x="41" y="77" width="18" height="4" rx="2" />
      </>
    ),
  };
}
export function storage(p: Paint, tower: boolean): Artwork {
  if (tower) {
    const unit = (y: number, opacity: number) => (
      <g transform={"translate(0 " + y + ")"} fillOpacity={opacity}>
        <rect x="16" width="68" height="18" rx="6" />
        <circle cx="71" cy="9" r="3.4" fill="#4678e5" />
      </g>
    );
    return { back: unit(64, 0.64), middle: unit(41, 0.82), front: unit(18, 1) };
  }
  return {
    middle: (
      <path
        d="M17 56 23 29Q24 22 32 22H68Q76 22 77 29L83 56Z"
        fill={p.gradient("#849cb8", "#506882")}
      />
    ),
    front: (
      <>
        <rect x="15" y="54" width="70" height="24" rx="8" fill="#334765" />
        <rect x="25" y="64" width="25" height="4" rx="2" fill="#c4d8ef" />
        <circle cx="71" cy="66" r="4" fill="#62efcf" />
      </>
    ),
  };
}
export function trash(p: Paint, full: boolean): Artwork {
  return {
    back: (
      <path
        d="M21 29H79L73 82Q72 91 64 91H36Q28 91 27 82Z"
        fill={p.gradient("#e5eef6", "#a6b7c7")}
        stroke="#71879e"
        strokeWidth="2"
      />
    ),
    middle: (
      <g strokeWidth="5" stroke="#f8fcff" strokeLinecap="round">
        <path d="M40 43 42 75M60 43 58 75" />
        {full && (
          <g className="mac-trash-contents" stroke="none">
            <path d="M30 25 24 12 42 5 53 18 69 8 77 28Z" fill="#e7f4ff" />
            <path d="M29 25 49 11 60 24Z" fill="#629dea" />
          </g>
        )}
      </g>
    ),
    front: (
      <g transform={full ? "rotate(-13 81 25)" : undefined}>
        <path
          d="M39 24V17Q39 13 43 13H57Q61 13 61 17V24"
          fill="none"
          stroke="#b2c4d7"
          strokeWidth="6"
        />
        <rect
          x="15"
          y="21"
          width="70"
          height="10"
          rx="5"
          fill="#f2f7fb"
          stroke="#8ca1b7"
          strokeWidth="1.7"
        />
      </g>
    ),
  };
}
export function terminal(): Artwork {
  return {
    middle: (
      <path
        d="M22 28 44 50 22 72"
        stroke="#8bf6cc"
        strokeWidth="9"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    ),
    front: <rect x="49" y="67" width="32" height="8" rx="4" />,
  };
}
export function audio(): Artwork {
  return {
    middle: (
      <path d="M21 37H31L49 22Q54 17 54 25V75Q54 83 49 78L31 63H21Q15 63 15 57V43Q15 37 21 37" />
    ),
    front: (
      <path
        d="M67 39V61M79 31V69"
        stroke="#fff"
        strokeWidth="7"
        strokeLinecap="round"
      />
    ),
  };
}
export function frame(): Artwork {
  return {
    middle: (
      <>
        <path d="M66 14A22 22 0 1 0 85 44A25 25 0 0 1 66 14Z" fill="#ffeba9" />
        <path
          d="M22 17 25 25 33 28 25 31 22 39 19 31 11 28 19 25Z"
          fill="#fff"
        />
      </>
    ),
    front: (
      <>
        <path
          d="M11 79 32 46Q35 41 39 46L65 81H14Q10 81 11 79"
          fill="#b9baff"
        />
        <path d="M38 81 59 55Q62 51 65 55L86 79Q87 81 83 81Z" />
      </>
    ),
  };
}
export function search(): Artwork {
  return {
    middle: (
      <path
        d="M63 63 81 81"
        fill="none"
        stroke="#c1efff"
        strokeWidth="11"
        strokeLinecap="round"
      />
    ),
    front: (
      <circle
        cx="43"
        cy="43"
        r="27"
        stroke="#fff"
        strokeWidth="9"
        fill="none"
      />
    ),
  };
}
