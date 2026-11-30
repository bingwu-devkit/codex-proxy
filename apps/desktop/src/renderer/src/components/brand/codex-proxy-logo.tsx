import type { SVGProps } from 'react';

export interface CodexProxyLogoProps extends SVGProps<SVGSVGElement> {
  /** Compact variant uses slightly stronger border contrast for small UI surfaces (24-32px). */
  compact?: boolean;
}

/**
 * Codex Proxy brand mark — Option D (Refraction Dual-Track Emblem)
 * Aligned with Sentry S.C.R.A.P.S. geometry, Blurple (#7553FF), Chonk depth, and Live Green (#00F261).
 */
export function CodexProxyLogo({
  compact = false,
  className,
  ...props
}: CodexProxyLogoProps) {
  return (
    <svg
      viewBox='0 0 64 64'
      fill='none'
      xmlns='http://www.w3.org/2000/svg'
      aria-hidden='true'
      className={className}
      {...props}
    >
      {/* Chonk bottom shadow plate */}
      <rect x='4' y='8' width='56' height='54' rx='14' fill='#100D16' />
      {/* Dark plum body tile */}
      <rect
        x='4'
        y='4'
        width='56'
        height='54'
        rx='14'
        fill='#1F1B29'
        stroke={compact ? '#534D5E' : '#46404F'}
        strokeWidth={compact ? 2.5 : 2}
      />
      {/* Top-left incoming track */}
      <path d='M16 25H31L39 17H48V25H42L34 33H16V25Z' fill='#FFFFFF' />
      {/* Bottom-left refraction shard */}
      <path d='M16 37H30L22 45H16V37Z' fill='#7553FF' fillOpacity='0.65' />
      {/* Bottom-right rewritten Blurple track */}
      <path d='M35 37H46.5V45H27L35 37Z' fill='#7553FF' />
      {/* Live rewritten output pulse block */}
      <rect x='42' y='37' width='6' height='8' rx='1.5' fill='#00F261' />
    </svg>
  );
}
