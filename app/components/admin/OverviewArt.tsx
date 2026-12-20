/**
 * Decorative artwork for the Super Admin Overview: the hero illustration
 * (skyline, a family under an umbrella and a gold shield) and the soft
 * green-and-gold ribbons. Pure SVG, hidden from screen readers.
 */

/** Skyline, family under an umbrella and a gold shield with a tick. */
export function HeroIllustration({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 420 200" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="ov-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#B9C9A9" stopOpacity="0.55" />
          <stop offset="1" stopColor="#E8EEDC" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ov-shield" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FBE3A0" />
          <stop offset="0.45" stopColor="#E5B040" />
          <stop offset="1" stopColor="#B07A12" />
        </linearGradient>
        <linearGradient id="ov-shield-in" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F2C552" />
          <stop offset="1" stopColor="#C48A1A" />
        </linearGradient>
        <linearGradient id="ov-umb" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2E8A5E" />
          <stop offset="1" stopColor="#145C3E" />
        </linearGradient>
      </defs>

      {/* Skyline */}
      <g fill="url(#ov-sky)">
        <rect x="150" y="70" width="18" height="110" rx="1" />
        <rect x="172" y="95" width="22" height="85" rx="1" />
        <rect x="198" y="55" width="16" height="125" rx="1" />
        <rect x="218" y="85" width="26" height="95" rx="1" />
        <rect x="300" y="60" width="20" height="120" rx="1" />
        <rect x="324" y="30" width="16" height="150" rx="1" />
        <rect x="331" y="18" width="2" height="14" />
        <rect x="344" y="75" width="24" height="105" rx="1" />
        <rect x="372" y="50" width="18" height="130" rx="1" />
        <rect x="394" y="90" width="22" height="90" rx="1" />
      </g>

      {/* Umbrella */}
      <path d="M40 98 C 52 58, 128 58, 140 98 C 132 92, 122 92, 115 98 C 108 92, 97 92, 90 98 C 83 92, 72 92, 65 98 C 58 92, 47 92, 40 98 Z" fill="url(#ov-umb)" />
      <path d="M90 62 L90 58" stroke="#145C3E" strokeWidth="3" strokeLinecap="round" />
      <path d="M90 98 L90 120" stroke="#145C3E" strokeWidth="2.5" strokeLinecap="round" />

      {/* Family */}
      <g fill="#1F6E4A">
        <circle cx="70" cy="113" r="7" />
        <path d="M60 124 q10 -6 20 0 l2 30 h-5 l-2 26 h-10 l-2 -26 h-5 z" />
        <circle cx="111" cy="113" r="7" />
        <path d="M101 124 q10 -6 20 0 l2 30 h-5 l-2 26 h-10 l-2 -26 h-5 z" />
        <circle cx="90" cy="136" r="5.5" />
        <path d="M83 145 q7 -4 14 0 l1.5 18 h-3.5 l-1.5 17 h-7 l-1.5 -17 h-3.5 z" />
        <path d="M80 130 L86 146" stroke="#1F6E4A" strokeWidth="3" strokeLinecap="round" />
        <path d="M100 130 L94 146" stroke="#1F6E4A" strokeWidth="3" strokeLinecap="round" />
      </g>

      {/* Shield */}
      <g transform="translate(232 8)">
        <path d="M58 0 L112 18 V70 C112 112 86 138 58 152 C30 138 4 112 4 70 V18 Z" fill="url(#ov-shield)" />
        <path d="M58 12 L101 26 V70 C101 104 80 126 58 139 C36 126 15 104 15 70 V26 Z" fill="url(#ov-shield-in)" />
        <path d="M58 12 L101 26 V70 C101 104 80 126 58 139" fill="#FFFFFF" fillOpacity="0.12" />
        <path d="M34 74 L52 92 L86 54" fill="none" stroke="#FFFFFF" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

/** Soft green-and-gold ribbons, stretched to the full width. */
export function Ribbons({ className = '', flip = false }: { className?: string; flip?: boolean }) {
  return (
    <svg
      viewBox="0 0 1440 140"
      preserveAspectRatio="none"
      className={className}
      style={flip ? { transform: 'scaleX(-1)' } : undefined}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`ov-rib-g-${flip ? 'b' : 'a'}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#2E8A5E" stopOpacity="0.55" />
          <stop offset="0.55" stopColor="#9CCB8F" stopOpacity="0.35" />
          <stop offset="1" stopColor="#E9C46A" stopOpacity="0.25" />
        </linearGradient>
        <linearGradient id={`ov-rib-y-${flip ? 'b' : 'a'}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#F3D58A" stopOpacity="0.1" />
          <stop offset="0.5" stopColor="#E9C46A" stopOpacity="0.55" />
          <stop offset="1" stopColor="#F6E3B0" stopOpacity="0.2" />
        </linearGradient>
      </defs>
      <path d="M0 95 C 260 30, 520 130, 820 80 S 1240 20, 1440 70 V140 H0 Z" fill={`url(#ov-rib-g-${flip ? 'b' : 'a'})`} />
      <path d="M0 110 C 300 60, 600 140, 900 100 S 1300 60, 1440 95" fill="none" stroke={`url(#ov-rib-y-${flip ? 'b' : 'a'})`} strokeWidth="6" />
      <path d="M0 125 C 320 95, 640 150, 960 118 S 1320 100, 1440 115 V140 H0 Z" fill="#FFFFFF" fillOpacity="0.55" />
    </svg>
  );
}

/** One soft wave along the bottom of a KPI card, in the card's colour. */
export function CardWave({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 70" preserveAspectRatio="none" className={className} aria-hidden="true" focusable="false">
      <path d="M0 48 C 70 20, 130 62, 210 40 S 340 8, 400 30 V70 H0 Z" fill="currentColor" fillOpacity="0.45" />
      <path d="M0 58 C 90 38, 170 72, 260 52 S 360 36, 400 46 V70 H0 Z" fill="currentColor" fillOpacity="0.7" />
    </svg>
  );
}
