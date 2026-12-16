// FootyStats MCP – schlanker MCP-Server (Streamable HTTP, zustandslos) für die FootyStats-API.
// Umgebungsvariablen: FOOTYSTATS_KEY (Pflicht), MCP_PATH (geheimer Pfad, z. B. /mcp-abc123), PORT (setzt Render).
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const KEY = process.env.FOOTYSTATS_KEY || "example";
const MCP_PATH = process.env.MCP_PATH || "/mcp";
const PORT = parseInt(process.env.PORT || "3000", 10);
const BASE = process.env.FOOTYSTATS_BASE || "https://api.football-data-api.com";
const TZ = "Europe/Berlin";

// ---------- Abruf mit kleinem Zwischenspeicher (spart Abrufe) ----------
const cache = new Map();
const TTL_MS = 10 * 60 * 1000;
let lastMeta = null;

async function fs(endpoint, params = {}) {
  const qs = new URLSearchParams({ key: KEY, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")) });
  const url = `${BASE}/${endpoint}?${qs}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < TTL_MS) return hit.v;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "footystats-mcp/1.0" } });
    const text = await r.text();
    let j;
    try { j = JSON.parse(text); } catch { throw new Error(`FootyStats antwortete nicht mit JSON (HTTP ${r.status}): ${text.slice(0, 200)}`); }
    if (!r.ok || j.success === false) throw new Error(`FootyStats-Fehler (HTTP ${r.status}): ${j.message || text.slice(0, 200)}`);
    if (j.metadata) lastMeta = j.metadata;
    cache.set(url, { t: Date.now(), v: j });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return j;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Hilfsfunktionen ----------
const num = (v) => (v === undefined || v === null || v === "" || v === -1 || v === "-1" ? null : Number(v));
const r2 = (v) => { const n = num(v); return n === null || Number.isNaN(n) ? null : Math.round(n * 100) / 100; };
const odd = (v) => { const n = r2(v); return n !== null && n > 1 ? n : null; };
const clean = (o) => {
  if (Array.isArray(o)) return o.map(clean);
  if (o && typeof o === "object") {
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      const c = clean(v);
      if (c === null || c === undefined || c === "" || (typeof c === "object" && !Array.isArray(c) && Object.keys(c).length === 0)) continue;
      out[k] = c;
    }
    return out;
  }
  return o;
};
const localTime = (unix) => {
  if (!unix) return null;
  const d = new Date(Number(unix) * 1000);
  const f = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  return f.format(d).replace(",", "");
};
const out = (data) => ({
  content: [{ type: "text", text: JSON.stringify(clean({ ...data, kontingent: lastMeta ? { rest: lastMeta.request_remaining, limit: lastMeta.request_limit } : undefined })) }],
});
const fail = (e) => ({ isError: true, content: [{ type: "text", text: `Fehler: ${e.message || e}` }] });

// Vorab-Werte eines Spiels (gleich für Tagesliste und Spieldetails)
function matchCore(m) {
  const done = m.status === "complete";
  return {
    id: m.id,
    anstoss: localTime(m.date_unix),
    status: m.status,
    wettbewerb_id: m.competition_id,
    spieltag: m.game_week,
    heim: m.home_name, heim_id: m.homeID,
    gast: m.away_name, gast_id: m.awayID,
    ergebnis: done ? `${m.homeGoalCount}:${m.awayGoalCount}` : undefined,
    halbzeit: done ? `${m.ht_goals_team_a}:${m.ht_goals_team_b}` : undefined,
    xg_ergebnis: done ? [r2(m.team_a_xg), r2(m.team_b_xg)] : undefined,
    ppg_vorab: { heim_heimspiele: r2(m.pre_match_home_ppg), gast_auswaerts: r2(m.pre_match_away_ppg), heim_gesamt: r2(m.pre_match_teamA_overall_ppg), gast_gesamt: r2(m.pre_match_teamB_overall_ppg) },
    xg_vorab: { heim: r2(m.team_a_xg_prematch), gast: r2(m.team_b_xg_prematch), gesamt: r2(m.total_xg_prematch) },
    potenzial_prozent: {
      ueber05: num(m.o05_potential), ueber15: num(m.o15_potential), ueber25: num(m.o25_potential), ueber35: num(m.o35_potential), ueber45: num(m.o45_potential),
      unter25: num(m.u25_potential), unter35: num(m.u35_potential),
      btts: num(m.btts_potential), btts_hz1: num(m.btts_fhg_potential), btts_hz2: num(m.btts_2hg_potential),
      hz1_ueber05: num(m.o05HT_potential), hz1_ueber15: num(m.o15HT_potential), hz2_ueber05: num(m.o05_2H_potential), hz2_ueber15: num(m.o15_2H_potential),
      ecken_schnitt: num(m.corners_potential), ecken_ueber95: num(m.corners_o95_potential), karten_schnitt: num(m.cards_potential), tore_schnitt: num(m.avg_potential),
    },
    quoten: {
      sieg_heim: odd(m.odds_ft_1), remis: odd(m.odds_ft_x ?? m.odds_ft_X), sieg_gast: odd(m.odds_ft_2),
      ueber15: odd(m.odds_ft_over15), ueber25: odd(m.odds_ft_over25), ueber35: odd(m.odds_ft_over35), unter25: odd(m.odds_ft_under25), unter35: odd(m.odds_ft_under35),
      btts_ja: odd(m.odds_btts_yes), btts_nein: odd(m.odds_btts_no), dnb_heim: odd(m.odds_dnb_1), dnb_gast: odd(m.odds_dnb_2),
      dc_1x: odd(m.odds_doublechance_1x), dc_x2: odd(m.odds_doublechance_x2), hz1_ueber05: odd(m.odds_1st_half_over05), hz1_ueber15: odd(m.odds_1st_half_over15),
    },
    spiele_min: num(m.matches_completed_minimum),
    link: m.match_url ? `https://footystats.org${m.match_url}` : undefined,
  };
}

// Team-Kennzahlen: nur die für Wetten relevanten Felder, je gesamt/heim/auswärts
const TEAM_STAT_RE = /^(seasonMatchesPlayed|seasonPPG|seasonScoredAVG|seasonConcededAVG|seasonAVG|seasonOver(05|15|25|35|45)Percentage|seasonUnder(25|35)Percentage|seasonBTTSPercentage|seasonCSPercentage|seasonFTSPercentage|xg_for_avg|xg_against_avg|scoredAVGHT|concededAVGHT|AVGHT|seasonOver05PercentageHT|seasonOver15PercentageHT|seasonBTTSPercentageHT|cornersTotalAVG|cornersAVG|cards_total_avg|cardsAVG|winPercentage|drawPercentage|losePercentage|formRun|shotsOnTargetAVG|over25_and_btts_percentage)_(overall|home|away)$/;
function teamStats(stats = {}) {
  const res = { gesamt: {}, heim: {}, auswaerts: {} };
  const map = { overall: "gesamt", home: "heim", away: "auswaerts" };
  for (const [k, v] of Object.entries(stats)) {
    const m = k.match(TEAM_STAT_RE);
    if (!m) continue;
    const base = k.slice(0, k.lastIndexOf("_"));
    res[map[m[m.length - 1]]][base] = typeof v === "string" ? v : r2(v);
  }
  return res;
}

// ---------- MCP-Server mit Tools ----------
function buildServer() {
  const server = new McpServer({ name: "footystats-mcp", version: "1.0.0" });
  const ro = { readOnlyHint: true, openWorldHint: true };

  server.registerTool("fs_spiele_tag", {
    title: "FootyStats: Spiele eines Tages",
    description: "Alle Spiele eines Tages aus den im FootyStats-Konto gewählten Ligen, mit Vorab-Werten je Spiel: PPG (Heim/Auswärts und gesamt), vorab-xG, Potenzial-Prozente (Über 0,5–4,5, Unter, BTTS, Halbzeit-Tore, Ecken/Karten-Schnitt) und Quoten (1X2, Über/Unter, BTTS, DNB, DC, HZ-Tore). Anstoß in deutscher Zeit. Mit 'suche' auf Teams eingrenzen, mit 'wettbewerb_ids' auf Ligen. Potenziale sind FootyStats-Kennzahlen aus der Saisonstatistik beider Teams, keine Buchmacherquoten.",
    inputSchema: {
      datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Tag im Format JJJJ-MM-TT (deutsche Zeit). Ohne Angabe: heute."),
      suche: z.string().optional().describe("Teil eines Teamnamens, z. B. 'Bayern'"),
      wettbewerb_ids: z.array(z.number().int()).optional().describe("Nur diese Wettbewerbs-/Saison-IDs (competition_id)"),
      seite: z.number().int().min(1).optional(),
    },
    annotations: ro,
  }, async ({ datum, suche, wettbewerb_ids, seite }) => {
    try {
      const day = datum || new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date());
      const j = await fs("todays-matches", { date: day, timezone: TZ, page: seite });
      let rows = (j.data || []).map(matchCore);
      if (suche) { const s = suche.toLowerCase(); rows = rows.filter((m) => `${m.heim} ${m.gast}`.toLowerCase().includes(s)); }
      if (wettbewerb_ids?.length) rows = rows.filter((m) => wettbewerb_ids.includes(Number(m.wettbewerb_id)));
      return out({ datum: day, anzahl: rows.length, seiten: j.pager ? { seite: j.pager.current_page, max: j.pager.max_page } : undefined, spiele: rows });
    } catch (e) { return fail(e); }
  });

  server.registerTool("fs_spiel", {
    title: "FootyStats: Spieldetails",
    description: "Ein Spiel im Detail (match_id aus fs_spiele_tag): alle Vorab-Werte wie in der Tagesliste plus direkter Vergleich (H2H: Bilanz, Tore, Über/BTTS-Quote der letzten Duelle), FootyStats-Trends je Team (Textsätze), Aufstellungen (sobald bekannt) und Quotenvergleich der Buchmacher (bester Preis je Auswahl für 1X2, Über/Unter, BTTS, DC). Nach dem Spiel auch Endstand, Halbzeit und xG.",
    inputSchema: {
      match_id: z.number().int().describe("FootyStats-Spiel-ID"),
      mit_aufstellung: z.boolean().optional().describe("Aufstellungen mitliefern (Standard: ja)"),
    },
    annotations: ro,
  }, async ({ match_id, mit_aufstellung = true }) => {
    try {
      const j = await fs("match", { match_id });
      const m = j.data || {};
      const h = m.h2h || {};
      const bs = h.betting_stats || {};
      const pr = h.previous_matches_results || {};
      const odds = {};
      for (const markt of ["FT Result", "Over/Under", "Both Teams To Score", "Double Chance", "Over/Under 1st Half"]) {
        const sel = m.odds_comparison?.[markt];
        if (!sel || typeof sel !== "object") continue;
        odds[markt] = {};
        for (const [auswahl, buchmacher] of Object.entries(sel)) {
          const preise = Object.values(buchmacher || {}).map(Number).filter((x) => x > 1);
          if (preise.length) odds[markt][auswahl] = { beste: Math.max(...preise), anbieter: preise.length };
        }
      }
      const lineup = (side) => (Array.isArray(side) ? side.map((p) => p.player_name || p.name || p.player_id).filter(Boolean) : undefined);
      return out({
        ...matchCore(m),
        h2h: {
          spiele: num(pr.totalMatches), siege_heim: num(pr.team_a_wins), remis: num(pr.draw), siege_gast: num(pr.team_b_wins),
          tore_schnitt: r2(bs.avg_goals), ueber15_prozent: num(bs.over15Percentage), ueber25_prozent: num(bs.over25Percentage), ueber35_prozent: num(bs.over35Percentage), btts_prozent: num(bs.bttsPercentage),
        },
        trends: m.trends ? { heim: (m.trends.home || []).map((t) => (Array.isArray(t) ? t[1] : t)).slice(0, 6), gast: (m.trends.away || []).map((t) => (Array.isArray(t) ? t[1] : t)).slice(0, 6) } : undefined,
        aufstellung: mit_aufstellung && m.lineups ? { heim: lineup(m.lineups.team_a), gast: lineup(m.lineups.team_b) } : undefined,
        quotenvergleich: odds,
      });
    } catch (e) { return fail(e); }
  });

  server.registerTool("fs_team_form", {
    title: "FootyStats: Team-Form der letzten 5/6/10 Spiele",
    description: "Kennzahlen eines Teams über die letzten 5, 6 und 10 Spiele (team_id = heim_id/gast_id aus fs_spiele_tag), je gesamt, heim und auswärts: Spiele, PPG, Tore für/gegen, Tore je Spiel, Über 0,5–4,5 %, Unter %, BTTS %, Zu-Null %, ohne Tor %, xG für/gegen, Halbzeit-Tore und HZ-Über-Quoten, Ecken, Karten, Sieg/Remis/Niederlage %, Formreihe. Für L5/L10-Gegenprobe zu den Hub-Werten.",
    inputSchema: {
      team_id: z.number().int().describe("FootyStats-Team-ID"),
      fenster: z.array(z.union([z.literal(5), z.literal(6), z.literal(10)])).optional().describe("Welche Zeiträume: 5, 6 und/oder 10 letzte Spiele (Standard [5, 10])"),
      bereich: z.enum(["alle", "gesamt", "heim", "auswaerts"]).optional().describe("Nur gesamt, heim oder auswärts (Standard: alle drei)"),
    },
    annotations: ro,
  }, async ({ team_id, fenster = [5, 10], bereich = "alle" }) => {
    try {
      const j = await fs("lastx", { team_id });
      const rows = (Array.isArray(j.data) ? j.data : [j.data]).filter(Boolean).filter((t) => fenster.includes(Number(t.last_x_match_num))).map((t) => ({
        letzte: t.last_x_match_num, art: t.last_x_home_away_or_overall, team: t.name, wettbewerb_id: t.competition_id,
        stand: t.last_updated_match_timestamp ? localTime(t.last_updated_match_timestamp) : undefined,
        werte: bereich === "alle" ? teamStats(t.stats) : { [bereich]: teamStats(t.stats)[bereich] },
      }));
      return out({ team_id, form: rows });
    } catch (e) { return fail(e); }
  });

  server.registerTool("fs_liga_schnitt", {
    title: "FootyStats: Liga-Schnitt einer Saison",
    description: "Liga-Kennzahlen einer Saison (season_id = wettbewerb_id): Tore je Spiel, Über 1,5/2,5/3,5 %, BTTS %, Heim-/Remis-/Auswärtsquote, Ecken- und Kartenschnitt, gespielte Spiele. Als Liga-Basis für Vergleiche.",
    inputSchema: { season_id: z.number().int() },
    annotations: ro,
  }, async ({ season_id }) => {
    try {
      const j = await fs("league-season", { season_id });
      const d = j.data || {};
      return out({
        season_id, liga: d.name, land: d.country, saison: d.season, fortschritt_prozent: num(d.progress),
        spiele: num(d.totalMatches), gespielt: num(d.matchesCompleted),
        tore_schnitt: r2(d.seasonAVG_overall), heim_tore: r2(d.seasonAVG_home), gast_tore: r2(d.seasonAVG_away),
        ueber15_prozent: num(d.seasonOver15Percentage_overall), ueber25_prozent: num(d.seasonOver25Percentage_overall), ueber35_prozent: num(d.seasonOver35Percentage_overall),
        btts_prozent: num(d.seasonBTTSPercentage), heimsieg_prozent: num(d.homeWinPercentage), remis_prozent: num(d.drawPercentage), auswaertssieg_prozent: num(d.awayWinPercentage),
        ecken_schnitt: r2(d.cornersAVG_overall), karten_schnitt: r2(d.cardsAVG_overall),
      });
    } catch (e) { return fail(e); }
  });

  server.registerTool("fs_tabelle", {
    title: "FootyStats: Tabelle",
    description: "Aktuelle Tabelle einer Saison (season_id): Platz, Team, Team-ID, Spiele, Punkte, Tore, Tordifferenz, Form.",
    inputSchema: { season_id: z.number().int() },
    annotations: ro,
  }, async ({ season_id }) => {
    try {
      const j = await fs("league-tables", { season_id });
      const t = j.data?.league_table || j.data?.all_matches_table_overall || [];
      return out({
        season_id,
        tabelle: t.map((x) => ({ platz: num(x.position), team: x.name || x.cleanName, id: x.id, spiele: num(x.matchesPlayed), punkte: num(x.points), tore: `${x.seasonGoals ?? ""}:${x.seasonConceded ?? ""}`, diff: num(x.seasonGoalDifference), form: x.wdl_record })),
      });
    } catch (e) { return fail(e); }
  });

  server.registerTool("fs_ligen", {
    title: "FootyStats: gewählte Ligen und Saison-IDs",
    description: "Die im FootyStats-Konto gewählten Ligen mit Land und Saison-IDs (neueste zuerst). Die Saison-ID ist die wettbewerb_id/season_id der anderen Tools.",
    inputSchema: {
      alle: z.boolean().optional().describe("true = alle Ligen von FootyStats, nicht nur die gewählten"),
      suche: z.string().optional().describe("Land oder Liganame, z. B. 'Germany' oder 'Cup' (empfohlen bei alle = true)"),
    },
    annotations: ro,
  }, async ({ alle, suche }) => {
    try {
      let j;
      try { j = await fs("league-list", alle ? {} : { chosen_leagues_only: "true" }); }
      catch (e) { if (alle) throw e; return out({ hinweis: "Im FootyStats-Konto sind noch keine Ligen gewählt (oder die Auswahl ist nicht abrufbar). Ligen im FootyStats-Dashboard wählen; bis dahin fs_ligen mit alle = true und suche nutzen.", fehler: String(e.message || e) }); }
      let liste = j.data || [];
      if (suche) { const s = suche.toLowerCase(); liste = liste.filter((l) => `${l.name || l.league_name} ${l.country}`.toLowerCase().includes(s)); }
      if (alle && !suche && liste.length > 150) return out({ hinweis: `${liste.length} Ligen – bitte mit suche eingrenzen (Land oder Liganame).` });
      const rows = liste.map((l) => ({
        liga: l.name || l.league_name, land: l.country,
        saisons: (l.season || []).slice().sort((a, b) => Number(b.year) - Number(a.year)).slice(0, 2).map((s) => ({ id: s.id, jahr: s.year })),
      }));
      return out({ anzahl: rows.length, ligen: rows });
    } catch (e) { return fail(e); }
  });

  return server;
}

// ---------- HTTP ----------
const app = express();
app.use(express.json({ limit: "1mb" }));
app.get("/health", (_req, res) => res.json({ status: "ok", name: "footystats-mcp", key: KEY === "example" ? "example" : "gesetzt", kontingent: lastMeta || undefined }));
app.post(MCP_PATH, async (req, res) => {
  try {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: String(e.message || e) }, id: null });
  }
});
const notAllowed = (_req, res) => res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
app.get(MCP_PATH, notAllowed);
app.delete(MCP_PATH, notAllowed);
app.listen(PORT, () => console.log(`footystats-mcp läuft auf Port ${PORT}, Pfad ${MCP_PATH === "/mcp" ? "/mcp" : "(geheim)"}`));
