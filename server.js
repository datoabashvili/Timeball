import express from "express";
import { mock } from "./mock.js";

const KEY = process.env.API_FOOTBALL_KEY;
const MOCK = !KEY;
const PORT = process.env.PORT || 3000;
const TZ = process.env.TZ_NAME || "Asia/Tbilisi";
const POLL_MS = (Number(process.env.POLL_SECONDS) || 30) * 1000;

// ლიგის ID-ები გადაამოწმე API-Football დოკუმენტაციაში (/leagues?search=...)
const LEAGUES = [
  { id: 39, name: "პრემიერ ლიგა · ინგლისი", season: 2025 },
  { id: 140, name: "ლა ლიგა · ესპანეთი", season: 2025 },
  { id: 135, name: "სერია A · იტალია", season: 2025 },
  { id: 78, name: "ბუნდესლიგა · გერმანია", season: 2025 },
  { id: 61, name: "ლიგა 1 · საფრანგეთი", season: 2025 },
  { id: 326, name: "ეროვნული ლიგა · საქართველო", season: 2025 },
];
const byId = Object.fromEntries(LEAGUES.map((l) => [l.id, l]));

/* ---------- ქეში (პროვაიდერის ლიმიტის დასაცავად) ---------- */
const cache = new Map();
async function cached(key, ttlSec, fn) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;
  if (hit?.pending) return hit.pending; // ერთი და იგივე მოთხოვნა ორჯერ არ გაიგზავნოს
  const pending = fn()
    .then((val) => { cache.set(key, { val, exp: Date.now() + ttlSec * 1000 }); return val; })
    .catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { ...hit, pending });
  return pending;
}

/* ---------- API-Football ---------- */
async function apiGet(path, params) {
  const url = new URL("https://v3.football.api-sports.io" + path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const r = await fetch(url, { headers: { "x-apisports-key": KEY } });
  if (!r.ok) throw new Error("API " + r.status);
  return (await r.json()).response;
}

const LIVE = new Set(["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT"]);
const DONE = new Set(["FT", "AET", "PEN"]);
const fmtTime = (iso) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ, hour12: false }).format(new Date(iso));

function norm(f) {
  const code = f.fixture.status.short;
  const st = LIVE.has(code) ? "live" : DONE.has(code) ? "ft" : "ns";
  const min =
    st === "live" ? (code === "HT" ? "შესვ." : (f.fixture.status.elapsed || 0) + "'")
    : st === "ft" ? "დასრ."
    : fmtTime(f.fixture.date);
  return {
    id: f.fixture.id, l: String(f.league.id),
    h: f.teams.home.name, a: f.teams.away.name,
    s: st === "ns" ? null : [f.goals.home ?? 0, f.goals.away ?? 0],
    st, min, t: f.fixture.timestamp,
    d: new Intl.DateTimeFormat("ka", { weekday: "long", day: "numeric", month: "long", timeZone: TZ }).format(new Date(f.fixture.date)),
  };
}

function fmtEvent(e) {
  const m = e.time.elapsed + (e.time.extra ? "+" + e.time.extra : "") + "'";
  const who = `${e.player?.name ?? ""} (${e.team.name})`;
  if (e.type === "Goal") return [m, (e.detail === "Missed Penalty" ? "❌ " : "⚽ ") + who];
  if (e.type === "Card") return [m, (e.detail.includes("Red") ? "🟥 " : "🟨 ") + who];
  return null;
}

const STAT_KA = {
  "Ball Possession": "ბურთის ფლობა", "Total Shots": "დარტყმები",
  "Shots on Goal": "კარში", "Corner Kicks": "კუთხურები", "Fouls": "დარღვევები",
};
function fmtStats(s) {
  if (s.length < 2) return [];
  const val = (team, k) => parseInt(team.statistics.find((x) => x.type === k)?.value) || 0;
  return Object.entries(STAT_KA).map(([k, ka]) => [ka, val(s[0], k), val(s[1], k)]);
}

/* ---------- მონაცემების ფუნქციები ---------- */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

async function getMatches(date) {
  if (MOCK) return mock.matches;
  return cached("m:" + date, 60, async () => {
    const all = await apiGet("/fixtures", { date, timezone: TZ });
    return all.filter((f) => byId[f.league.id]).map(norm).sort((a, b) => a.t - b.t);
  });
}

