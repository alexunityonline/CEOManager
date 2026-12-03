"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";
import { JeffWordmark } from "@/components/brand/jeff-logo";
import { cn } from "@/lib/utils";
import type { OrbState } from "./orb";

// three.js is only fetched when the orb is actually shown.
const Orb = dynamic(() => import("./orb"), { ssr: false });

const WIDE = "(min-width: 1024px)";
const STATES: OrbState[] = ["idle", "listening", "working", "speaking"];

function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

// The orb and its core status. Children sit over the stage, e.g. the KPI
// readouts in its corners. The command bar goes between this and
// OrbFooter.
export function OrbStage({ state, children }: { state: OrbState; children?: React.ReactNode }) {
  // Phones skip the orb entirely, so they never load three.js.
  const wide = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col items-center">
      <p className="hud-label flex items-center gap-2 pt-1 text-[9px]">
        <span className="inline-block size-1.5 rounded-full bg-hud-accent shadow-[0_0_8px_var(--hud-glow)]" />
        Core · <span className="text-hud-text">{state}</span>
      </p>

      <div className="relative min-h-0 w-full flex-1">
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,var(--hud-glow)_0%,transparent_45%)] opacity-40"
          aria-hidden="true"
        />
        {wide && <Orb state={state} />}
        {children}
      </div>
    </div>
  );
}

// Wordmark and the orb state pills, under the command bar.
export function OrbFooter({ state, onPreview }: { state: OrbState; onPreview: (state: OrbState) => void }) {
  return (
    <div className="relative flex flex-col items-center">
      <JeffWordmark width={200} />
      <div className="mt-3 mb-1 flex gap-1" role="group" aria-label="Preview orb states">
        {STATES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onPreview(s)}
            aria-pressed={s === state}
            className={cn(
              "hud-label rounded-sm border px-2 py-0.5 text-[9px] transition-colors",
              s === state
                ? "hud-glow text-hud-text"
                : "border-transparent text-hud-faint hover:text-hud-muted",
            )}
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}
