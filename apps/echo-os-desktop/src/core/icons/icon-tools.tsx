import type { Artwork, Paint } from "./icon-materials";

// Utility icons use broad silhouettes and at most one secondary mark.
export const toolArt = {
  book() {
    return {
      middle: (
        <path d="M13 26Q13 22 17 21Q33 18 47 27V80Q32 72 16 76Q13 76 13 73Z" />
      ),
      front: (
        <>
          <path
            d="M87 26Q87 22 83 21Q67 18 53 27V80Q68 72 84 76Q87 76 87 73Z"
            fill="#fff6da"
          />
          <path d="M65 22 76 20V47L70.5 43 65 47Z" fill="#ff7731" />
        </>
      ),
    };
  },
  "play-file"() {
    return {
      middle: (
        <>
          <path d="M22 25Q22 15 32 15H57L78 36V75Q78 85 68 85H32Q22 85 22 75Z" />
          <path d="M57 15V29Q57 36 64 36H78Z" fill="#ddbcff" />
        </>
      ),
      front: (
        <path
          d="M41 41Q41 38 45 40L64 51Q68 54 64 56L45 68Q41 70 41 66Z"
          fill="#9742ed"
        />
      ),
    };
  },
  puzzle() {
    return {
      middle: (
        <path d="M25 30H36Q38 30 37 27A11 11 0 1 1 57 27Q56 30 58 30H68Q74 30 74 36V75Q74 81 68 81H25Q18 81 18 74V65Q18 62 21 63A10 10 0 1 0 21 45Q18 46 18 43V37Q18 30 25 30" />
      ),
      front: <path d="M66 47H80A10 10 0 0 1 80 67H66Z" fill="#c1ffea" />,
    };
  },
  checklist() {
    return {
      middle: (
        <path
          d="M43 25H78M43 50H78M43 75H67"
          stroke="#677288"
          strokeWidth="6"
          strokeLinecap="round"
        />
      ),
      front: (
        <>
          <circle cx="24" cy="25" r="9" fill="#ff7041" />
          <circle cx="24" cy="50" r="9" fill="#18bd87" />
          <circle cx="24" cy="75" r="9" fill="#4e85ff" />
        </>
      ),
    };
  },
  shield() {
    return {
      middle: <path d="M50 12 82 24C82 55 79 72 50 87C21 72 18 55 18 24Z" />,
      front: (
        <path
          d="M34 48 46 60 66 38"
          stroke="#00aba5"
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      ),
    };
  },
  pulse() {
    return {
      middle: (
        <path
          d="M15 53H30L42 22 57 77 69 43 76 53H86"
          stroke="#67ffd6"
          strokeWidth="7"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      ),
      front: <circle cx="86" cy="53" r="5" />,
    };
  },
  chat() {
    return {
      middle: (
        <path d="M13 46C13 7 87 7 87 46C87 67 68 79 39 75L21 84 25 69Q13 61 13 46" />
      ),
      front: (
        <g fill="#2ec572">
          <circle cx="32" cy="47" r="4.7" />
          <circle cx="50" cy="47" r="4.7" />
          <circle cx="68" cy="47" r="4.7" />
        </g>
      ),
    };
  },
  kanban() {
    return {
      middle: (
        <>
          <rect x="17" y="21" width="18" height="40" rx="6" opacity=".68" />
          <rect x="65" y="21" width="18" height="29" rx="6" opacity=".82" />
        </>
      ),
      front: <rect x="41" y="21" width="18" height="59" rx="6" />,
    };
  },
  chart() {
    return {
      middle: (
        <>
          <rect x="17" y="52" width="17" height="28" rx="5" opacity=".63" />
          <rect x="42" y="35" width="17" height="45" rx="5" opacity=".83" />
        </>
      ),
      front: <rect x="67" y="18" width="17" height="62" rx="5" />,
    };
  },
  pen() {
    return {
      middle: (
        <>
          <path d="M23 59 62 20Q68 14 74 20L81 27Q86 32 80 38L41 77Z" />
          <path d="M23 59 41 77 18 83Z" fill="#fff3cd" />
        </>
      ),
      front: (
        <path
          d="M54 28 72 46M32 68 62 38"
          stroke="#ffae37"
          strokeWidth="4"
          fill="none"
        />
      ),
    };
  },
  quill() {
    return {
      middle: (
        <path d="M24 72Q22 19 85 13L81 34 65 42 78 41 70 54 50 60 63 60Q48 75 24 72" />
      ),
      front: <path d="M16 85Q39 46 76 23Q45 49 22 86Z" fill="#b0edff" />,
    };
  },
  helix() {
    return {
      middle: (
        <path
          d="M28 17C31 54 69 46 72 83"
          fill="none"
          stroke="#6effdf"
          strokeWidth="11"
          strokeLinecap="round"
        />
      ),
      front: (
        <path
          d="M72 17C69 54 31 46 28 83"
          fill="none"
          stroke="#fff"
          strokeWidth="11"
          strokeLinecap="round"
        />
      ),
    };
  },
  bolt() {
    return {
      middle: (
        <path d="M55 13Q59 8 59 16L55 41H78Q83 41 79 46L44 86Q39 92 40 83L45 58H21Q16 58 21 53Z" />
      ),
      front: <path d="M45 58 80 43 43 87Q39 90 40 83Z" fill="#fff1be" />,
    };
  },
  organization() {
    return {
      middle: (
        <>
          <path d="M18 78V29Q18 26 22 25L53 14Q56 13 56 17V78Z" />
          <path
            d="M29 36H32M42 36H45M29 49H32M42 49H45M29 62H32"
            fill="none"
            stroke="#5479ef"
            strokeWidth="6"
            strokeLinecap="round"
          />
        </>
      ),
      front: (
        <path
          d="M50 80C33 80 32 56 49 55A16 16 0 0 1 80 58C95 59 94 80 80 80Z"
          fill="#a9f6ee"
        />
      ),
    };
  },
  people() {
    return {
      middle: (
        <g fill="#ffcb99">
          <circle cx="66" cy="38" r="14" />
          <path d="M43 76C43 44 90 44 90 76Z" />
        </g>
      ),
      front: (
        <>
          <circle cx="38" cy="34" r="16" />
          <path d="M11 74C13 46 64 46 65 74Q65 79 60 79H16Q11 79 11 74" />
        </>
      ),
    };
  },
  mail() {
    return {
      middle: (
        <path
          d="M13 34 44 56Q50 60 56 56L87 34V68Q87 77 78 77H22Q13 77 13 68Z"
          fill="#e6f4ff"
        />
      ),
      front: <path d="M14 28Q16 23 23 23H77Q84 23 86 28L54 50Q50 53 46 50Z" />,
    };
  },
  downloads() {
    return {
      middle: (
        <path
          d="M17 64V71Q17 80 26 80H74Q83 80 83 71V64"
          fill="none"
          stroke="#bdedff"
          strokeWidth="7"
          strokeLinecap="round"
        />
      ),
      front: (
        <path
          d="M50 18V62M30 44 50 64 70 44"
          fill="none"
          stroke="#fff"
          strokeWidth="9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ),
    };
  },
} satisfies Record<string, (p: Paint) => Artwork>;