async function getDetail(id) {
  if (MOCK) return mock.detail(id);
  return cached("d:" + id, 30, async () => {
    const [ev, stats] = await Promise.all([
      apiGet("/fixtures/events", { fixture: id }),
      apiGet("/fixtures/statistics", { fixture: id }),
    ]);
    return { ev: ev.map(fmtEvent).filter(Boolean), x: fmtStats(stats) };
  });
}

async function getStandings(lid) {
  const lg = byId[lid];
  if (!lg) return null;
  if (MOCK) return mock.standings[lid] || [];
  return cached("s:" + lid, 600, async () => {
    const r = await apiGet("/standings", { league: lid, season: lg.season });
    const rows = r[0]?.league?.standings?.[0] || [];
    return rows.map((x) => [x.rank, x.team.name, x.all.played, x.all.win, x.all.draw, x.all.lose, x.goalsDiff, x.points]);
  });
}

/* ---------- გუნდის ფორმა: ბოლო 10 მატჩი + კუთხურები/დარტყმები ---------- */
// დასრულებული მატჩის სტატისტიკა აღარ იცვლება, ამიტომ დიდი ხნით ვინახავთ და პროვაიდერს ერთხელ ვკითხავთ
const getFixtureStats = (id) => cached("fs:" + id, 30 * 86400, () => apiGet("/fixtures/statistics", { fixture: id }));
const statVal = (t, k) => parseInt(t?.statistics.find((x) => x.type === k)?.value) || 0;

async function getTeamForm(teamId, league, season) {
  return cached(`tf:${teamId}:${league}`, 3600, async () => {
    const fx = await apiGet("/fixtures", { team: teamId, league, season, last: 10 });
    const done = fx.filter((f) => DONE.has(f.fixture.status.short)).sort((a, b) => b.fixture.timestamp - a.fixture.timestamp);
    return Promise.all(done.map(async (f) => {
      const home = f.teams.home.id === teamId;
      const st = await getFixtureStats(f.fixture.id);
      const me = st.find((t) => t.team.id === teamId), op = st.find((t) => t.team.id !== teamId);
      return {
        date: f.fixture.date, opp: (home ? f.teams.away : f.teams.home).name, ha: home ? "H" : "A",
        gf: home ? f.goals.home : f.goals.away, ga: home ? f.goals.away : f.goals.home,
        cf: statVal(me, "Corner Kicks"), ca: statVal(op, "Corner Kicks"),
        sf: statVal(me, "Total Shots"), sa: statVal(op, "Total Shots"), pos: statVal(me, "Ball Possession"),
      };
    }));
  });
}

async function getForm(fixtureId) {
  if (MOCK) return mock.form();
  const [f] = await apiGet("/fixtures", { id: fixtureId });
  const [h, a] = await Promise.all([
    getTeamForm(f.teams.home.id, f.league.id, f.league.season),
    getTeamForm(f.teams.away.id, f.league.id, f.league.season),
  ]);
  return { home: { name: f.teams.home.name, m: h }, away: { name: f.teams.away.name, m: a } };
}

/* ---------- HTTP ---------- */
const app = express();
const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req)); }
  catch (e) { console.error(e.message); res.status(502).json({ error: "provider_error" }); }
};

app.get("/api/matches", wrap(async (req) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : today();
  return {
    date,
    leagues: Object.fromEntries(LEAGUES.map((l) => [l.id, l.name])),
    matches: await getMatches(date),
  };
}));
app.get("/api/matches/:id/form", wrap((req) => getForm(Number(req.params.id))));
app.get("/api/matches/:id", wrap((req) => getDetail(Number(req.params.id))));
app.get("/api/standings/:league", wrap(async (req) => (await getStandings(Number(req.params.league))) ?? []));

/* ---------- ლაივი (Server-Sent Events) ---------- */
const clients = new Set();
app.get("/api/stream", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.flushHeaders();
  res.write("retry: 5000\n\n");
  clients.add(res);
  req.on("close", () => clients.delete(res));
});

async function poll() {
  if (!clients.size) return; // ვინც არ უყურებს, API-ს არ ვკითხულობთ
  try {
    const live = MOCK
      ? mock.tick()
      : (await apiGet("/fixtures", { live: "all" })).filter((f) => byId[f.league.id]).map(norm);
    const msg = `data: ${JSON.stringify(live)}\n\n`;
    clients.forEach((c) => c.write(msg));
  } catch (e) { console.error("poll:", e.message); }
}
setInterval(poll, POLL_MS);

app.use(express.static("public"));
app.listen(PORT, () => console.log(`http://localhost:${PORT}  ${MOCK ? "(დემო რეჟიმი)" : "(API-Football)"}`));
