export function SectionHeading({
  id,
  title,
  detail,
  aside,
}: {
  id: string;
  title: string;
  detail: string;
  // Right-hand link or count, e.g. "Open board".
  aside?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 id={id} className="min-w-0 truncate font-display text-[17px] leading-6 font-bold text-hud-text">
        {title} <span className="ml-1 font-sans text-[13px] font-normal text-hud-faint">{detail}</span>
      </h2>
      <span className="flex-1" aria-hidden="true" />
      {aside}
    </div>
  );
}

// Small uppercase link for a heading's aside slot.
export function HeadingLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 text-[13px] font-semibold whitespace-nowrap text-hud-accent transition-colors hover:text-[var(--accent-hover)]"
    >
      {children}
    </button>
  );
}
