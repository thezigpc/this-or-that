// "Stop at closing" (admin setting, SDK 0.24.0 business hours): past closing time Next goes to
// the final results and new games are refused. Off, or with hours unknown, nothing changes.
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { fakeCore, sleep, startServer, setupRoom } from "../harness.mjs";

const TOKEN = "test-token";
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const hhmm = (ms) => new Date(ms).toISOString().slice(11, 16);
/** Every day the same hours, in UTC: opened 3 h ago, closed `minutesAgo` minutes ago. */
const closedAgo = (minutesAgo) => {
  const now = Date.now();
  const day = { open: hhmm(now - 3 * 3600_000), close: hhmm(now - minutesAgo * 60_000) };
  return { timezone: "UTC", hoursSupported: true, hours: Object.fromEntries(DAYS.map((d) => [d, day])) };
};
const openNow = () => {
  const now = Date.now();
  const day = { open: hhmm(now - 3600_000), close: hhmm(now + 3600_000) };
  return { timezone: "UTC", hoursSupported: true, hours: Object.fromEntries(DAYS.map((d) => [d, day])) };
};

async function admin(server, path, body) {
  const login = await (await fetch(`${server.url}/api/admin/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "pw-for-tests" }) })).json();
  const res = await fetch(`${server.url}/api/admin${path}`, {
    method: "PUT",
    headers: { "content-type": "application/json", authorization: `Bearer ${login.token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe("on a box with business hours", () => {
  let server, core;
  before(async () => {
    core = await fakeCore(TOKEN);
    server = await startServer({
      BG_GAME_ID: "thisorthat",
      BG_CORE_URL: core.url,
      BG_GAME_TOKEN: TOKEN,
      ADMIN_PASSWORD: "pw-for-tests",
      VENUE_TTL_MS: "50",
      HOURS_CHECK_MS: "100",
      ALL_VOTED_GRACE_MS: "50",
    });
  });
  after(async () => {
    await server.stop();
    await core.close();
  });

  const cmd = async (command, roomCode) =>
    (
      await fetch(`${server.url}/__bargames/command`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ command, roomCode }),
      })
    ).json();
  const toReveal = async (host, player) => {
    await player.waitFor((s) => s.phase === "question");
    await player.ok("vote", "a");
    await host.waitFor((s) => s.phase === "reveal");
  };

  test("hours not set: Stop at closing changes nothing", async () => {
    core.setVenue({ hoursSupported: true });
    assert.equal((await admin(server, "/settings", { stopAtClosing: true, closingGraceMinutes: 0 })).status, 200);
    const { host } = await setupRoom(server, ["Ann"]);
    await host.ok("start");
    const v = await host.waitFor((s) => s.phase === "question");
    assert.equal(v.venueClosed, undefined);
  });

  test("past closing: Next goes to the final results, new games are refused, the box's commands too", async () => {
    core.setVenue(openNow());
    await sleep(200);
    const { code, host, players } = await setupRoom(server, ["Ann"]);
    await host.ok("updateSettings", { rounds: 10 });
    await host.ok("start");
    await toReveal(host, players[0]);

    core.setVenue(closedAgo(5));
    await host.waitFor((s) => s.venueClosed === true, "closed", 3000);
    await host.ok("next");
    const over = await host.waitFor((s) => s.phase === "over");
    assert.equal(over.history.length, 1, "the game ends after the question already played");
    assert.match((await host.emit("start")).error, /The venue is closed/);
    assert.match((await cmd("start", code)).message ?? "", /game is over|venue is closed/);
    assert.match((await cmd("next_round", code)).message, /The venue is closed/);

    // A fresh room: Start is refused too.
    const fresh = await setupRoom(server, ["Bo"]);
    assert.match((await fresh.host.emit("start")).error, /The venue is closed/);
    assert.match((await cmd("start", fresh.code)).message, /The venue is closed/);
  });

  test("minutes after closing: still playing inside the grace time", async () => {
    core.setVenue(closedAgo(5));
    assert.equal((await admin(server, "/settings", { closingGraceMinutes: 30 })).status, 200);
    const { host } = await setupRoom(server, ["Ann"]);
    await host.ok("start");
    assert.equal((await host.waitFor((s) => s.phase === "question")).venueClosed, undefined);
    assert.equal((await admin(server, "/settings", { closingGraceMinutes: 999 })).status, 400);
  });

  test("the setting off: nothing changes after closing", async () => {
    core.setVenue(closedAgo(5));
    assert.equal((await admin(server, "/settings", { stopAtClosing: false, closingGraceMinutes: 0 })).status, 200);
    const { host } = await setupRoom(server, ["Ann"]);
    await host.ok("start");
    await host.waitFor((s) => s.phase === "question");
  });
});

describe("standalone", () => {
  let server;
  before(async () => {
    server = await startServer({ ADMIN_PASSWORD: "pw-for-tests", HOURS_CHECK_MS: "100" });
  });
  after(() => server.stop());

  test("Stop at closing on, no box: games run as always", async () => {
    assert.equal((await admin(server, "/settings", { stopAtClosing: true })).status, 200);
    await sleep(200);
    const { host } = await setupRoom(server, ["Ann"]);
    await host.ok("start");
    assert.equal((await host.waitFor((s) => s.phase === "question")).venueClosed, undefined);
  });
});
