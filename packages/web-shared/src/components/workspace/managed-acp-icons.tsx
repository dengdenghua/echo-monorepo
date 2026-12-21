/** Brand square emblems for store-managed ACP execution engines. */

/** Official Claude sunburst mark (Lobe Icons / Anthropic). */
export function ClaudeCodeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      data-testid="claude-code-logo"
      aria-hidden="true"
    >
      <path
        d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"
        fill="#D97757"
        fillRule="nonzero"
      />
    </svg>
  );
}

/** Official Qwen mark from chat.qwen.ai; see brands/README.md. */
export function QwenCodeIcon({ className }: { className?: string }) {
  return (
    <img
      src="/brands/qwen.png"
      alt=""
      aria-hidden="true"
      data-testid="qwen-code-logo"
      className={className ? `object-contain ${className}` : "object-contain"}
    />
  );
}

/** Official Kimi geometric mark (Lobe Icons / Moonshot AI). */
export function KimiCodeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={
        className ? `text-foreground ${className}` : "text-foreground"
      }
      data-testid="kimi-code-logo"
      aria-hidden="true"
    >
      <path
        d="M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z"
        fill="#1783FF"
      />
      <path
        d="M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Official Pi geometric mark. Source: https://pi.dev/logo.svg */
export function PiIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="140 140 520 520"
      className={className}
      data-testid="pi-logo"
      aria-hidden="true"
    >
      <path
        fill="#F09082"
        d="M165.29 165.29H517.36V400H400V282.65H165.29Z"
      />
      <path
        fill="#4D9ABF"
        d="M165.29 282.65H282.65V400H400V517.36H282.65V634.72H165.29Z"
      />
      <path
        fill="#F1BE58"
        d="M517.36 400H634.72V634.72H517.36Z"
      />
    </svg>
  );
}

/** Official ZCode mark from zcode.z.ai; see brands/README.md. */
export function ZCodeIcon({ className }: { className?: string }) {
  return (
    <img
      src="/brands/zcode.png"
      alt=""
      aria-hidden="true"
      data-testid="zcode-logo"
      className={className ? `object-contain ${className}` : "object-contain"}
    />
  );
}

/** Official light/dark Hermes Agent logos from hermes-agent.nousresearch.com; see brands/README.md. */
export function HermesIcon({ className }: { className?: string }) {
  return (
    <span
      className={className ? `inline-block ${className}` : "inline-block"}
      data-testid="hermes-logo"
      aria-hidden="true"
    >
      <img
        src="/brands/hermes-light.png"
        alt=""
        className="size-full object-contain dark:hidden"
      />
      <img
        src="/brands/hermes-dark.png"
        alt=""
        className="hidden size-full object-contain dark:block"
      />
    </span>
  );
}

/** MiniMax Coral-Magenta wave emblem for MiniMax Code (mcode). */
export function MiniMaxCodeIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      data-testid="minimax-code-logo"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="minimax-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FF5A5F" />
          <stop offset="100%" stopColor="#E63973" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="5.5" fill="url(#minimax-grad)" />
      <path
        d="M5.25 16.5V7.75a1.1 1.1 0 0 1 1.9-.75L12 12.15 16.85 7a1.1 1.1 0 0 1 1.9.75v8.75"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="2.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="16.4" r="1.3" fill="#FFFFFF" />
    </svg>
  );
}
