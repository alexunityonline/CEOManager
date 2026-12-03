import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";

// Page frame for the Spine screens: the same dark HUD as the rest of
// JEFF, with a way back to Command.
export function SpineShell({ children, crumb }: { children: React.ReactNode; crumb?: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-hud-bg text-hud-text">
      <header className="sticky top-0 z-10 border-b border-hud-line bg-hud-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2">
          <Link href="/" className="hud-label flex items-center gap-1 text-[10px] hover:text-hud-accent">
            <ArrowLeft className="size-3.5" />
            Command
          </Link>
          <span className="h-4 w-px bg-hud-line" aria-hidden="true" />
          <Link href="/spine" className="hud-label text-[10px] text-hud-text hover:text-hud-accent">
            Spine
          </Link>
          {crumb}
          <span className="hud-sample ml-1 text-[9px]">v1 · read only</span>
          <span className="flex-1" />
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-5">{children}</main>
    </div>
  );
}

export const RAG_CHIP: Record<"green" | "amber" | "red", string> = {
  green: "chip-ok",
  amber: "chip-partly",
  red: "chip-urgent",
};

export const SEVERITY_CHIP: Record<"critical" | "high" | "medium" | "low", string> = {
  critical: "chip-urgent",
  high: "chip-partly",
  medium: "chip-waiting",
  low: "chip-faint",
};
