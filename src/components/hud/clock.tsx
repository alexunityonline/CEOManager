"use client";

import { useSyncExternalStore } from "react";

const TIME_ZONE = "Europe/London";

const hoursMinutes = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const seconds = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, second: "2-digit" });
const longDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

function subscribe(onTick: () => void) {
  const id = setInterval(onTick, 1000);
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
    <div className="text-right" suppressHydrationWarning>
      <p className="hud-display text-3xl leading-none text-hud-text sm:text-4xl">
        {date ? hoursMinutes.format(date) : "--:--"}
        <span className="ml-0.5 text-lg text-hud-accent sm:text-xl">
          :{date ? seconds.format(date).padStart(2, "0") : "--"}
        </span>
      </p>
      <p className="hud-label mt-1 text-[9px]">{date ? longDate.format(date) : " "}</p>
    </div>
  );
}
