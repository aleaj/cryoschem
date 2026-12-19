/**
 * CryoSchem logo ("stage stack"): one bar per fridge stage, warm (RT) to cold (MXC), narrowing towards the
 * mixing chamber, with one line running through all of them. Same drawing as docs/logo.svg and the favicon
 * in index.html — keep them in step.
 */
export const LOGO_STAGES = ['#e4572e', '#f3a712', '#6cc3a0', '#3a8dde', '#24408e'] as const;

export function Logo({ size = 18, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      {LOGO_STAGES.map((c, i) => (
        <rect key={c} x={8 + i * 4} y={9 + i * 10} width={48 - i * 8} height={6} rx={2} fill={c} />
      ))}
      <line x1="32" y1="4" x2="32" y2="60" stroke="#1d2433" style={{ stroke: 'var(--logo-line, #1d2433)' }} strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
