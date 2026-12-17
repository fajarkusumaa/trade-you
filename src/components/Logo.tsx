/** "TY" logo mark from the design (component t897R): a teal extruded glyph on a dark rounded tile. */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <rect x="0" y="0" width="24" height="24" rx="6.5" fill="#23292D" />
      <rect x="0.5" y="0.5" width="23" height="23" rx="6" fill="none" stroke="#FFFFFF" strokeOpacity="0.08" />
      <g transform="translate(4.734375 4.190253) scale(0.0492418)">
        <path
          fill="#0B4F44"
          d="M93.6 52l20.8-52 156 0 12.2 31.2-20.8 52-156 0z m20.8 78l31.2-78 52 0 12.2 31.2-31.2 78-52 0z m-70.7 46.8l18.7-46.8 52 0 12.2 31.2-18.7 46.8-52 0z m104 0l18.7-46.8 52 0 12.2 31.2-18.7 46.8-52 0z m-122.7 46.8l18.7-46.8 156 0 12.2 31.2-18.7 46.8-156 0z m27 62.4l25-62.4 52 0 12.2 31.2-25 62.4-52 0z"
        />
        <path
          fill="#4FD1B5"
          d="M114.4 0l156 0-20.8 52-156 0z m31.2 52l52 0-31.2 78-52 0z m-83.2 78l52 0-18.7 46.8-52 0z m104 0l52 0-18.7 46.8-52 0z m-122.7 46.8l156 0-18.7 46.8-156 0z m33.3 46.8l52 0-25 62.4-52 0z"
        />
      </g>
    </svg>
  );
}

export function PracticeBadge() {
  return (
    <span className="rounded bg-practice/[0.12] px-2 py-[3px] text-[11px] leading-[13px] font-semibold tracking-[0.6px] text-practice">
      PRACTICE
    </span>
  );
}
