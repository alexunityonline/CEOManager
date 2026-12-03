// Switches for parts of the app that exist in the code but are off.
//
// Nudges, regular group messages and the due-today pull were written in
// Max Planck's voice for his own team (src/lib/nudges.ts, messages.ts,
// due-today.ts). They stay in the code, with their tables, but must not
// run here until they are rewritten for Alex. While this is false the
// buttons and panels are hidden, the actions refuse, and the due-today
// cron does nothing.
export const NUDGES_ENABLED = false;

export const NUDGES_OFF_MESSAGE = "Nudges and team messages are switched off in CEO Manager.";
