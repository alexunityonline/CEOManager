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
    <div className="mb-3 flex items-center gap-3">
      <h2 id={id} className="hud-label shrink-0 text-hud-accent">
        {title} <span className="text-hud-faint">· {detail}</span>
      </h2>
      <span className="h-px flex-1 bg-hud-line" aria-hidden="true" />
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
      className="hud-label shrink-0 text-[9px] whitespace-nowrap transition-colors hover:text-hud-accent"
    >
      {children}
    </button>
  );
}
