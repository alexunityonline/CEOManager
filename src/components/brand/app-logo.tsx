import { cn } from "@/lib/utils";

// The Unity Online wordmark plus "CEO MANAGER" in Exo Bold, outlined, so no
// font is loaded for it. Size it by height or width only, never recolour.
const WORDMARK_RATIO = 474 / 47;

type WordmarkProps = { height?: number; width?: number; className?: string };

// On-dark in the dark UI. Light mode is paper, so it takes the on-light file.
// Exports and anything on white use on-light too.
export function AppWordmark({ height, width, className }: WordmarkProps) {
  const h = height ?? (width ? width / WORDMARK_RATIO : 24);
  const w = width ?? h * WORDMARK_RATIO;
  const size = { width: Math.round(w), height: Math.round(h) };
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, nothing to optimise */}
      <img src="/brand/app-logo-on-dark.svg" alt="CEO Manager" {...size} className={cn("hidden dark:block", className)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/app-logo-on-light.svg" alt="CEO Manager" {...size} className={cn("block dark:hidden", className)} />
    </>
  );
}

// The CM mark, only where the wordmark will not fit.
export function AppMark({ size = 28, className }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/app-mark.svg" alt="CEO Manager" width={size} height={size} className={className} />;
}
