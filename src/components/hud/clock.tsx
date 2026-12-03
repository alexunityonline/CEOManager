"use client";

import { useSyncExternalStore } from "react";

const TIME_ZONE = "Europe/London";

const hoursMinutes = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const longDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});

function subscribe(onTick: () => void) {
  const id = setInterval(onTick, 15_000);
  return () => clearInterval(id);
}

// Whole seconds, so the snapshot stays stable between ticks.
const getNow = () => Math.floor(Date.now() / 1000);
// The server renders a blank clock. The real time arrives on hydration.
const getServerNow = () => 0;

export function Clock() {
  const now = useSyncExternalStore(subscribe, getNow, getServerNow);
  const date = now ? new Date(now * 1000) : null;

  return (
    <p className="hidden items-baseline gap-2 text-sm text-hud-muted sm:flex" suppressHydrationWarning>
      <span className="hidden lg:inline">{date ? longDate.format(date) : ""}</span>
      <span className="hud-display text-base text-hud-text tabular-nums">{date ? hoursMinutes.format(date) : "--:--"}</span>
    </p>
  );
}
