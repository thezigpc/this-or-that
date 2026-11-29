// "Stop at closing" (SDK 0.24.0 business hours). The admin setting is off by default. When
// it's on and the box knows the venue's hours, closed means: past closing time plus the
// admin's grace minutes, or before opening. Then the rooms refuse new games and Next goes to
// the final results. Hours not known (standalone, not set, an older box): never closed,
// everything works as before.

import { venueOpen } from "@bargames/sdk";
import { log } from "@bargames/gamekit/server";
import { getAdminSettings } from "./admin/settings.js";
import { bg } from "./bargames.js";
import { HOURS_CHECK_MS } from "./config.js";

let closed = false;
let timer: NodeJS.Timeout | undefined;
let onChange: () => void = () => {};

/** The venue is closed and the admin asked the game to stop at closing. Sync: the last check. */
export const venueClosed = (): boolean => closed;

/** Checks the venue's hours now; calls the change listener when the answer flips. */
export async function refreshHours(): Promise<boolean> {
  const s = getAdminSettings();
  let next = false;
  if (s.stopAtClosing && bg.connected) {
    try {
      const ctx = await bg.venue();
      const state = venueOpen(ctx.venue, Date.now(), { after: s.closingGraceMinutes });
      next = state.known && !state.open;
    } catch (err) {
      log.warn("hours", "couldn't read the venue's hours; carrying on as open", { err: String(err) });
    }
  }
  if (next !== closed) {
    closed = next;
    log.info("hours", next ? "venue closed: no new games" : "venue open again");
    onChange();
  }
  return closed;
}

/** Polls the hours (only does work on a box with the setting on). `changed`: broadcast rooms. */
export function watchHours(changed: () => void): void {
  onChange = changed;
  void refreshHours();
  clearInterval(timer);
  timer = setInterval(() => void refreshHours(), HOURS_CHECK_MS);
  timer.unref();
}
