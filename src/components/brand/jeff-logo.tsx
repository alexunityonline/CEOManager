import { cn } from "@/lib/utils";

// The wordmark is outlined paths (Syne ExtraBold), so no font is loaded for
// it. Size it by height or width only, never recolour or add effects.
const WORDMARK_RATIO = 4475 / 806;

type WordmarkProps = { height?: number; width?: number; className?: string };

// On-dark in the dark UI. Light mode is paper, so it takes the on-light file.
// Exports and anything on white use on-light too.
export function JeffWordmark({ height, width, className }: WordmarkProps) {
  const h = height ?? (width ? width / WORDMARK_RATIO : 24);
  const w = width ?? h * WORDMARK_RATIO;
  const size = { width: Math.round(w), height: Math.round(h) };
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, nothing to optimise */}
      <img src="/brand/jeff-logo-on-dark.svg" alt="JEFF" {...size} className={cn("hidden dark:block", className)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/jeff-logo-on-light.svg" alt="JEFF" {...size} className={cn("block dark:hidden", className)} />
    </>
  );
}

// The orb, only where the wordmark will not fit.
export function JeffMark({ size = 28, className }: { size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/jeff-mark.svg" alt="JEFF" width={size} height={size} className={className} />;
}
