// Lagebild Düsseldorf – Datensammler (© Thomas Hußmann)
// Läuft alle 10 Minuten als GitHub Action und holt Quellen ab, die der Browser
// wegen fehlender CORS-Freigabe nicht direkt abrufen darf. Ergebnis: data/*.json
import fs from "node:fs/promises";
import path from "node:path";

const OUT = process.argv[2] || "data";
const LIVE = "https://thhussmann.github.io/Lagebild-D-sseldorf-/data/";
const UA = { "User-Agent": "Lagebild-Duesseldorf/1.0 (privates Dashboard; github.com/THHUSSMANN)" };

const PLACES = {
  dus: { name: "Düsseldorf", lat: 51.2254, lon: 6.7763, ars: "051110000000", uR: 12,
    feeds: [["Polizei & Feuerwehr Düsseldorf", "https://www.presseportal.de/rss/polizei/r/D%C3%BCsseldorf.rss2"]],
    efa: "Düsseldorf Nikolaus-Knopp-Platz", db: "8000085" },
  datteln: { name: "Datteln", lat: 51.6539, lon: 7.3417, ars: "055620000000", uR: 30,
    feeds: [["Feuerwehr Datteln", "https://www.presseportal.de/rss/dienststelle_130639.rss2"], ["Blaulicht Datteln", "https://www.presseportal.de/rss/polizei/r/Datteln.rss2"]],
    efa: "Datteln Busbahnhof" },
  dortmund: { name: "Dortmund", lat: 51.5136, lon: 7.4653, ars: "059130000000", uR: 15,
    feeds: [["Polizei & Feuerwehr Dortmund", "https://www.presseportal.de/rss/polizei/r/Dortmund.rss2"]],
    efa: "Dortmund Hbf" },
  alpen: { name: "Alpen-Menzelen", lat: 51.6449, lon: 6.5634, ars: "051700000000", uR: 30,
    feeds: [["Alpen", "https://www.presseportal.de/rss/polizei/r/Alpen.rss2"], ["Xanten", "https://www.presseportal.de/rss/polizei/r/Xanten.rss2"], ["Rheinberg", "https://www.presseportal.de/rss/polizei/r/Rheinberg.rss2"]],
    efa: "Alpen Bahnhof" },
  salzhausen: { name: "Salzhausen", lat: 53.2236, lon: 10.1653, ars: "033530000000", uR: 45, /* 14.12.: im 30-km-Umkreis keine Station mit Stundenwerten */
    feeds: [["Blaulicht Salzhausen", "https://www.presseportal.de/rss/polizei/r/Salzhausen.rss2"]] }
};

const results = {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
// 24.12.: „fetch failed“ allein sagt nichts – den eigentlichen Grund (DNS, Zeitüberschreitung, Verbindung abgelehnt …) anhängen
const grund = e => { const c = e && e.cause; const g = c && (c.code || c.message); return g && !String(e.message).includes(g) ? " (" + g + ")" : ""; };
async function get0(url, { type = "json", ms = 25000, headers = {} } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { ...UA, ...headers }, signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    if (type === "raw") return { buf: new Uint8Array(await r.arrayBuffer()), ct: r.headers.get("content-type") || "" };
    return type === "text" ? await r.text() : JSON.parse(await r.text());
  } catch (e) { if (e && e.name === "AbortError") throw new Error("Zeitüberschreitung nach " + Math.round(ms / 1000) + " s"); if (e && e.message) e.message += grund(e); throw e; }
  finally { clearTimeout(t); }
}
// 18.12.: Sperrt der VRR die GitHub-Rechner (HTTP 403/429/5xx), über den eigenen Vermittler (Cloudflare) weiterfragen
const VRR_PROXY = (process.env.VRR_PROXY || "https://vrr-proxy.thomas-hussmann.workers.dev").replace(/\/+$/, "");
const VRR_VIA = ["/standard/XML_DM_REQUEST", "/standard/XML_STOPFINDER_REQUEST", "/standard/XML_TRIP_REQUEST2"];
let VRR_BLOCKED = false; const VRR_STATS = { direkt: 0, vermittler: 0 };
// 24.12.: Hochwasserportal NRW und Kreis RE sind von den GitHub-Rechnern aus nicht erreichbar → ebenfalls über den Vermittler
const VIA_FEST = {
  "https://hochwasserportal.nrw.de/lanuv/data/internet/layers/10/index.json": "/pegel/index.json",
  "https://www.kreis-re.de/inhalte/buergerservice/leben_und_wohnen/feuerwehr-_und_rettungsleitstelle/_einsaetze_der_feuerwehren/index.asp": "/kreis-re/einsaetze"
};
const VIA_GESPERRT = new Set(); const VIA_STATS = {};
async function get(url, opt = {}) {
  const u = /^https:\/\/efa\.vrr\.de(\/standard\/[A-Z_0-9]+)(\?.*)?$/.exec(url);
  const fest = VRR_PROXY && VIA_FEST[url];
  const via = fest ? VRR_PROXY + fest : u && VRR_PROXY && VRR_VIA.includes(u[1]) ? VRR_PROXY + u[1] + (u[2] || "") : null;
  const blockiert = () => u ? VRR_BLOCKED : VIA_GESPERRT.has(url);
  const ueberVermittler = async e0 => {
    if (u) { VRR_BLOCKED = true; VRR_STATS.vermittler++; } else { VIA_GESPERRT.add(url); VIA_STATS[fest] = "Vermittler"; }
    try { return await get0(via, opt); }
    catch (e) { if (e0) e.message = "direkt: " + e0.message + " · Vermittler: " + e.message; throw e; }
  };
  if (via && blockiert()) return ueberVermittler(null);
  try { const r = await get0(url, opt); if (u) VRR_STATS.direkt++; else if (fest) VIA_STATS[fest] = "direkt"; return r; }
  catch (e) {
    if (!via || !/HTTP (403|429|5\d\d)|abort|Zeitüberschreitung|fetch failed/i.test(String(e && (e.message || e)))) throw e;
    return ueberVermittler(e);
  }
}
// 24.12.: Hochwasserportal und Kreis RE sperren alle Rechenzentren (GitHub, Cloudflare). Das iPhone holt die Seiten
// im Kurzbefehl „Kalender Dashboard“ ab und legt sie als Datei in einen eigenen ntfy-Kanal (Name = geheimer Kalender-Kanal + „-quellen“).
const RELAY = process.env.CAL_TOPIC ? process.env.CAL_TOPIC + "-quellen" : null;
let RELAY_MSGS = null;
async function vomIphone(datei) {
  if (!RELAY) return null;
  if (RELAY_MSGS === null) {
    RELAY_MSGS = [];
    try { const t = await get0("https://ntfy.sh/" + encodeURIComponent(RELAY) + "/json?poll=1&since=3h", { type: "text", ms: 20000 });
      for (const l of t.split("\n")) { try { const m = JSON.parse(l); if (m.event === "message" && m.attachment && m.attachment.url) RELAY_MSGS.push(m); } catch {} } } catch {}
  }
  const ms = RELAY_MSGS.filter(m => String(m.attachment.name || "").toLowerCase() === datei).sort((a, b) => b.time - a.time);
  for (const m of ms) { try { const r = await get0(m.attachment.url, { type: "raw", ms: 30000 }); if (r.buf.length > 200) return { ...r, time: m.time * 1000 }; } catch {} }
  return null;
}
const uhr = t => new Date(t).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
const QUELLE_HINWEIS = {};
// Erst frische iPhone-Sendung (≤ 75 min), sonst direkt/über Vermittler, zuletzt ältere iPhone-Sendung (≤ 3 h)
async function quelle(url, datei, opt) {
  const ip = await vomIphone(datei);
  if (ip && Date.now() - ip.time < 75 * 6e4) { QUELLE_HINWEIS[datei] = "vom iPhone, " + uhr(ip.time); return ip; }
  try { return await get(url, { ...opt, type: "raw" }); }
  catch (e) {
    if (ip) { QUELLE_HINWEIS[datei] = "vom iPhone, " + uhr(ip.time) + " – älter"; return ip; }
    if (RELAY) e.message += " · iPhone: keine Sendung in den letzten 3 h";
    throw e;
  }
}
async function write(name, data) {
  const extra = name === "status.json" ? { since: await statusSince(data) } : {};
  await fs.writeFile(path.join(OUT, name), JSON.stringify({ generated: new Date().toISOString(), data, ...extra }));
}
// 18.12.: seit wann ist ein Sammler gestört? (damit die Ampel kurze Aussetzer ignoriert)
let PREV_SINCE = null;
async function statusSince(data) {
  if (PREV_SINCE === null) { PREV_SINCE = {}; try { PREV_SINCE = (await get0(LIVE + "status.json?x=" + Date.now(), { ms: 15000 })).since || {}; } catch {} }
  const now = new Date().toISOString(), s = {};
  for (const [k, v] of Object.entries(data || {})) if (!/^ok/i.test(String(v))) s[k] = PREV_SINCE[k] || now;
  return s;
}
// Bei Fehlern den zuletzt veröffentlichten Stand behalten
async function job(name, fn) {
  try { const d = await fn(); await write(name, d); const q = { "einsaetze-kreis-re.json": "kreisre.html", "landespegel.json": "pegel.json" }[name]; results[name] = q && QUELLE_HINWEIS[q] ? "ok (" + QUELLE_HINWEIS[q] + ")" : "ok"; }
  catch (e) {
    results[name] = "Fehler: " + (e.message || e) + (e && e.message && !/\(/.test(e.message) ? grund(e) : "");
    try { const prev = await get(LIVE + name, { ms: 15000 }); prev.stale = true; await fs.writeFile(path.join(OUT, name), JSON.stringify(prev)); }
    catch { /* nichts vorhanden */ }
  }
}
const distKm = (a, b, c, d) => { const R = 6371, r = Math.PI / 180, x = (c - a) * r, y = (d - b) * r;
  const h = Math.sin(x / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(y / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const decode = s => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&shy;/g, "").replace(/&nbsp;/g, " ").replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&amp;/g, "&");
const strip = s => decode(s).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const round = g => JSON.parse(JSON.stringify(g, (k, v) => typeof v === "number" ? Math.round(v * 1000) / 1000 : v));

// ---------- Presseportal (Polizei & Feuerwehr) ----------
function parseRss(xml, label) {
  return [...xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/g)].map(m => {
    const it = m[1]; const tag = n => (it.match(new RegExp("<" + n + "[^>]*>([\\s\\S]*?)</" + n + ">")) || [])[1] || "";
    const enc = tag("content:encoded"); const src = (decode(enc).match(/<b>([^<]+)<\/b>/) || [])[1] || label;
    return { title: strip(tag("title")), text: strip(tag("description")).slice(0, 400), link: strip(tag("link")), date: (d => isNaN(d) ? new Date().toISOString() : d.toISOString())(new Date(strip(tag("pubDate")) || strip(tag("dc:date")))), source: src };
  });
}
async function blaulicht(key, p) {
  const all = [];
  for (const [label, url] of p.feeds) { try { all.push(...parseRss(await get(url, { type: "text" }), label).map(x => ({ ...x, ort: label }))); } catch (e) { if (p.feeds.length === 1) throw e; } await sleep(300); }
  const seen = new Set();
  return all.filter(x => !seen.has(x.link) && seen.add(x.link)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, p.feeds.length > 2 ? 45 : 25);
}

// ---------- NINA ----------
async function ninaDetail(id) {
  try { const d = await get("https://warnung.bund.de/api31/warnings/" + encodeURIComponent(id) + ".json", { ms: 15000 });
    const info = (d.info || []).find(i => /^de/i.test(i.language || "")) || (d.info || [])[0] || {};
    return { headline: info.headline, text: strip(info.description || "").slice(0, 1200), instr: strip(info.instruction || "").slice(0, 800), event: info.event, area: (info.area || []).map(a => a.areaDesc).join(", ").slice(0, 300) };
  } catch { return {}; }
}
const NINA_DWD = {}; // 14.12.: DWD-Warnungen aus NINA je Warngebiet (Ersatz für Bright Sky in den Push-Meldungen)
async function ninaDashboard(p) {
  const list = await get("https://warnung.bund.de/api31/dashboard/" + p.ars + ".json");
  const out = [], dwd = NINA_DWD[p.ars] = [];
  for (const a of list || []) {
    const d = a.payload && a.payload.data || {};
    if (String(d.provider).toUpperCase() === "DWD") { dwd.push({ id: a.id, title: (a.i18nTitle && a.i18nTitle.de) || d.headline, severity: d.severity, sent: a.sent }); continue; } // DWD kommt im Browser direkt (Bright Sky); hier nur als Ersatz
    out.push({ id: a.id, provider: d.provider, severity: d.severity, type: d.msgType, sent: a.sent, title: (a.i18nTitle && a.i18nTitle.de) || d.headline, ...(await ninaDetail(a.id)) });
  }
  return out;
}
async function ninaAll() {
  const provs = ["mowas", "katwarn", "biwapp", "lhp", "police"]; const out = [];
  for (const p of provs) {
    let list = []; try { list = await get("https://warnung.bund.de/api31/" + p + "/mapData.json"); } catch { continue; }
    for (const w of (list || []).slice(0, 40)) {
      let geo = null; try { geo = round(await get("https://warnung.bund.de/api31/warnings/" + encodeURIComponent(w.id) + ".geojson", { ms: 15000 })); } catch {}
      out.push({ id: w.id, provider: p.toUpperCase(), severity: w.severity, sent: w.startDate, title: w.i18nTitle && w.i18nTitle.de, geo });
    }
  }
  return out;
}

// ---------- Umweltbundesamt ----------
let UBA_ST = null;
async function ubaStations() {
  // nur EINE Abfrage für alle Orte (früher parallel je Ort → gelegentlich HTTP 410), mit Wiederholung und v4 als Ersatz
  if (UBA_ST) return UBA_ST;
  UBA_ST = (async () => {
    let d, err;
    /* 14.12.: v3 wird am 01.02.2027 abgeschaltet (schon jetzt ~20 % „410 Gone“) → v4 zuerst */
    for (const u of ["https://luftdaten.umweltbundesamt.de/api/air-data/v4/stations/json?lang=de", "https://luftdaten.umweltbundesamt.de/api/air-data/v4/stations/json?lang=de", "https://luftdaten.umweltbundesamt.de/api/air-data/v3/stations/json?lang=de"]) {
      try { d = await get(u, { ms: 40000 }); if (d && d.data) break; } catch (e) { err = e; await sleep(3000); } }
    if (!d || !d.data) throw err || new Error("Stationsliste leer");
    const ix = d.indices || []; const I = n => ix.indexOf(n);
    const iId = Math.max(0, I("station id")), iCode = I("station code"), iName = I("station name"), iTo = I("station active to"), iLat = I("station latitude"), iLon = I("station longitude");
    return Object.values(d.data || {}).filter(a => Array.isArray(a) && (iTo < 0 || !a[iTo]))
      .map(a => ({ id: a[iId], code: a[iCode], name: a[iName], lat: parseFloat(a[iLat]), lon: parseFloat(a[iLon]) })).filter(s => isFinite(s.lat) && isFinite(s.lon));
  })();
  UBA_ST.catch(() => { UBA_ST = null; });
  return UBA_ST;
}
async function uba(p) {
  const st = (await ubaStations()).map(s => ({ ...s, km: distKm(p.lat, p.lon, s.lat, s.lon) })).filter(s => s.km <= p.uR).sort((a, b) => a.km - b.km).slice(0, 12); // weiter suchen: manche Stationen (z. B. Passivsammler in Dortmund) liefern keine Stundenwerte
  const day = d => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
  const rows = [];
  for (const s of st) {
    if (rows.length >= 4) break;
    try {
      // v4 erwartet den Stationscode (z. B. DENW082); v3 nur noch als Rückfall bis zur Abschaltung
      const q = "?date_from=" + day(new Date(Date.now() - 864e5)) + "&time_from=1&date_to=" + day(new Date()) + "&time_to=24&lang=de&station=";
      let d = null; try { d = await get("https://luftdaten.umweltbundesamt.de/api/air-data/v4/airquality/json" + q + encodeURIComponent(s.code || s.id)); } catch {}
      if (!d || !d.data || !Object.keys(d.data).length) { try { d = await get("https://luftdaten.umweltbundesamt.de/api/air-data/v3/airquality/json" + q + s.id); } catch {} }
      const per = d && d.data && (d.data[s.code] || d.data[s.id] || Object.values(d.data)[0]); if (!per || !Object.keys(per).length) continue;
      const k = Object.keys(per).sort().pop(); const v = per[k]; const comps = {};
      v.slice(3).forEach(c => { if (Array.isArray(c)) comps[c[0]] = { val: c[1], idx: c[2] }; });
      rows.push({ name: s.name, code: s.code, km: Math.round(s.km * 10) / 10, time: k, idx: v[1], comps });
    } catch {}
  }
  if (!rows.length) throw new Error("keine Messwerte");
  return rows;
}

// ---------- ÖPNV ----------
async function efa(stop) {
  // Erst die Haltestelle eindeutig bestimmen, dann die Abfahrten zur Haltestellen-ID abrufen
  const sf = await get("https://efa.vrr.de/standard/XML_STOPFINDER_REQUEST?outputFormat=rapidJSON&language=de&type_sf=any&name_sf=" + encodeURIComponent(stop));
  const best = (sf.locations || []).filter(l => l.type === "stop").sort((a, b) => (b.isBest ? 1 : 0) - (a.isBest ? 1 : 0))[0];
  if (!best) throw new Error("Haltestelle nicht gefunden: " + stop);
  const d = await get("https://efa.vrr.de/standard/XML_DM_REQUEST?outputFormat=rapidJSON&language=de&type_dm=stop&name_dm=" + encodeURIComponent(best.id) + "&mode=direct&useRealtime=1&limit=160&itdDateTimeDepArr=dep&useAllStops=1");
  d.locations = d.locations && d.locations.length ? d.locations : [best];
  const loc = d.locations && d.locations[0] && (d.locations[0].disassembledName || d.locations[0].name) || stop;
  return { stop: loc, id: best.id, rows: (d.stopEvents || []).map(e => { const t = e.transportation || {};
    return { planned: e.departureTimePlanned, est: e.departureTimeEstimated, line: t.disassembledName || t.number || t.name || "", dir: t.destination && t.destination.name || "",
      plat: e.location && e.location.properties && (e.location.properties.platform || e.location.properties.platformName) || "", cancelled: (e.realtimeStatus || []).includes("TRIP_CANCELLED") }; }) };
}
async function dbDeps(p) {
  let id = p.db, name = "Düsseldorf Hbf", dist = null;
  if (!id) {
    const near = await get("https://v6.db.transport.rest/locations/nearby?latitude=" + p.lat + "&longitude=" + p.lon + "&results=6&distance=3000&stops=true&poi=false&language=de");
    const s = (near || []).find(x => x.type === "stop" || x.type === "station"); if (!s) throw new Error("keine Haltestelle");
    id = s.id; name = s.name; dist = s.distance;
  }
  const d = await get("https://v6.db.transport.rest/stops/" + encodeURIComponent(id) + "/departures?duration=120&results=30&language=de" + (p.db ? "&bus=false&tram=false&subway=false" : ""));
  return { stop: name, dist, rows: (d.departures || d || []).map(x => ({ planned: x.plannedWhen || x.when, delay: x.delay != null ? Math.round(x.delay / 60) : null, line: x.line && x.line.name, dir: x.direction, plat: x.platform || x.plannedPlatform, cancelled: !!x.cancelled })) };
}

// ---------- Open Data Düsseldorf (Standorte) ----------
// Standortlisten liegen als
// statische Dateien in static/ (opendata.duesseldorf.de ist von GitHub aus nicht erreichbar)
const ODD = {}; // 30.11.: Parken entfernt – Behindertenparkplätze werden nicht mehr abgerufen
function places(j) {
  const arr = Array.isArray(j) ? j : (j.features || []);
  return arr.map(f => {
    const p = f.properties || f; let lon, lat;
    const g = f.geometry; if (g && g.type === "Point") [lon, lat] = g.coordinates; else if (g && g.coordinates) { const c = JSON.stringify(g.coordinates).match(/-?\d+\.\d+,-?\d+\.\d+/); if (c) [lon, lat] = c[0].split(",").map(Number); }
    if (lat > 90) return null; // keine WGS84-Koordinaten
    if (lat && lon && lon > lat) [lat, lon] = [lon, lat];
    const pick = re => { const k = Object.keys(p).find(k => re.test(k)); return k ? p[k] : ""; };
    const name = pick(/^(name|bezeichnung|titel|standort|einrichtung|ort_name)$/i) || pick(/name|bezeich|standort/i);
    const addr = [pick(/stra(ss|ß)e|adresse|anschrift|zufahrt/i), pick(/hausn/i)].filter(Boolean).join(" ");
    const info = [pick(/zeit|oeffn|öffn|verf(ü|ue)gbar/i), pick(/anzahl|pl(ae|ä)tze|stellpl/i) ? pick(/anzahl|pl(ae|ä)tze|stellpl/i) + " Plätze" : ""].filter(Boolean).join(" · ");
    return lat && lon ? { name: String(name || ""), addr: String(addr || "").trim(), info: String(info || ""), lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 } : null;
  }).filter(Boolean);
}

// ---------- Feuerwehreinsätze Kreis Recklinghausen ----------
async function kreisRe() {
  // 24.12.: mit Zeitlimit und Ausweichweg über den Vermittler (vorher wartete der Abruf ohne Limit)
  const { buf, ct } = await quelle("https://www.kreis-re.de/inhalte/buergerservice/leben_und_wohnen/feuerwehr-_und_rettungsleitstelle/_einsaetze_der_feuerwehren/index.asp", "kreisre.html", { ms: 30000 });
  let html = new TextDecoder("utf-8").decode(buf);
  if (/charset=(iso-8859-1|windows-1252)/i.test(ct) || /<meta[^>]+charset=["']?(iso-8859-1|windows-1252)/i.test(html) || html.includes("\uFFFD")) html = new TextDecoder("windows-1252").decode(buf);
  const cell = c => strip(c).replace(/\s+/g, " ").trim();
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(c => cell(c[1]))).filter(c => c.length >= 4 && /\d{2}:\d{2}:\d{2}/.test(c[0]))
    .map(c => { const [t, d] = c[0].split(/\s+/); return { time: t, date: d || "", ort: c[1], strasse: c[2], stichwort: c[3], laufend: /^ja/i.test(c[4] || "") }; });
  if (!rows.length) throw new Error("keine Einsätze in der Tabelle gefunden");
  const updated = (strip(html).match(/Letzte Aktualisierung:?\s*([\d.: ]{10,20})/i) || [])[1] || "";
  return { updated: updated.trim(), rows };
}

// ---------- Verbindungen (VRR-Fahrplanauskunft, inkl. DB-Fernverkehr) ----------
const TRIPS = [
  ["dus-re", "Düsseldorf Hbf", "Recklinghausen Hbf"],
  ["re-dus", "Recklinghausen Hbf", "Düsseldorf Hbf"],
  ["dus-do", "Düsseldorf Hbf", "Dortmund Hbf"],
  ["do-dus", "Dortmund Hbf", "Düsseldorf Hbf"],
  ["re-do", "Recklinghausen Hbf", "Dortmund Hbf"],
  ["do-re", "Dortmund Hbf", "Recklinghausen Hbf"],
  // ÖPNV mit Bus & Bahn (alle Verkehrsmittel, auch mit Umstieg)
  ["o-do-dat", "Dortmund Stadion", "Datteln Busbahnhof", true],
  ["o-dat-do", "Datteln Busbahnhof", "Dortmund Hbf", true],
  // Alpen-Menzelen und Salzhausen (Winsen/Luhe) – alle 30 Minuten neu, sonst letzter Stand
  ...[["al", "Alpen Bahnhof"], ["wl", "Winsen(Luhe)"]].flatMap(([c, n]) => [["dus", "Düsseldorf Hbf"], ["re", "Recklinghausen Hbf"], ["do", "Dortmund Hbf"]]
    .flatMap(([c2, n2]) => [[c + "-" + c2, n, n2, false, true], [c2 + "-" + c, n2, n, false, true]])),
  ["al-wl", "Alpen Bahnhof", "Winsen(Luhe)", false, true],
  ["wl-al", "Winsen(Luhe)", "Alpen Bahnhof", false, true]
];
// Haltestellenname ohne Gleis; „Recklinghausen, Recklinghausen Hbf“ → „Recklinghausen Hbf“
function stopName(x) {
  if (!x) return "";
  let p = x; while (p && p.type && p.type !== "stop" && p.parent) p = p.parent;
  const n = (p && p.name) || x.name || "";
  const parts = n.split(", ");
  return parts.length === 2 && parts[1].startsWith(parts[0]) ? parts[1] : n;
}
async function stopId(name) {
  const sf = await get("https://efa.vrr.de/standard/XML_STOPFINDER_REQUEST?outputFormat=rapidJSON&language=de&type_sf=any&name_sf=" + encodeURIComponent(name));
  const l = (sf.locations || []).filter(x => x.type === "stop").sort((a, b) => (b.isBest ? 1 : 0) - (a.isBest ? 1 : 0))[0] || (sf.locations || [])[0];
  if (!l) throw new Error("nicht gefunden: " + name);
  return { id: l.id, name: stopName(l) };
}
async function trips() {
  const out = [];
  let prev = null; try { prev = await get(LIVE + "trips.json", { ms: 15000 }); } catch {}
  // 4 Verbindungen gleichzeitig abfragen (nacheinander dauerte das ~11 Minuten); Reihenfolge bleibt erhalten
  const queue = TRIPS.map((t, i) => [i, ...t]);
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const [idx, key, from, to, allModes, slow] = queue.shift(); await oneTrip(idx, key, from, to, allModes, slow); } }));
  return out.filter(Boolean);
  async function oneTrip(idx, key, from, to, allModes, slow) {
    // Alpen/Winsen: 30 Minuten den letzten Stand nutzen (auch wenn er leer war)
    if (slow && prev) { const p = (prev.data || []).find(x => x.key === key); if (p && p.at && !p.error && Date.now() - p.at < 30 * 60e3) { out[idx] = p; return; } }
    try {
      const a = await stopId(from), b = await stopId(to);
      // Nur Züge (Fern-, Regionalverkehr, S-Bahn): Busse, U-/Straßenbahn usw. ausgeschlossen.
      // Vier Abfragen (jetzt bis in 3 Stunden), damit alle Züge der nächsten Stunden enthalten sind.
      const excl = allModes ? "" : "&excludedMeans=checkbox" + [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 19].map(n => "&exclMOT_" + n + "=1").join("");
      const at = d => { const p = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).reduce((o, x) => (o[x.type] = x.value, o), {});
        return "&itdDate=" + p.year + p.month + p.day + "&itdTime=" + p.hour + p.minute; };
      const base = "https://efa.vrr.de/standard/XML_TRIP_REQUEST2?outputFormat=rapidJSON&language=de&type_origin=any&name_origin=" + encodeURIComponent(a.id) + "&type_destination=any&name_destination=" + encodeURIComponent(b.id) + "&itdTripDateTimeDepArr=dep&calcNumberOfTrips=10&useRealtime=1&lineRestriction=400&routeType=LEASTTIME" + excl;
      const raw = [];
      for (const t of [0, 1, 2, 3].map(h => new Date(Date.now() + h * 3600e3))) { try { const d = await get(base + at(t), { ms: 30000 }); raw.push(...(d.journeys || [])); } catch (e) { if (!raw.length) throw e; } }
      const seen = new Set();
      const journeys = raw.map(j => {
        const legs = (j.legs || []).map(l => { const t = l.transportation || {}, pc = t.product && t.product.class;
          return { line: t.disassembledName || t.number || t.name || "", name: t.name || "", walk: pc === 99 || pc === 100 || /fu(ß|ss)weg/i.test(t.name || ""), dir: t.destination && t.destination.name || "",
            from: stopName(l.origin), to: stopName(l.destination),
            dep: l.origin && l.origin.departureTimePlanned, depEst: l.origin && l.origin.departureTimeEstimated, arr: l.destination && l.destination.arrivalTimePlanned, arrEst: l.destination && l.destination.arrivalTimeEstimated,
            plat: l.origin && l.origin.properties && (l.origin.properties.platformName || l.origin.properties.platform) || "", arrPlat: l.destination && l.destination.properties && (l.destination.properties.platformName || l.destination.properties.platform) || "", dir: t.destination && t.destination.name || "", cancelled: (l.realtimeStatus || []).includes("TRIP_CANCELLED") }; });
        const ride = legs.filter(x => !x.walk);
        const rideLegs = ride;
        return { trainsOnly: rideLegs.every(l => /^(ICE|IC|EC|ECE|RE|RB|S|RRX|NX|FLX|NJ|TGV|THA)\s?\d*/i.test(l.line) || /zug|bahn/i.test(l.name)), dep: (ride[0] || legs[0] || {}).dep, depEst: (ride[0] || legs[0] || {}).depEst, arr: (ride[ride.length - 1] || legs[legs.length - 1] || {}).arr, arrEst: (ride[ride.length - 1] || legs[legs.length - 1] || {}).arrEst, changes: Math.max(0, ride.length - 1), legs };
      });
      let fern = [];
      if (!allModes) try { fern = await irisFern(from, to); } catch (e) { console.log("::warning::IRIS " + key + ": " + (e.message || e)); }
      if (!allModes) try { const fc = await fernCombos(from, to); fern.push(...fc); } catch (e) { console.log("::warning::Fern+Umstieg " + key + ": " + (e.message || e)); }
      const dur = j => (new Date(j.arrEst || j.arr) - new Date(j.depEst || j.dep)) / 6e4;
      const best = Math.min(...journeys.filter(j => j.arr && j.dep).map(dur), 999);
      journeys.push(...fern.filter(j => j.arr && j.dep && dur(j) > 0 && dur(j) <= Math.max(best + 30, 120)));
      const list = journeys.filter(j => j.dep && !seen.has(j.dep + "|" + j.legs.map(l => l.line).join(">")) && seen.add(j.dep + "|" + j.legs.map(l => l.line).join(">")))
        .filter(j => allModes || j.trainsOnly).sort((x, y) => new Date(x.dep) - new Date(y.dep));
      out[idx] = { key, from, to, journeys: list, at: Date.now() };
      console.log("::notice::Verbindung " + key + " (" + a.name + " → " + b.name + "): " + list.length + " Zugverbindungen (" + list.filter(j => j.legs.some(l => /^(ICE|IC|EC|ECE)/i.test(l.line))).length + " mit Fernverkehr) – " + list.map(j => j.dep.slice(11, 16) + " " + j.legs.filter(l => !l.walk).map(l => l.line).join(">")).join(" | "));
    } catch (e) { out[idx] = { key, from, to, error: String(e.message || e), journeys: [] }; console.log("::warning::Verbindung " + key + ": " + (e.message || e)); }
  }
}

// ---------- DB-Fernverkehr direkt aus dem Bahn-Fahrplansystem (IRIS) ----------
// Die VRR-Auskunft plant keine ICE/IC/EC. IRIS liefert alle Züge eines Bahnhofs mit Laufweg;
// daraus nehmen wir die Fernzüge, die ohne Umstieg zum Ziel fahren.
const IRIS = "https://iris.noncd.db.de/iris-tts/timetable/";
async function irisEva(name) {
  let x = await get(IRIS + "station/" + encodeURIComponent(name), { type: "text" });
  /* „Alpen Bahnhof“ heißt bei der DB nur „Alpen“: Zusatz „Bahnhof/Bf“ notfalls weglassen */
  if (!/<station /.test(x) && /\s+(Bahnhof|Bf\.?)$/i.test(name)) x = await get(IRIS + "station/" + encodeURIComponent(name.replace(/\s+(Bahnhof|Bf\.?)$/i, "")), { type: "text" });
  const m = x.match(/<station[^>]*name="([^"]+)"[^>]*eva="(\d+)"/) || x.match(/<station[^>]*eva="(\d+)"[^>]*name="([^"]+)"/);
  if (!m) throw new Error("IRIS: Bahnhof nicht gefunden: " + name);
  return /^\d+$/.test(m[2]) ? m[2] : m[1];
}
const irisTime = t => t ? new Date(Date.UTC(2000 + +t.slice(0, 2), +t.slice(2, 4) - 1, +t.slice(4, 6), +t.slice(6, 8), +t.slice(8, 10)) - berlinOffset(t) * 6e4).toISOString() : null;
function berlinOffset(t) { // Minuten Abstand Berlin–UTC zum Zeitpunkt t (yyMMddHHmm)
  const d = new Date(Date.UTC(2000 + +t.slice(0, 2), +t.slice(2, 4) - 1, +t.slice(4, 6), 12));
  const s = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", timeZoneName: "shortOffset" }).formatToParts(d).find(x => x.type === "timeZoneName").value;
  const m = s.match(/GMT([+-]\d+)/); return m ? +m[1] * 60 : 60;
}
function irisStops(xml) {
  const out = {};
  for (const m of xml.matchAll(/<s id="([^"]+)"[^>]*>([\s\S]*?)<\/s>/g)) {
    const id = m[1], body = m[2], trip = id.replace(/-\d+$/, "").replace(/-\d{10}$/, "");
    const tl = (body.match(/<tl ([^>]*)\/?>/) || [])[1] || "";
    const at = (str, k) => (str.match(new RegExp(k + '="([^"]*)"')) || [])[1];
    const dp = (body.match(/<dp ([^>]*)\/?>/) || [])[1] || "", ar = (body.match(/<ar ([^>]*)\/?>/) || [])[1] || "";
    out[id] = { id, trip, cat: at(tl, "c"), num: at(tl, "n"), dpT: at(dp, "pt"), dpCt: at(dp, "ct"), dpPp: at(dp, "pp"), dpPath: at(dp, "ppth"), dpCs: at(dp, "cs"), arT: at(ar, "pt"), arCt: at(ar, "ct"), arCs: at(ar, "cs"), arPp: at(ar, "pp") };
  }
  return out;
}
async function irisHours(eva, hours) {
  const all = {};
  for (const h of hours) {
    const p = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", year: "2-digit", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }).formatToParts(new Date(Date.now() + h * 3600e3)).reduce((o, x) => (o[x.type] = x.value, o), {});
    try { Object.assign(all, irisStops(await get(IRIS + "plan/" + eva + "/" + p.year + p.month + p.day + "/" + p.hour, { type: "text" }))); } catch {}
  }
  try { // Echtzeit-Änderungen
    const ch = irisStops(await get(IRIS + "fchg/" + eva, { type: "text" }));
    for (const [id, c] of Object.entries(ch)) if (all[id]) { const a = all[id]; a.dpCt = c.dpCt || a.dpCt; a.arCt = c.arCt || a.arCt; a.dpCs = c.dpCs || a.dpCs; a.arCs = c.arCs || a.arCs; a.dpPp = c.dpPp || a.dpPp; a.arPp = c.arPp || a.arPp; }
  } catch {}
  return all;
}
async function irisFern(from, to) {
  const [ea, eb] = [await irisEva(from), await irisEva(to)];
  const A = await irisHours(ea, [0, 1, 2, 3]), B = await irisHours(eb, [0, 1, 2, 3, 4, 5]);
  const byTrip = {}; for (const x of Object.values(B)) byTrip[x.trip] = x;
  const toName = to.replace(/ Hbf$/, "");
  return Object.values(A).filter(x => /^(ICE|IC|EC|ECE|NJ|FLX)$/.test(x.cat || "") && x.dpT && (x.dpPath || "").split("|").some(s => s.startsWith(toName)))
    .map(x => { const y = byTrip[x.trip] || {}; const line = x.cat + " " + x.num;
      return { fern: true, trainsOnly: true, dep: irisTime(x.dpT), depEst: irisTime(x.dpCt || x.dpT), arr: irisTime(y.arT), arrEst: irisTime(y.arCt || y.arT), changes: 0,
        legs: [{ line, name: line, walk: false, from, to, dep: irisTime(x.dpT), depEst: irisTime(x.dpCt || x.dpT), arr: irisTime(y.arT), arrEst: irisTime(y.arCt || y.arT), plat: x.dpPp || "", arrPlat: y.arPp || "", dir: (x.dpPath || "").split("|").pop() || "", cancelled: x.dpCs === "c" }] }; });
}

// ---------- Fernzug + Umstieg (z. B. ICE bis Gelsenkirchen, weiter mit RE) ----------
const HUBS = ["Gelsenkirchen Hbf", "Essen Hbf", "Oberhausen Hbf", "Duisburg Hbf", "Dortmund Hbf"];
const isTrain = l => /^(ICE|IC|EC|ECE|RE|RB|S|RRX|NX|FLX|NJ|SEV)\s?\d*/i.test(l.line) || /zug|bahn/i.test(l.name);
const evaCache = {}, planCache = {};
async function evaOf(n) { return evaCache[n] || (evaCache[n] = await irisEva(n)); }
async function planOf(n, hours) { const k = n + hours.join(","); return planCache[k] || (planCache[k] = await irisHours(await evaOf(n), hours)); }
const berlinParam = (d, mode) => { const p = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).reduce((o, x) => (o[x.type] = x.value, o), {});
  return "&itdDate=" + p.year + p.month + p.day + "&itdTime=" + p.hour + p.minute + "&itdTripDateTimeDepArr=" + mode; };
async function efaLegs(from, to, when, mode) {
  const a = await stopId(from), b = await stopId(to);
  const excl = "&excludedMeans=checkbox" + [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 19].map(n => "&exclMOT_" + n + "=1").join("");
  const d = await get("https://efa.vrr.de/standard/XML_TRIP_REQUEST2?outputFormat=rapidJSON&language=de&type_origin=any&name_origin=" + encodeURIComponent(a.id) + "&type_destination=any&name_destination=" + encodeURIComponent(b.id) + "&calcNumberOfTrips=3&useRealtime=1" + excl + berlinParam(when, mode), { ms: 30000 });
  const js = (d.journeys || []).map(j => (j.legs || []).map(l => { const t = l.transportation || {}, pc = t.product && t.product.class;
    return { line: t.disassembledName || t.number || t.name || "", name: t.name || "", walk: pc === 99 || pc === 100 || /fu(ß|ss)weg/i.test(t.name || ""), from: stopName(l.origin), to: stopName(l.destination),
      dep: l.origin && l.origin.departureTimePlanned, depEst: l.origin && l.origin.departureTimeEstimated, arr: l.destination && l.destination.arrivalTimePlanned, arrEst: l.destination && l.destination.arrivalTimeEstimated,
      plat: l.origin && l.origin.properties && (l.origin.properties.platformName || l.origin.properties.platform) || "", arrPlat: l.destination && l.destination.properties && (l.destination.properties.platformName || l.destination.properties.platform) || "", dir: t.destination && t.destination.name || "", cancelled: (l.realtimeStatus || []).includes("TRIP_CANCELLED") }; }).filter(l => !l.walk));
  return js.filter(x => x.length);
}
async function fernCombos(from, to) {
  const out = [], toBase = to.replace(/ Hbf$/, ""), fromBase = from.replace(/ Hbf$/, "");
  const isFern = x => /^(ICE|IC|EC|ECE)$/.test(x.cat || "");
  const fernLeg = (x, y, a, b) => ({ line: x.cat + " " + x.num, name: x.cat, walk: false, from: a, to: b, dep: irisTime(x.dpT), depEst: irisTime(x.dpCt || x.dpT), arr: irisTime(y.arT), arrEst: irisTime(y.arCt || y.arT), plat: x.dpPp || "", arrPlat: y.arPp || "", dir: (x.dpPath || "").split("|").pop() || "", cancelled: x.dpCs === "c" || y.arCs === "c" });
  // Richtung 1: Fernzug ab Start bis Umstiegsbahnhof, dann Nahverkehr zum Ziel
  const A = await planOf(from, [0, 1, 2, 3]);
  for (const x of Object.values(A).filter(x => isFern(x) && x.dpT)) {
    const path = (x.dpPath || "").split("|"); const hub = HUBS.find(h => path.includes(h)); if (!hub) continue;
    const H = await planOf(hub, [0, 1, 2, 3, 4]); const y = Object.values(H).find(z => z.trip === x.trip && z.arT); if (!y) continue;
    const t = new Date(new Date(irisTime(y.arCt || y.arT)).getTime() + 4 * 6e4);
    let legs = []; try { legs = (await efaLegs(hub, to, t, "dep")).filter(l => l.every(isTrain)); } catch {} if (!legs[0]) continue;
    const rest = legs[0], f = fernLeg(x, y, from, hub);
    out.push({ fern: true, trainsOnly: true, dep: f.dep, depEst: f.depEst, arr: rest[rest.length - 1].arr, arrEst: rest[rest.length - 1].arrEst, changes: rest.length, legs: [f, ...rest] });
    if (out.length >= 8) break;
  }
  // Richtung 2: Nahverkehr bis Umstiegsbahnhof, dann Fernzug zum Ziel
  if (!out.length) for (const hub of HUBS) {
    let H, T; try { H = await planOf(hub, [0, 1, 2, 3]); T = await planOf(to, [0, 1, 2, 3, 4, 5]); } catch { continue; }
    for (const x of Object.values(H).filter(x => isFern(x) && x.dpT && (x.dpPath || "").split("|").some(s => s.startsWith(toBase)))) {
      const y = Object.values(T).find(z => z.trip === x.trip && z.arT); if (!y) continue;
      const by = new Date(new Date(irisTime(x.dpCt || x.dpT)).getTime() - 5 * 6e4); if (by < Date.now()) continue;
      let legs = []; try { legs = (await efaLegs(from, hub, by, "arr")).filter(l => l.every(isTrain)); } catch {} const pre = legs.filter(l => new Date(l[l.length - 1].arrEst || l[l.length - 1].arr) <= by).pop(); if (!pre) continue;
      const f = fernLeg(x, y, hub, to);
      out.push({ fern: true, trainsOnly: true, dep: pre[0].dep, depEst: pre[0].depEst, arr: f.arr, arrEst: f.arrEst, changes: pre.length, legs: [...pre, f] });
      if (out.length >= 8) break;
    }
    if (out.length >= 8) break;
  }
  return out;
}

// ---------- Ablauf ----------
await fs.mkdir(OUT, { recursive: true });
// Schnellmodus „oepnv“ (alle 10 min von außen angestoßen): zuletzt veröffentlichte Daten übernehmen,
// nur die Abfahrten neu holen – dauert ca. 1–2 Minuten statt 12.
if (process.env.MODUS === "probe") {
  const H = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", "Accept-Language": "de-DE,de;q=0.9" };
  const U = (process.env.PROBE_URLS || "").split(/\s+/).filter(Boolean);
  for (const uu of U) { const [u, rx] = uu.split("@@"); try { const r = await fetch(u, { headers: H, redirect: "follow" }); const t = await r.text();
      if (rx) { const fl = t.replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/gi, "").replace(/\s+/g, " "); const re = new RegExp(rx, "gi"); let m, k = 0, last = -9e9; while ((m = re.exec(fl)) && k < 3) { if (m.index - last < 2500) continue; last = m.index; k++; console.log("::notice::S " + u + " [" + k + "] " + fl.slice(Math.max(0, m.index - 300), m.index + 1500).replace(/::/g, ":")); } console.log("::notice::P " + u + " → " + r.status + " " + t.length + "B treffer=" + (fl.match(re) || []).length); continue; }
      const flat = t.replace(/<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/gi, "").replace(/\s+/g, " ");
      const apis = [...new Set([...t.matchAll(/["'(]((?:https?:)?\/\/?[^"'()\s]*(?:api|json|ajax|wp-json|graphql|feed|ics|rss)[^"'()\s]*)/gi)].map(m => m[1]))].slice(0, 25);
      console.log("::notice::P " + u + " → " + r.status + " " + r.url + " " + t.length + "B ct=" + r.headers.get("content-type") + " APIS: " + apis.join(" | ").replace(/::/g, ":"));
      const i = flat.search(/(\d{1,2})\.(\d{1,2})\.(20)?\d\d|datetime=|startDate|"date"/); console.log("::notice::S " + u + " " + flat.slice(Math.max(0, i - 400), i + 1100).replace(/::/g, ":"));
    } catch (e) { console.log("::notice::P " + u + " FEHLER " + e.message); } }
  process.exit(0);
}
if (process.env.MODUS === "events") { // nur Düsseldorfer Spielstätten neu, Rest vom letzten Stand
  let names = []; try { const st = await get(LIVE + "status.json", { ms: 20000 }); names = Object.keys(st.data || {}).filter(n => /\.json$/.test(n)); } catch {}
  const q = [...names]; await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) { const n = q.shift(); try { await fs.writeFile(path.join(OUT, n), JSON.stringify(await get(LIVE + n, { ms: 20000 }))); } catch {} } }));
  console.log("::notice::" + await evCopy());
  await job("events-dus.json", eventsDus);
  await job("messen.json", messenData);
  let prevStatus = {}; try { prevStatus = (await get(LIVE + "status.json", { ms: 15000 })).data || {}; } catch {}
  await write("status.json", { ...prevStatus, ...results }); process.exit(0);
}
if (process.env.MODUS === "oepnv") {
  let names = [];
  try { const st = await get(LIVE + "status.json", { ms: 20000 }); names = Object.keys(st.data || {}).filter(n => /\.json$/.test(n)); } catch (e) { console.log("::warning::status.json nicht lesbar: " + e.message); }
  for (const extra of ["osm-poi.json", "push-state.json"]) if (!names.includes(extra)) names.push(extra);
  const q = [...names]; let copied = 0;
  await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) { const n = q.shift();
    try { const d = await get(LIVE + n, { ms: 20000 }); await fs.writeFile(path.join(OUT, n), JSON.stringify(d)); copied++; } catch {} } }));
  console.log("::notice::Schnellmodus: " + copied + "/" + names.length + " Dateien übernommen, " + await evCopy());
  let cfg = {}; try { cfg = JSON.parse(await fs.readFile(new URL("../config/haltestellen.json", import.meta.url), "utf8")); } catch {}
  const deps = [];
  for (const [k, p] of Object.entries(PLACES)) { if (!p.efa) continue;
    const list = Array.isArray(cfg[k]) && cfg[k].length ? cfg[k] : [p.efa];
    // Haltestellenliste neu, falls in config/haltestellen.json ergänzt
    let idx = null; try { idx = JSON.parse(await fs.readFile(path.join(OUT, "stops-" + k + ".json"), "utf8")); } catch {}
    const avail = [];
    for (const [i, name] of list.entries()) { const file = i === 0 ? "efa-" + k + ".json" : "efa-" + k + "-" + i + ".json";
      deps.push(job(file, async () => { const r = await efa(name); avail[i] = { q: name, name: r.stop, file, id: r.id }; return r; })); }
    deps.push((async () => { await Promise.all(deps); if (idx && idx.data) { const old = idx.data.available || []; idx.data.available = list.map((n, i) => avail[i] || old.find(a => a.q === n)).filter(Boolean); idx.generated = new Date().toISOString(); await fs.writeFile(path.join(OUT, "stops-" + k + ".json"), JSON.stringify(idx)); } })());
  }
  await Promise.allSettled(deps);
  await job("busfahrten.json", busfahrtenData);
  await job("stoerungen.json", stoerungenData);
  let prevStatus = {}; try { prevStatus = (await get(LIVE + "status.json", { ms: 15000 })).data || {}; } catch {}
  await write("status.json", { ...prevStatus, ...results });
  console.log(JSON.stringify(results, null, 1));
  process.exit(0);
}
// ---------- Notbremse: nach 16 Minuten mit dem bisherigen Stand veröffentlichen ----------
// GitHub bricht den Lauf nach 20 Minuten ab – dann würde gar nichts veröffentlicht. Fehlende Dateien kommen vom letzten Stand.
setTimeout(async () => {
  console.log("::warning::Zeitlimit erreicht – veröffentliche den bisherigen Stand");
  try {
    let names = []; try { names = Object.keys((await get(LIVE + "status.json", { ms: 15000 })).data || {}).filter(n => /\.json$/.test(n)); } catch {}
    for (const extra of ["osm-poi.json", "push-state.json"]) if (!names.includes(extra)) names.push(extra);
    const missing = []; for (const n of names) { try { await fs.access(path.join(OUT, n)); } catch { missing.push(n); } }
    await Promise.all(Array.from({ length: 8 }, async () => { while (missing.length) { const n = missing.shift();
      try { const d = await get(LIVE + n, { ms: 15000 }); d.stale = true; await fs.writeFile(path.join(OUT, n), JSON.stringify(d)); results[n] = results[n] || "Zeitlimit – letzter Stand"; } catch {} } }));
    try { await fs.access(path.join(OUT, "ev", "index.json")); } catch { console.log("::notice::" + await evCopy()); }
    await write("status.json", results);
  } catch (e) { console.log("::warning::Notbremse: " + (e.message || e)); }
  process.exit(0);
}, 16 * 60e3).unref();
const tasks = [];
for (const [k, p] of Object.entries(PLACES)) {
  tasks.push(job("blaulicht-" + k + ".json", () => blaulicht(k, p)));
  tasks.push(job("nina-" + k + ".json", () => ninaDashboard(p)));
  tasks.push(job("uba-" + k + ".json", () => uba(p)));
  if (p.efa) tasks.push(efaPlace(k, p));
}
// zusätzliche Orte nur für Abfahrten (Reise → ÖPNV)

function efaPlace(k, p) { return (async () => {
    // mehrere Haltestellen je Ort (config/haltestellen.json) + Haltestellenverzeichnis für die Suche
    let list = [p.efa]; try { const cfg = JSON.parse(await fs.readFile(new URL("../config/haltestellen.json", import.meta.url), "utf8")); if (Array.isArray(cfg[k]) && cfg[k].length) list = cfg[k]; } catch {}
    const avail = [];
    for (const [i, name] of list.entries()) {
      const file = i === 0 ? "efa-" + k + ".json" : "efa-" + k + "-" + i + ".json";
      await job(file, async () => { const r = await efa(name); avail.push({ q: name, name: r.stop, file }); return r; });
    }
    await job("stops-" + k + ".json", async () => {
      const centers = k === "dus" ? [[6.7763, 51.2254], [6.7086, 51.2296], [6.84, 51.25], [6.80, 51.18], [6.77, 51.29]] : [[p.lon, p.lat]];
      const locs = [];
      for (const [lo, la] of centers) { try { const d = await get("https://efa.vrr.de/standard/XML_COORD_REQUEST?outputFormat=rapidJSON&language=de&coord=" + lo.toFixed(5) + ":" + la.toFixed(5) + ":WGS84[dd.ddddd]&inclFilter=1&type_1=STOP&radius_1=" + (k === "dus" ? 4000 : 5000) + "&max=1000", { ms: 40000 }); locs.push(...(d.locations || [])); } catch {} }
      const all = [...new Map(locs.map(l => [l.id, { id: l.id, name: stopName(l) || l.name, dist: l.properties && +l.properties.distance || null }])).values()].sort((a, b) => a.name.localeCompare(b.name, "de"));
      console.log("::notice::Haltestellen " + k + ": " + all.length + " im Verzeichnis, abgerufen: " + avail.map(a => a.name).join(", "));
      return { available: avail, all };
    });
  })(); }
tasks.push(job("nina-all.json", ninaAll));
tasks.push(job("einsaetze-kreis-re.json", kreisRe));
tasks.push(job("trips.json", trips));
// BVB-Spielplan aus dem offiziellen Kalender-Abo (iCal über cal.to/Calovo, vom Nutzer bereitgestellt)
tasks.push(job("bvbcal.json", async () => {
  const URLS = ["https://i.cal.to/ical/3/borussiadortmund/bundesliga-spielplan/de/d20dad09.619990dc-68cb5b4d.ics",
                "https://i.cal.to/ical/3/borussiadortmund/bundesliga-spielplan/de/d20dad09.619990dc-15b8d7b8.ics"]; // Bundesliga + Champions League
  const raws = await Promise.all(URLS.map(u => get(u, { type: "text" }).catch(() => "")));
  if (!raws.some(Boolean)) throw new Error("Kalender nicht erreichbar");
  // jede Quelle markieren (src 0 = Bundesliga-Abo, 1 = Abo mit Champions League)
  const raw = raws.map((r, i) => r.replace(/BEGIN:VEVENT/g, "BEGIN:VEVENT\nX-SRC:" + i)).join("\n");
  const lines = raw.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/);
  const ev = []; let cur = null;
  const unesc = s => (s || "").replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\;/g, ";").replace(/\\\\/g, "\\").trim();
  const dt = (v, p) => { const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/.exec(v || ""); if (!m) return null;
    const iso = m[1] + "-" + m[2] + "-" + m[3] + "T" + (m[4] || "00") + ":" + (m[5] || "00") + ":" + (m[6] || "00");
    return m[7] ? iso + "Z" : iso; /* ohne Z = Ortszeit (Europe/Berlin) */ };
  for (const l of lines) {
    if (l === "BEGIN:VEVENT") { cur = {}; continue; }
    if (l === "END:VEVENT") { if (cur && cur.start) ev.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = l.indexOf(":"); if (i < 0) continue; const key = l.slice(0, i), val = l.slice(i + 1), name = key.split(";")[0];
    if (name === "DTSTART") cur.start = dt(val);
    else if (name === "SUMMARY") cur.summary = unesc(val);
    else if (name === "LOCATION") cur.location = unesc(val);
    else if (name === "DESCRIPTION") cur.desc = unesc(val).slice(0, 300);
    else if (name === "CATEGORIES") cur.cat = unesc(val);
    else if (name === "X-SRC") cur.src = +val;
  }
  const now = Date.now() - 3 * 36e5;
  const seen = new Set(); const uniq = ev.filter(e => { const k = e.start + "|" + (e.summary || ""); if (seen.has(k)) return false; seen.add(k); return true; });
  const fut = uniq.filter(e => new Date(e.start).getTime() > now).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 12);
  if (!ev.length) throw new Error("keine Termine im Kalender");
  return { events: fut, total: ev.length };
}));
tasks.push(job("events-dus.json", eventsDus));
tasks.push(job("pollen.json", () => get("https://opendata.dwd.de/climate_environment/health/alerts/s31fg.json")));
// Radio: Stream-Adressen prüfen (bekannte Adressen zuerst, sonst radio-browser.info)
tasks.push(job("radio.json", async () => {
  const ST = [
    ["wdr2", "WDR 2 Rhein und Ruhr", ["https://wdr-wdr2-rheinruhr.icecastssl.wdr.de/wdr/wdr2/rheinruhr/mp3/128/stream.mp3", "https://wdr-wdr2-rheinruhr.icecast.wdr.de/wdr/wdr2/rheinruhr/mp3/128/stream.mp3"], "WDR 2 Rhein und Ruhr"],
    ["wdr4", "WDR 4", ["https://wdr-wdr4-live.icecastssl.wdr.de/wdr/wdr4/live/mp3/128/stream.mp3", "https://wdr-wdr4-live.icecast.wdr.de/wdr/wdr4/live/mp3/128/stream.mp3"], "WDR 4"],
    ["antenne", "Antenne Düsseldorf", ["https://antenneduesseldorf-live.cast.addradio.de/antenneduesseldorf/live/mp3/high", "https://edge.audio.3qsdn.com/antenneduesseldorf", "https://stream.antenneduesseldorf.de/live/mp3-192"], "Antenne Duesseldorf", "https://www.antenneduesseldorf.de/"],
    ["orfstm", "Radio Steiermark", ["https://orf-live.ors-shoutcast.at/stm-q2a", "https://orf-live.ors-shoutcast.at/stm-q1a"], "Radio Steiermark ORF"],
    ["orfnoe", "Radio Niederösterreich", ["https://orf-live.ors-shoutcast.at/noe-q2a", "https://orf-live.ors-shoutcast.at/noe-q1a"], "Radio Niederösterreich ORF"],
    ["kronehit", "KRONEHIT", ["https://secureonair.krone.at/kronehit-hp.mp3", "https://secureonair.krone.at/kronehit.mp3"], "KRONEHIT"],
    ["antstm", "Antenne Steiermark", ["https://live.antenne.at/as", "https://antenne-steiermark.radio.at/live"], "Antenne Steiermark"]
  ];
  const ok = async u => { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    try { const r = await fetch(u, { headers: UA, signal: ctl.signal }); const ct = r.headers.get("content-type") || ""; ctl.abort(); return r.ok && /audio|mpeg|aac|ogg|octet/i.test(ct) ? u : null; } catch { return null; } finally { clearTimeout(t); } };
  const out = {};
  for (let [k, name, known, q, home] of ST) {
    let url = null;
    if (home) { try { const h = await get(home, { type: "text" }); const found = [...new Set([...h.matchAll(/https?:\/\/[^"'\s<>]+?(?:\.mp3|\.aac|\/mp3[^"'\s<>]*|streamonkey[^"'\s<>]*|addradio[^"'\s<>]*|\/stream[^"'\s<>]*)/gi)].map(m => m[0].replace(/\\\//g, "/")))].slice(0, 12); known = [...found.filter(x => /^https:/.test(x)), ...known]; } catch (e) { console.log("::notice::Radio " + k + " Webseite: " + e.message); } }
    for (const u of known) if ((url = await ok(u))) break;
    if (!url) { try {
      const l = [...await get("https://de1.api.radio-browser.info/json/stations/search?name=" + encodeURIComponent(q) + "&hidebroken=true&order=votes&reverse=true&limit=15"), ...(k === "antenne" ? await get("https://de1.api.radio-browser.info/json/stations/search?name=" + encodeURIComponent("Antenne Düsseldorf") + "&limit=15") : [])];
      for (const x of l.filter(x => x.lastcheckok === 1 && /^https:/.test(x.url_resolved))) if ((url = await ok(x.url_resolved))) break;
    } catch (e) { console.log("::notice::Radio-Suche " + k + ": " + e.message); } }
    out[k] = { name, url };
    
  }
  console.log("::notice::Radio: " + Object.values(out).map(x => x.name + (x.url ? " ok" : " fehlt")).join(", "));
  return out;
}));
tasks.push(job("boerse.json", async () => {
  const SYMS = [["^GDAXI", "DAX"], ["^MDAXI", "MDAX"], ["^TECDAX", "TecDAX"], ["^STOXX50E", "Euro Stoxx 50"], ["^GSPC", "S&P 500"], ["^IXIC", "Nasdaq"], ["^N225", "Nikkei 225"], ["EURUSD=X", "Euro in US-Dollar"], ["GC=F", "Gold (USD je Unze)"], ["BZ=F", "Öl Brent (USD je Barrel)"], ["BTC-EUR", "Bitcoin (EUR)"]];
  const y = async (sym, q) => { let last; for (const h of ["query1", "query2"]) { try { return await get("https://" + h + ".finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(sym) + "?" + q, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15" } }); } catch (e) { last = e; } } throw last; };
  const quotes = (await Promise.all(SYMS.map(async ([sym, name]) => {
    try {
      const day = (await y(sym, "range=1d&interval=5m")).chart.result[0];
      const m = day.meta; const pts = (day.indicators.quote[0].close || []).filter(v => v != null);
      let m1 = null; try { const mo = (await y(sym, "range=1mo&interval=1d")).chart.result[0]; const c = (mo.indicators.quote[0].close || []).filter(v => v != null); if (c.length) m1 = (m.regularMarketPrice - c[0]) / c[0] * 100; } catch {}
      const step = Math.max(1, Math.floor(pts.length / 60));
      return { sym, name, price: m.regularMarketPrice, prev: m.chartPreviousClose ?? m.previousClose ?? null, time: m.regularMarketTime, cur: m.currency, m1, pts: pts.filter((_, i) => i % step === 0) };
    } catch (e) { console.log("::notice::Börse " + sym + " fehlgeschlagen: " + e.message); return null; }
  }))).filter(Boolean);
  let gold = null;
  try { const g = (await y("GC=F", "range=1y&interval=1d")).chart.result[0]; const fx = (await y("EURUSD=X", "range=1y&interval=1d")).chart.result[0];
    const gc = g.indicators.quote[0].close, gt = g.timestamp, fc = fx.indicators.quote[0].close, ft = fx.timestamp;
    const fxAt = t => { let best = null; for (let i = 0; i < ft.length; i++) { if (ft[i] <= t + 86400 && fc[i] != null) best = fc[i]; } return best; };
    const pts = gt.map((t, i) => gc[i] != null ? { t, usd: gc[i], eur: fxAt(t) ? gc[i] / fxAt(t) : null } : null).filter(Boolean);
    gold = { pts: pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1) };
  } catch (e) { console.log("::notice::Gold-Verlauf: " + e.message); }
  console.log("::notice::Börse: " + quotes.length + " Kurse, DAX " + (quotes[0] && quotes[0].price));
  if (!quotes.length) throw new Error("keine Kurse");
  return { quotes, gold };
}));
for (const [k, url] of Object.entries(ODD)) tasks.push(job("odd-" + k + ".json", async () => places(await get(url, { ms: 40000 }))));
await Promise.all(tasks);

// ---------- Messen in Düsseldorf (messen.de: Messe Düsseldorf + übrige Orte in Düsseldorf) ----------
async function messenData() {
  const H = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", "Accept-Language": "de-DE,de;q=0.9" };
  const urls = ["https://www.messen.de/de/6/messeort/messe-duesseldorf/messen", "https://www.messen.de/de/197/in/deutschland/nordrhein-westfalen/duesseldorf/uebersicht"];
  const iso = (d, m, y) => y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  const txt = h => h.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&shy;/g, "").replace(/\s+/g, " ").trim();
  const out = []; const seen = new Set(); const today = new Date().toISOString().slice(0, 10);
  for (const u of urls) { let h = ""; try { const r = await fetch(u, { headers: H }); if (!r.ok) continue; h = await r.text(); } catch { continue; }
    for (const a of h.split("<article").slice(1)) {
      const nm = (a.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1]; const t = a.match(/Termin:<\/span>\s*<span[^>]*>\s*(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s*[–-]\s*(\d{1,2})\.(\d{1,2})\.(\d{4}))?/);
      const place = txt((a.match(/Ort:<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>\s*<\/div>/) || [])[1] || "").replace(/^Düsseldorf\s*,\s*/, "");
      if (!nm || !t) continue; const name = txt(nm); const start = iso(t[1], t[2], t[3]), end = t[4] ? iso(t[4], t[5], t[6]) : start;
      if (end < today || !name) continue; const k = name.toLowerCase() + start; if (seen.has(k)) continue; seen.add(k);
      out.push({ name, start, end, place: place || "Düsseldorf" }); } }
  if (!out.length) throw new Error("keine Messen gefunden");
  out.sort((a, b) => a.start.localeCompare(b.start));
  console.log("::notice::Messen: " + out.slice(0, 8).map(m => m.name + " " + m.start + "–" + m.end + " (" + m.place + ")").join(" | "));
  return out.slice(0, 80);
}
// ---------- Störungen & Baustellen Bus/Bahn (VRR-Meldungen, u. a. Rheinbahn) ----------
async function stoerungenData() {
  const d = await get("https://efa.vrr.de/standard/XML_ADDINFO_REQUEST?outputFormat=rapidJSON&language=de&filterPublicationStatus=current", { ms: 60000 });
  const now = Date.now(); const strip = h => String(h || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  const L = (d.infos && d.infos.current) || [];
  const out = L.map(x => { const il = (x.infoLinks || [])[0] || {}; const pr = x.properties || {}; const v = ((x.timestamps || {}).validity || [])[0] || {};
    const lines = [...new Set(((x.affected || {}).lines || []).map(l => String(l.number || l.disassembledName || "").replace(/\s+/g, "")).filter(Boolean))];
    return { id: x.id, title: strip(il.title), subtitle: strip(il.subtitle), text: strip(il.smsText || il.wmlText || "").slice(0, 200), url: il.url || "", provider: pr.providerCode || "",
      planned: pr.MessageType === "planned", prio: x.priority || "", from: v.from || null, to: v.to || null, lines }; })
    .filter(x => (!x.from || new Date(x.from).getTime() <= now + 864e5) && (!x.to || new Date(x.to).getTime() >= now))
    .filter(x => /rheinbahn|vest|db|regio/i.test(x.provider) || x.lines.some(l => /^(U7\d|U8\d|7\d\d|8\d\d|SB\d+|SB1\d)$/i.test(l)));
  console.log("::notice::Störungen: " + out.length + " Meldungen (" + [...new Set(out.map(o => o.provider))].join(", ") + ")");
  return out.slice(0, 300);
}
// ---------- Landespegel NRW (Düssel, Anger) – LANUK Hochwasserportal ----------
await job("messen.json", messenData);
await job("stoerungen.json", stoerungenData);
// ---------- Müllabfuhr (AWISTA Kommunal, Kalenderdatei je Adresse; höchstens alle 12 Std. neu) ----------
const MUELL = { dus: { label: "Alt-Heerdt 87", id: "f242fdc3-2aa0-4f73-bd1f-5400005bb759" } };
// ---------- 18.12.: Apotheken-Notdienst (aponet, offizielle Daten der Bundesapothekerkammer) – ohne Werbung direkt im Dashboard ----------
const APO = [
  { k: "dus", n: "Düsseldorf-Heerdt", plz: "40549", lat: 51.2339, lon: 6.7210 },
  { k: "dat", n: "Datteln", plz: "45711", lat: 51.6540, lon: 7.3430 },
  { k: "alp", n: "Alpen-Menzelen", plz: "46519", lat: 51.6150, lon: 6.5300 },
  { k: "slz", n: "Salzhausen", plz: "21376", lat: 53.2200, lon: 10.1700 },
  { k: "do", n: "Dortmund", plz: "44137", lat: 51.5136, lon: 7.4653 },
];
// 25.12.: aponet antwortet oft erst nach 30–40 s (plus Weiterleitung) → direkte Adresse, 60 s Wartezeit, ein zweiter Versuch,
// alle Orte gleichzeitig; schlägt ein Ort fehl, bleibt sein letzter noch gültiger Stand stehen. Abgelaufene Dienste und doppelte Einträge fallen weg.
const APO_URL = { dus: "40549-D%C3%BCsseldorf", dat: "45711-Datteln", slz: "21376-Eyendorf" };
const apoEnde = z => { const m = String(z).match(/bis (\d{2})\.(\d{2})\.(\d{4}) um (\d{2}):(\d{2})/); if (!m) return null;
  const off = new Intl.DateTimeFormat("en", { timeZone: "Europe/Berlin", timeZoneName: "shortOffset" }).formatToParts(new Date()).find(p => p.type === "timeZoneName").value.replace("GMT", "") || "+0";
  const h = off.match(/([+-])(\d+)/); return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) - (h ? (h[1] === "-" ? -1 : 1) * +h[2] * 3600e3 : 0); };
const apoGueltig = L => (L || []).filter(a => { const e = apoEnde(a.zeit); return !e || e > Date.now(); });
async function apoOrt(o) {
  let h, last;
  for (const [i, url] of [APO_URL[o.k] || o.plz, o.plz].entries()) {
    try { h = await get("https://www.aponet.de/notdienstsuche/" + url, { type: "text", ms: 60000, headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" } }); break; }
    catch (e) { last = e; if (i === 0) await new Promise(r => setTimeout(r, 3000)); }
  }
  if (!h) throw last || new Error("keine Antwort");
  const L = [], seen = new Set();
  for (const m of h.matchAll(/<li class="list-group-item"[\s\S]*?data-latitude="([\d.]+)"[\s\S]*?data-longitude="([\d.]+)"[\s\S]*?<\/li>/g)) {
    const b = m[0], g = re => { const x = b.match(re); return x ? strip(x[1]) : ""; };
    const name = g(/<h2 class="name">([\s\S]*?)<\/h2>/); if (!name) continue;
    const tel = g(/href="tel:([^"]+)"/), key = tel.replace(/\D/g, "").replace(/^49/, "0").replace(/^00/, "0") || name.toLowerCase();
    if (seen.has(key)) continue; seen.add(key);
    const zeit = g(/Notdienst (vom[\s\S]*?)<\/p>/).replace(/\.$/, "");
    L.push({ name, str: g(/class="strasse">([\s\S]*?)<\/span>/), plz: g(/class="plz">([\s\S]*?)<\/span>/), ort: g(/class="ort">([\s\S]*?)<\/span>/),
      tel, zeit, lat: +m[1], lon: +m[2], km: Math.round(distKm(o.lat, o.lon, +m[1], +m[2]) * 10) / 10 });
  }
  const G = apoGueltig(L); if (!G.length) throw new Error("keine gültigen Notdienste in der Antwort");
  G.sort((a, b) => a.km - b.km);
  return { n: o.n, plz: o.plz, list: G.slice(0, 6) };
}
async function apothekenData() {
  let prev = {}; try { prev = (await get0(LIVE + "apotheken.json?x=" + Date.now(), { ms: 15000 })).data || {}; } catch {}
  const out = {};
  await Promise.all(APO.map(async (o, i) => {
    await new Promise(r => setTimeout(r, i * 700));
    try { out[o.k] = await apoOrt(o); }
    catch (e) { const p = prev[o.k], G = p && apoGueltig(p.list);
      out[o.k] = G && G.length ? { n: o.n, plz: o.plz, list: G, alt: p.alt || PREV_GEN.apo || null, err: String(e.message || e) } : { n: o.n, plz: o.plz, err: String(e.message || e) }; }
  }));
  const res = {}; for (const o of APO) res[o.k] = out[o.k];
  if (!Object.values(res).some(x => x.list && x.list.length)) throw new Error("keine Notdienst-Daten");
  return res;
}
const PREV_GEN = {};
{ let fresh = false; try { const p = await get0(LIVE + "apotheken.json?x=" + Date.now(), { ms: 15000 }); PREV_GEN.apo = p.generated;
    // nur wiederverwenden, wenn jung, vollständig und kein Dienst inzwischen abgelaufen ist
    fresh = Date.now() - new Date(p.generated) < 50 * 60e3 && !p.stale && Object.values(p.data || {}).every(x => x.list && x.list.length && !x.err && apoGueltig(x.list).length === x.list.length);
    if (fresh) await fs.writeFile(path.join(OUT, "apotheken.json"), JSON.stringify(p)); } catch {}
  if (fresh) results["apotheken.json"] = "ok (stündlich)"; else await job("apotheken.json", apothekenData); }
await job("muell.json", async () => {
  try { const prev = await get(LIVE + "muell.json", { ms: 15000 });
    if (prev && !prev.stale && prev.data && prev.data.dus && Date.now() - new Date(prev.generated) < 12 * 3600e3) {
      const t = new Date(Date.now() - 864e5).toISOString().slice(0, 10); for (const k in prev.data) prev.data[k].dates = prev.data[k].dates.filter(x => x.d >= t); return prev.data; } } catch {}
  const out = {};
  for (const [k, a] of Object.entries(MUELL)) {
    const ics = await get("https://www.awista-kommunal.de/abfallkalender/" + a.id + "/calendar.ics", { type: "text", ms: 30000 });
    const t = new Date(Date.now() - 864e5).toISOString().slice(0, 10), dates = [];
    for (const ev of ics.split("BEGIN:VEVENT").slice(1)) {
      const d = (ev.match(/DTSTART[^:]*:(\d{4})(\d{2})(\d{2})/) || []).slice(1).join("-");
      const sm = decode((ev.match(/SUMMARY:([^\r\n]*)/) || [])[1] || "").replace(/\\,/g, ",").split(" (")[0].trim();
      if (d && sm && d >= t) dates.push({ d, t: sm }); }
    if (!dates.length) throw new Error("keine Termine in der Kalenderdatei");
    dates.sort((x, y) => x.d.localeCompare(y.d)); out[k] = { label: a.label, src: "AWISTA Kommunal", dates: dates.slice(0, 80) }; }
  return out; });
// 24.12.: Reihenfolge – frische iPhone-Sendung (LANUK, Dezimalwerte) → BRW-Pegelportal (dieselben LANUK-Pegel, ganze cm,
// von GitHub erreichbar) → LANUK direkt/Vermittler → ältere iPhone-Sendung. Warnstufen/Kennwerte bleiben vom letzten LANUK-Stand.
const PEGEL_RE = /^(Düssel|Anger|Angerbach|Schwarzbach|Itter)$/i;
function pegelLanuk(buf) {
  const roh = new TextDecoder("utf-8").decode(buf).replace(/^\uFEFF/, "").trim();
  // vom iPhone kann die Liste auch als ein Messstellen-Objekt pro Zeile kommen (Kurzbefehle wandelt die Liste in Text um)
  let L; try { L = JSON.parse(roh); } catch { L = roh.split(/\r?\n/).map(z => { try { return JSON.parse(z.trim().replace(/,$/, "")); } catch { return null; } }).filter(Boolean); }
  const arr = Array.isArray(L) ? L : L && L.station_no ? [L] : (L.features || L.data || Object.values(L));
  if (arr.length < 50) throw new Error("Pegelliste unvollständig (" + arr.length + " Messstellen)" + (QUELLE_HINWEIS["pegel.json"] ? " – " + QUELLE_HINWEIS["pegel.json"] : ""));
  const pick = arr.filter(x => PEGEL_RE.test(String(x.WTO_OBJECT || "")));
  if (!pick.length) throw new Error("keine Düsseldorfer Pegel in der Liste");
  return pick.map(x => ({ name: x.station_name, no: x.station_no, site: x.site_no, water: x.WTO_OBJECT, lat: +x.station_latitude, lon: +x.station_longitude,
    value: x.ts_value != null ? +x.ts_value : null, time: x.timestamp || x.ts_timestamp || null, unit: x.ts_unitsymbol || "cm", type: x.WEB_STATYPE,
    mnw: +x.LANUV_MNW || null, mw: +x.LANUV_MW || null, mhw: +x.LANUV_MHW || null, i1: +x.LANUV_Info_1 || null, i2: +x.LANUV_Info_2 || null, i3: +x.LANUV_Info_3 || null }));
}
async function pegelBrw() {
  const L = await get0("https://pegelonline.brw-haan.de/data/internet/layers/10/index.json", { ms: 30000 });
  let prev = []; try { prev = (await get0(LIVE + "landespegel.json?x=" + Date.now(), { ms: 15000 })).data || []; } catch {}
  const brw = new Map(L.map(x => [String(x.station_name || ""), x]));
  // bekannte Pegel aus dem letzten LANUK-Stand fortschreiben; ohne Vorstand die vier Stammpegel
  const basis = prev.length ? prev : ["Düssel|Eigen", "Düssel|Erkrath", "Anger|Ratingen", "Itter|Hilden_1"].map(k => { const [water, name] = k.split("|"); return { water, name }; });
  const out = basis.map(p => { const x = brw.get(p.water + "/" + p.name); if (!x) return null;
    return { name: p.name, no: p.no || x.station_no, site: p.site || x.site_no, water: p.water, lat: p.lat || +x.station_latitude, lon: p.lon || +x.station_longitude,
      value: x.ts_value != null ? +x.ts_value : null, time: x.timestamp || null, unit: x.ts_unitsymbol || "cm", type: p.type || "Pegel",
      mnw: p.mnw || +x.MNW || null, mw: p.mw || +x.MW || null, mhw: p.mhw || +x.MHW || null, i1: p.i1 || null, i2: p.i2 || null, i3: p.i3 || null }; }).filter(Boolean);
  if (!out.length) throw new Error("BRW: keine passenden Pegel");
  return out;
}
await job("landespegel.json", async () => {
  let out;
  const ip = await vomIphone("pegel.json");
  if (ip && Date.now() - ip.time < 75 * 6e4) { try { out = pegelLanuk(ip.buf); QUELLE_HINWEIS["pegel.json"] = "vom iPhone, " + uhr(ip.time); } catch (e) { console.log("::notice::Landespegel iPhone: " + e.message); } }
  if (!out) { try { out = await pegelBrw(); QUELLE_HINWEIS["pegel.json"] = "über BRW-Pegelportal"; } catch (e) { console.log("::notice::Landespegel BRW: " + e.message); } }
  if (!out) out = pegelLanuk((await quelle("https://hochwasserportal.nrw.de/lanuv/data/internet/layers/10/index.json", "pegel.json", { ms: 40000 })).buf);
  console.log("::notice::Landespegel (" + (QUELLE_HINWEIS["pegel.json"] || "LANUK direkt") + "): " + out.map(o => o.water + " " + o.name + " = " + o.value + " (" + o.time + ") MW " + o.mw).join(" | "));
  return out;
});
// ---------- Direkte Busfahrten (z. B. Datteln Lohstr. → Busbahnhof) ----------
await job("busfahrten.json", busfahrtenData);
async function busfahrtenData() {
  let cfg = {}; try { cfg = JSON.parse(await fs.readFile(new URL("../config/haltestellen.json", import.meta.url), "utf8"))._fahrten || {}; } catch {}
  const out = [];
  for (const [k, pairs] of Object.entries(cfg)) for (const [from, to] of pairs) {
    try {
      const a = await stopId(from), b = await stopId(to);
      const at = t => { const p = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(t).reduce((o, x) => (o[x.type] = x.value, o), {}); return "&itdDate=" + p.year + p.month + p.day + "&itdTime=" + p.hour + p.minute; };
      const js = [];
      for (const h of [0, 1, 2]) { try { const d = await get("https://efa.vrr.de/standard/XML_TRIP_REQUEST2?outputFormat=rapidJSON&language=de&type_origin=any&name_origin=" + encodeURIComponent(a.id) + "&type_destination=any&name_destination=" + encodeURIComponent(b.id) + "&itdTripDateTimeDepArr=dep&calcNumberOfTrips=6&maxChanges=0&useRealtime=1" + at(new Date(Date.now() + h * 3600e3)), { ms: 30000 }); js.push(...(d.journeys || [])); } catch (e) { if (!js.length && h === 2) throw e; } }
      const seen = new Set();
      const rows = js.map(j => j.legs.filter(l => l.transportation && l.transportation.product && l.transportation.product.class !== 100 && l.transportation.product.class !== 99)).filter(l => l.length === 1).map(([l]) => ({
        line: l.transportation.disassembledName || l.transportation.number || "", dir: (l.transportation.destination || {}).name || "",
        dep: l.origin.departureTimePlanned, depEst: l.origin.departureTimeEstimated, arr: l.destination.arrivalTimePlanned, arrEst: l.destination.arrivalTimeEstimated,
        plat: l.origin.properties && (l.origin.properties.platformName || l.origin.properties.platform) || "" })).filter(r => { const k = r.line + r.dep; if (seen.has(k)) return false; seen.add(k); return true; }).sort((x, y) => x.dep.localeCompare(y.dep));
      out.push({ key: k, from: a.name, to: b.name, fromQ: from, rows });
      console.log("::notice::Busfahrten " + a.name + " → " + b.name + ": " + rows.map(r => r.line + " " + (r.dep || "").slice(11, 16)).join(", "));
    } catch (e) { console.log("::notice::Busfahrten " + from + " → " + to + " Fehler: " + e.message); }
  }
  return out;
}
// ---------- Weitere Medien je Ort ----------
await job("medien.json", async () => {
  const WDR = ["https://www1.wdr.de/nachrichten/uebersicht-nachrichten-100.feed", "https://www1.wdr.de/nachrichten/index.feed", "https://www1.wdr.de/uebersicht-100.feed"];
  const F = {
    dus: [["Rheinische Post Düsseldorf", "https://rp-online.de/nrw/staedte/duesseldorf/feed.rss"], ["WDR", WDR], ["Westdeutsche Zeitung", ["https://www.wz.de/nrw/duesseldorf/feed.rss", "https://www.wz.de/feed.rss"]], ["Bild Düsseldorf", ["https://www.bild.de/feed/regional-duesseldorf.xml", "https://www.bild.de/feed/regional/duesseldorf.xml", "https://www.bild.de/rssfeeds/vw-duesseldorf/vw-duesseldorf-16786698,dzbildplus=true,sort=1,teaserbildmobil=false,view=rss2.bild.xml"]]],
    dortmund: [["WDR", WDR], ["Ruhr Nachrichten", ["https://www.ruhrnachrichten.de/feed/", "https://www.ruhrnachrichten.de/rss"]]],
    datteln: [["WDR", WDR], ["Ruhr Nachrichten", ["https://www.ruhrnachrichten.de/feed/", "https://www.ruhrnachrichten.de/rss"]], ["Recklinghäuser Zeitung", ["https://www.recklinghaeuser-zeitung.de/feed/"]], ["Bild Ruhrgebiet", ["https://www.bild.de/feed/regional-ruhrgebiet.xml", "https://www.bild.de/feed/regional/ruhrgebiet.xml", "https://www.bild.de/rssfeeds/vw-ruhrgebiet/vw-ruhrgebiet-16786752,dzbildplus=true,sort=1,teaserbildmobil=false,view=rss2.bild.xml"]]],
    alpen: [["Rheinische Post Kreis Wesel", "https://rp-online.de/nrw/staedte/wesel/feed.rss"], ["RP Xanten", "https://rp-online.de/nrw/staedte/xanten/feed.rss"], ["RP Rheinberg", "https://rp-online.de/nrw/staedte/rheinberg/feed.rss"], ["RP Alpen", "https://rp-online.de/nrw/staedte/alpen/feed.rss"],
      ["NRZ Wesel", ["https://www.nrz.de/lokales/wesel-hamminkeln-schermbeck/feed.rss", "https://www.nrz.de/lokales/wesel-hamminkeln-schermbeck/rss", "https://www.nrz.de/staedte/wesel-hamminkeln-schermbeck/feed.rss", "https://www.nrz.de/rss"]],
      ["Niederrhein Nachrichten", ["https://www.niederrhein-nachrichten.de/feed/", "https://niederrhein-nachrichten.de/feed/", "https://www.nn-online.de/feed/"]],
      ["Radio KW", ["https://www.radiokw.de/nachrichten/lokalnachrichten/index.rss", "https://www.radiokw.de/rss/lokalnachrichten.xml", "https://www.radiokw.de/feed/", "https://www.radiokw.de/rss"]], ["WDR", WDR]],
    salzhausen: [["NDR Lüneburger Heide", ["https://www.ndr.de/nachrichten/niedersachsen/lueneburg_heide_unterelbe/index-rss.xml", "https://www.ndr.de/nachrichten/niedersachsen/lueneburg_heide_unterelbe/index~rss2.xml"]], ["NDR Niedersachsen", ["https://www.ndr.de/nachrichten/niedersachsen/index-rss.xml", "https://www.ndr.de/nachrichten/niedersachsen/index~rss2.xml", "https://www.ndr.de/home/index-rss.xml"]],
      ["Kreiszeitung Wochenblatt", ["https://www.kreiszeitung-wochenblatt.de/feed/", "https://www.kreiszeitung-wochenblatt.de/rss", "https://www.kreiszeitung-wochenblatt.de/winsen/rss"]], ["Winsener Anzeiger", ["https://www.winsener-anzeiger.de/feed/", "https://www.winsener-anzeiger.de/rss"]],
      ["Hamburger Abendblatt Harburg", ["https://www.abendblatt.de/hamburg/harburg/rss", "https://www.abendblatt.de/region/kreis-harburg/rss"]], ["Landeszeitung Lüneburg", ["https://www.landeszeitung.de/feed/", "https://www.landeszeitung.de/rss"]]]
  };
  const cache = {}; const out = {}; const stat = [];
  for (const [k, list] of Object.entries(F)) {
    const items = [];
    for (const [label, url] of list) {
      const urls = Array.isArray(url) ? url : [url]; let got = null, err = "";
      for (const u of urls) { if (cache[u]) { got = cache[u]; break; } try { const r = parseRss(await get(u, { type: "text", ms: 20000 }), label).map(x => ({ ...x, source: label })); if (r.length) { cache[u] = got = r; break; } err = u + " leer"; } catch (e) { err = u + " " + e.message; } }
      if (got) { items.push(...got); stat.push(label + " " + got.length); } else stat.push(label + " Fehler " + err);
    }
    const seen = new Set();
    const per = {};
    out[k] = items.filter(x => x.title && !seen.has(x.title) && seen.add(x.title)).sort((a, b) => b.date.localeCompare(a.date))
      .filter(x => (per[x.source] = (per[x.source] || 0) + 1) <= 6).slice(0, 40);
  }
  console.log("::notice::Medien: " + [...new Set(stat)].join(" | "));
  // überregional
  { const N = [["Spiegel", "https://www.spiegel.de/schlagzeilen/index.rss"], ["Zeit", "https://newsfeed.zeit.de/index"], ["FAZ", "https://www.faz.net/rss/aktuell/"], ["Welt", "https://www.welt.de/feeds/latest.rss"], ["Bild", "https://www.bild.de/feed/alles.xml"], ["Süddeutsche", "https://rss.sueddeutsche.de/rss/Topthemen"]];
    const items = [];
    for (const [label, url] of N) { try { const r = parseRss(await get(url, { type: "text", ms: 20000 }), label).map(x => ({ ...x, source: label })); items.push(...r); stat.push(label + " " + r.length); } catch (e) { stat.push(label + " Fehler " + e.message); } }
    const seen = new Set(), per = {};
    out._national = items.filter(x => x.title && !seen.has(x.title) && seen.add(x.title)).sort((a, b) => b.date.localeCompare(a.date)).filter(x => (per[x.source] = (per[x.source] || 0) + 1) <= 6).slice(0, 40); }
  out._stat = [...new Set(stat)];
  return out;
});
// ---------- Ladesäulen (OpenStreetMap) rund um die Lieblingsorte, 1× täglich ----------
// Der Browser fragt OpenStreetMap sonst selbst ab – das ist abends oft überlastet. Hier vorab gesammelt.
// Ladesäulenregister der Bundesnetzagentur (amtlich, vollständiger als OpenStreetMap)
const EVT = {}; // Ladesäulen ganz Deutschland, Kachel "lat2_lon2" (0,5°)
async function bnetza(RC, maxMs = 240000) {
  const page = await get("https://www.bundesnetzagentur.de/ladeinfrastruktur", { type: "text" });
  let m = page.match(/href="([^"]*Ladesaeulenregister[^"]*\.csv[^"]*)"/i); if (!m) throw new Error("CSV-Link nicht gefunden");
  let url = decode(m[1]); if (!/^https?:/.test(url)) url = new URL(url, "https://www.bundesnetzagentur.de/").href;
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(Math.max(30000, Math.min(120000, maxMs))) }); if (!r.ok) throw new Error("CSV HTTP " + r.status);
  const buf = new Uint8Array(await r.arrayBuffer()); let txt = new TextDecoder("utf-8").decode(buf);
  if ((txt.match(/�/g) || []).length > 20) txt = new TextDecoder("windows-1252").decode(buf);
  const lines = txt.split(/\r?\n/); const hi = lines.findIndex(l => /Breitengrad/i.test(l)); if (hi < 0) throw new Error("Kopfzeile fehlt");
  const sep = (lines[hi].match(/;/g) || []).length >= (lines[hi].match(/,/g) || []).length ? ";" : ",";
  const split = l => { const o = []; let cur = "", q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (ch === sep && !q) { o.push(cur); cur = ""; } else cur += ch; } o.push(cur); return o.map(x => x.trim()); };
  const H = split(lines[hi]); const col = re => H.findIndex(h => re.test(h));
  const iLat = col(/^Breitengrad/i), iLon = col(/^L(ä|ae)ngengrad/i), iOp = col(/^Betreiber/i), iName = col(/Anzeigename/i), iStr = col(/^Stra(ß|ss)e/i), iNr = col(/^Hausnummer/i), iOrt = col(/^Ort$/i),
    iKw = col(/Nennleistung Ladeeinrichtung/i), iN = col(/Anzahl Ladepunkte/i), iStat = col(/^Status/i), iOh = col(/^(Ö|Oe)ffnungszeiten$/i), iLoc = col(/Standortbezeichnung/i);
  const iPlug = H.map((h, i) => /^Steckertypen/i.test(h) ? i : -1).filter(i => i >= 0);
  const num = v => parseFloat(String(v || "").replace(",", "."));
  const numLL = v => parseFloat(String(v || "").replace(",", "."));
  const P = Object.values(PLACES); const out = [];
  for (let k = hi + 1; k < lines.length; k++) { const l = lines[k]; if (!l) continue; const c = split(l);
    const lat = numLL(c[iLat]), lon = numLL(c[iLon]); if (!isFinite(lat) || !isFinite(lon)) continue;
    if (iStat >= 0 && c[iStat] && !/betrieb/i.test(c[iStat])) continue;
    const plugs = [...new Set(iPlug.flatMap(i => String(c[i] || "").split(/[,;]/).map(x => x.trim()).filter(Boolean)))];
    { const key = Math.floor(lat * 2) + "_" + Math.floor(lon * 2); (EVT[key] = EVT[key] || []).push([Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, iKw >= 0 ? num(c[iKw]) || 0 : 0, iN >= 0 ? parseInt(c[iN]) || 0 : 0, c[iOp] || "", [[c[iStr], c[iNr]].filter(Boolean).join(" "), c[iOrt]].filter(Boolean).join(", "), plugs.join("|"), (iName >= 0 && c[iName]) || (iLoc >= 0 && c[iLoc]) || "", iOh >= 0 ? c[iOh] || "" : ""]); }
    if (!P.some(p => distKm(p.lat, p.lon, lat, lon) <= RC)) continue;
    out.push({ lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, op: c[iOp] || "", name: (iName >= 0 && c[iName]) || (iLoc >= 0 && c[iLoc]) || "", addr: [[c[iStr], c[iNr]].filter(Boolean).join(" "), c[iOrt]].filter(Boolean).join(", "),
      kw: iKw >= 0 ? num(c[iKw]) || null : null, n: iN >= 0 ? parseInt(c[iN]) || null : null, plugs, oh: iOh >= 0 ? c[iOh] || "" : "" }); }
  if (!out.length) throw new Error("keine Einträge erkannt (Spalten: " + H.slice(0, 12).join("|") + ")");
  return out;
}
async function evWrite() {
  const keys = Object.keys(EVT); if (!keys.length) return;
  await fs.mkdir(path.join(OUT, "ev"), { recursive: true });
  for (const k of keys) await fs.writeFile(path.join(OUT, "ev", k + ".json"), JSON.stringify(EVT[k]));
  await fs.writeFile(path.join(OUT, "ev", "index.json"), JSON.stringify({ generated: new Date().toISOString(), keys, n: keys.reduce((t, k) => t + EVT[k].length, 0) }));
}
// Kacheln vom zuletzt veröffentlichten Stand übernehmen (Register wird nur 1× täglich neu geladen)
async function evCopy() {
  try { const idx = await get(LIVE + "ev/index.json", { ms: 20000 }); if (!idx || !Array.isArray(idx.keys)) return "ev: kein Index";
    await fs.mkdir(path.join(OUT, "ev"), { recursive: true }); await fs.writeFile(path.join(OUT, "ev", "index.json"), JSON.stringify(idx));
    let ok = 0; const q = [...idx.keys];
    await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) { const k = q.shift(); try { const d = await get(LIVE + "ev/" + k + ".json", { ms: 20000 }); await fs.writeFile(path.join(OUT, "ev", k + ".json"), JSON.stringify(d)); ok++; } catch {} } }));
    return "ev " + ok + "/" + idx.keys.length + " Kacheln";
  } catch (e) { return "ev: " + (e.message || e); } }
async function osmPoi() {
  try { const prev = await get(LIVE + "osm-poi.json", { ms: 20000 });
    if (prev && prev.data && prev.data.c && (prev.stale ? Date.now() - new Date(prev.staleAt || 0) < 6 * 3600e3 : Date.now() - new Date(prev.generated) < 20 * 3600e3) && Object.keys(PLACES).every(k => prev.data.places && prev.data.places[k])) { await fs.writeFile(path.join(OUT, "osm-poi.json"), JSON.stringify(prev)); let ev = await evCopy(); if (!/^ev \d+\/\d+/.test(ev) || /^ev 0\//.test(ev)) { try { await bnetza(15); await evWrite(); ev = "ev neu: " + Object.keys(EVT).length + " Kacheln"; } catch (e) { ev = "ev Fehler: " + (e.message || e); } } return "ok (vom " + prev.generated.slice(0, 16) + ", " + ev + ")"; } } catch {}
  const SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
  // Zeitbudget: höchstens 5 Minuten für die Neuabfrage, sonst bleibt der letzte Stand (sonst bricht der ganze Lauf nach 20 min ab)
  const DEADLINE = Date.now() + 5 * 60e3; const left = () => DEADLINE - Date.now();
  const op = async q => { let err; for (const u of SERVERS) { if (left() < 10000) throw err || new Error("Zeitbudget aufgebraucht"); try { const r = await fetch(u, { method: "POST", headers: { ...UA, "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(q), signal: AbortSignal.timeout(Math.min(75000, left())) });
    if (!r.ok) throw new Error("HTTP " + r.status); const d = JSON.parse(await r.text()); if (!Array.isArray(d.elements)) throw new Error("Format"); return d.elements; } catch (e) { err = e; await sleep(2000); } } throw err; };
  const keepC = k => /^(name|operator|network|brand|addr:(street|housenumber|city)|capacity|fee|opening_hours|amenity)$/.test(k) || /^socket:/.test(k) || /(^|:)output$/.test(k);
  const slim = (els, keep) => els.map(e => { const lat = e.lat ?? (e.center && e.center.lat), lon = e.lon ?? (e.center && e.center.lon); if (!isFinite(lat)) return null;
    const t = {}; for (const [k, v] of Object.entries(e.tags || {})) if (keep(k)) t[k] = v; return { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, tags: t }; }).filter(Boolean);
  const RC = 15; const out = { places: {}, c: [] }; const seenC = new Set();
  for (const [k, p] of Object.entries(PLACES)) {
    const c = await op('[out:json][timeout:120];nwr["amenity"="charging_station"](around:' + RC * 1000 + ',' + p.lat + ',' + p.lon + ');out center tags;'); await sleep(1500);
    for (const e of slim(c, keepC)) { const id = e.lat + "," + e.lon; if (!seenC.has(id)) { seenC.add(id); out.c.push(e); } }
    out.places[k] = { lat: p.lat, lon: p.lon, rc: RC };
  }
  try { if (left() < 60000) throw new Error("Zeitbudget aufgebraucht"); out.b = await bnetza(RC, left()); } catch (e) { out.b = []; out.bErr = String(e.message || e); }
  await write("osm-poi.json", out);
  if (Object.keys(EVT).length) await evWrite(); else await evCopy();
  return "ok (" + out.c.length + " Ladestationen OSM, " + out.b.length + " Ladeeinrichtungen BNetzA" + (out.bErr ? " – BNetzA: " + out.bErr : "") + ")";
}
/* 30.11.: Zeitgrenze – die tägliche OSM/BNetzA-Abfrage ließ den ganzen Lauf über 20 Min. laufen; dann Vortagesstand nehmen */
try { results["osm-poi.json"] = await Promise.race([osmPoi(), new Promise((_, rej) => setTimeout(() => rej(new Error("Zeitlimit 7 Min. – Vortagesstand")), 7 * 60e3))]); } catch (e) { results["osm-poi.json"] = "Fehler: " + (e.message || e);
  try { const prev = await get(LIVE + "osm-poi.json", { ms: 15000 }); if (!(prev.stale && Date.now() - new Date(prev.staleAt || 0) < 6 * 3600e3)) prev.staleAt = new Date().toISOString(); prev.stale = true; await fs.writeFile(path.join(OUT, "osm-poi.json"), JSON.stringify(prev)); } catch {}
  try { if (!Object.keys(EVT).length) { let ev = await evCopy();
      if (!/^ev \d+\/\d+/.test(ev) || /^ev 0\//.test(ev)) { try { await bnetza(15, 150000); await evWrite(); ev = "ev neu: " + Object.keys(EVT).length + " Kacheln"; } catch (e) { ev += ", BNetzA: " + (e.message || e); } }
      results["osm-poi.json"] += " – " + ev; } } catch {} }
console.log("::notice::OSM-Daten: " + results["osm-poi.json"]);
// ---------- Push-Benachrichtigung (ntfy) bei neuen Warnungen in den Lieblingsstädten ----------
async function pushAlarms() {
  const topic = process.env.NTFY_TOPIC; if (!topic) return "kein Thema";
  let prev = null; try { prev = (await get(LIVE + "push-state.json", { ms: 15000 })).data; } catch {}
  const sent = new Set((prev && prev.sent) || []); const now = [];const fresh = [];
  for (const [k, p] of Object.entries(PLACES)) {
    let nina = []; try { nina = JSON.parse(await fs.readFile(path.join(OUT, "nina-" + k + ".json"), "utf8")).data || []; } catch {}
    for (const a of nina) now.push({ id: "n:" + a.id, k, p, title: a.title || a.headline || "Warnung", text: a.text || "", sev: a.severity, src: "NINA" });
    try { const d = await get("https://api.brightsky.dev/alerts?lat=" + p.lat + "&lon=" + p.lon + "&tz=Europe/Berlin");
      for (const a of d.alerts || []) now.push({ id: "d:" + k + ":" + (a.alert_id || a.id) , k, p, title: a.headline_de || a.event_de, text: (a.description_de || "") + (a.expires ? " (bis " + new Date(a.expires).toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) + " Uhr)" : ""), sev: a.severity, src: "DWD" }); } catch { for (const a of NINA_DWD[p.ars] || []) now.push({ id: "n:" + a.id, k, p, title: a.title || "Wetterwarnung", text: a.title || "", sev: a.severity, src: "DWD (über NINA, Bright Sky gestört)" }); }
  }
  for (const w of now) if (!sent.has(w.id)) fresh.push(w);
  if (prev) for (const w of fresh.slice(0, 8)) {
    const sev = String(w.sev || "").toLowerCase();
    try { await fetch("https://ntfy.sh/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      topic, title: "⚠ " + w.p.name + ": " + w.title, message: (w.text || w.title).slice(0, 600) + "\n– " + w.src,
      priority: sev === "extreme" ? 5 : sev === "severe" ? 4 : 3, tags: ["warning"],
      click: "https://thhussmann.github.io/Lagebild-D-sseldorf-/?ort=" + (w.k === "dus" ? "duesseldorf" : w.k) + "#warnungen" }) }); } catch (e) { console.log("::notice::Push fehlgeschlagen: " + e.message); }
  }
  else await fetch("https://ntfy.sh/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic, title: "Lagebild: Push eingerichtet", message: "Ab jetzt kommt hier eine Nachricht, sobald für Düsseldorf, Datteln, Alpen-Menzelen oder Salzhausen eine neue Warnung erscheint.", tags: ["white_check_mark"], click: "https://thhussmann.github.io/Lagebild-D-sseldorf-/" }) }).catch(() => {});
  await write("push-state.json", { sent: now.map(w => w.id) });
  console.log("::notice::Push: " + now.length + " aktive Warnungen, " + (prev ? fresh.length : 0) + " neu gemeldet");
  return "ok";
}
try { results["push"] = await pushAlarms(); } catch (e) { results["push"] = "Fehler: " + e.message; }
// ---------- 18.12.: Kalender-Alarm – kam vom iPhone seit über 4 Stunden keine Sendung, einmal per Push melden ----------
// Der Kalender-Kanal steht nur im GitHub-Secret CAL_TOPIC (das Repo ist öffentlich, der Kanal enthält Termine).
async function calAlarm() {
  const cal = process.env.CAL_TOPIC, topic = process.env.NTFY_TOPIC; if (!cal || !topic) return "ok (nicht eingerichtet)";
  const txt = await get("https://ntfy.sh/" + encodeURIComponent(cal) + "/json?poll=1&since=12h", { type: "text", ms: 20000 });
  let last = 0; for (const l of txt.split("\n")) { try { const m = JSON.parse(l); if (m.event === "message" && !/^X\|merged/.test(m.message || "")) last = Math.max(last, m.time * 1000); } catch {} }
  let st = {}; try { st = (await get(LIVE + "cal-alarm.json", { ms: 15000 })).data || {}; } catch {}
  const h = +new Date().toLocaleString("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hour12: false });
  const age = last ? Date.now() - last : Infinity, night = h < 6;
  if (age > 4 * 3600e3 && !night && !(st.alarmFor && st.alarmFor === last)) {
    const seit = last ? new Date(last).toLocaleString("de-DE", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", minute: "2-digit" }) + " Uhr" : "über 12 Stunden";
    await fetch("https://ntfy.sh/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic, title: "Lagebild: Kalender kommt nicht mehr an",
      message: "Letzte Sendung vom iPhone: " + seit + ". Bitte den Kurzbefehl „Kalender Dashboard“ einmal starten und die Automation „Kalender automatisch“ prüfen.", priority: 4, tags: ["calendar"],
      click: "shortcuts://run-shortcut?name=Kalender%20Dashboard" }) });
    st = { alarmFor: last, at: new Date().toISOString() };
  }
  await write("cal-alarm.json", { ...st, last: last ? new Date(last).toISOString() : null });
  return age > 4 * 3600e3 ? (night ? "ok (alt, nachts still)" : "ok (Alarm gesendet)") : "ok";
}
try { results["cal-alarm"] = await calAlarm(); } catch (e) { results["cal-alarm"] = "Fehler: " + (e.message || e); }
console.log("::notice::Kalender-Alarm: " + results["cal-alarm"] + " · VRR direkt " + VRR_STATS.direkt + ", über Vermittler " + VRR_STATS.vermittler + (Object.keys(VIA_STATS).length ? " · " + Object.entries(VIA_STATS).map(([k, v]) => k + ": " + v).join(", ") : ""));
console.log("::notice::Push-Ergebnis: " + results["push"] + " (Thema " + (process.env.NTFY_TOPIC ? "gesetzt" : "fehlt") + ")");
await write("status.json", results);
console.log(JSON.stringify(results, null, 1));
/* fertig – noch laufende Hintergrundabfragen (z. B. nach Zeitlimit) nicht abwarten */
setTimeout(() => process.exit(0), 3000);

// ---------- Düsseldorfer Spielstätten: Programm direkt aus den Webseiten ----------
// Je Seite: schema.org (JSON-LD und Microdata), D.LIVE-Eventlinks (…/event/name-TT-MM-JJJJ), zakk-Liste, Capitol-Kacheln.
async function eventsDus() {
  const V = [
    ["Opernhaus", "Oper", [0, 1, 2].map(i => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + i); return "https://www.operamrhein.de/spielplan/kalender/" + d.toISOString().slice(0, 7) + "/"; }), "oper"],
    ["Schauspielhaus", "Theater", ["https://www.dhaus.de/programm/spielplan/", "https://www.dhaus.de/"]],
    ["Tonhalle", "Konzert", ["https://www.tonhalle.de/"]],
    ["Capitol Theater", "Show", ["https://www.capitol-theater.de/"]],
    ["Merkur Spiel-Arena", "Arena", ["https://www.merkur-spiel-arena.de/"]],
    ["PSD Bank Dome", "Arena", ["https://www.psd-bank-dome.de/"]],
    ["Mitsubishi Electric Halle", "Konzert", ["https://www.mitsubishi-electric-halle.de/"]],
    ["Castello", "Show", ["https://www.castello-duesseldorf.de/"]],
    ["zakk", "Club", ["https://www.zakk.de/programm"]],
    ["Savoy Theater", "Show", ["https://www.savoy-theater.de/"]],
    ["Stahlwerk", "Club", ["https://www.stahlwerk.de/"]],
  ];
  const H = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", "Accept-Language": "de-DE,de;q=0.9", Accept: "text/html" };
  const now = Date.now(), until = now + 120 * 864e5;
  const ok = r => r.name && r.start && !isNaN(new Date(r.start)) && new Date(r.start).getTime() >= now - 4 * 3600e3 && new Date(r.start).getTime() <= until;
  const abs = (u, base) => { try { return new URL(u, base).href; } catch { return base; } };
  const ymd = (d, m, y) => (y.length === 2 ? "20" + y : y) + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0");
  const parsers = [
    (html, base, venue) => { const evs = []; const flat = x => { if (!x || typeof x !== "object") return; if (Array.isArray(x)) return x.forEach(flat);
        if (/Event/i.test([].concat(x["@type"] || []).join(",")) && x.startDate) evs.push({ name: strip(String(x.name || "")), start: x.startDate, url: x.url || base });
        for (const k of ["@graph", "itemListElement", "item", "subEvent", "event", "events"]) if (x[k]) flat(x[k]); };
      for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { flat(JSON.parse(m[1].trim())); } catch {} } return evs; },
    (html, base) => { const evs = []; const parts = html.split(/itemtype=["']https?:\/\/schema\.org\/(?:\w*Event)["']/i).slice(1);
      for (const p of parts) { const chunk = p.slice(0, 6000); const sd = (chunk.match(/itemprop=["']startDate["'][^>]*content=["']([^"']+)/i) || chunk.match(/content=["']([^"']+)["'][^>]*itemprop=["']startDate/i) || [])[1];
        let nm = (chunk.match(/itemprop=["']name["'][^>]*content=["']([^"']+)/i) || [])[1] || (chunk.match(/itemprop=["']name["'][^>]*>([\s\S]*?)<\//i) || [])[1] || "";
        nm = strip(nm); const VN = /schauspielhaus|opernhaus|tonhalle|deutsche oper|oper am rhein|theater duisburg|^d[üu]sseldorf$/i; if (VN.test(nm) && nm.length < 45) { const n2 = [...chunk.matchAll(/itemprop=["']name["'][^>]*>([\s\S]*?)<\//gi), ...chunk.matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/gi)].map(x => strip(x[1])).find(x => x && x.length > 2 && !VN.test(x)); if (n2) nm = n2; }
        if (/Duisburg/.test(chunk.slice(0, 1500)) && !/D[üu]sseldorf/.test(chunk.slice(0, 1500))) continue;
        const ur = (chunk.match(/itemprop=["']url["'][^>]*(?:href|content)=["']([^"']+)/i) || chunk.match(/<a [^>]*href=["']([^"'#]+)["']/i) || [])[1];
        if (sd && nm) evs.push({ name: nm, start: sd, url: abs(ur || base, base) }); } return evs; },
    (html, base) => { const evs = []; const seen = new Set();
      for (const m of html.matchAll(/<a [^>]*href=["']([^"']*\/event\/([a-z0-9-]+?)-(\d{2})-(\d{2})-(\d{4}))["'][^>]*>([\s\S]*?)<\/a>/gi)) { const key = m[1]; if (seen.has(key)) continue; seen.add(key);
        const txt = strip(m[6]); const ctx = html.slice(Math.max(0, m.index - 1500), m.index); const h = [...ctx.matchAll(/class="header[^"]*"[^>]*>([\s\S]*?)<\/p>/g)].pop();
        let nm = h ? strip(h[1]).replace(/\s*\|.*$/, "") : ""; if (!nm || nm.length < 3) nm = txt && !/mehr erfahren|tickets|details/i.test(txt) ? txt : m[2].replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
        evs.push({ name: nm, start: ymd(m[3], m[4], m[5]), url: abs(m[1], base), allDay: true }); } return evs; },
    (html, base) => { const evs = []; for (const m of html.matchAll(/<li class="single-ticket[^"]*" data-value="(\d{2})\.(\d{2})\.(\d{4})">([\s\S]*?)<\/li>\s*(?=<li|<\/ul)/g)) {
        const b = m[4]; const a = b.match(/<h2><a href="([^"]+)">([\s\S]*?)<\/a><\/h2>/); if (!a) continue; const tm = (b.match(/(\d{1,2}):(\d{2})\s*Uhr/) || b.match(/\b(\d{1,2}):(\d{2})\b/) || []);
        evs.push({ name: strip(a[2]), start: ymd(m[1], m[2], m[3]) + (tm[1] ? "T" + tm[1].padStart(2, "0") + ":" + tm[2] + ":00" : ""), url: abs(a[1], base), allDay: !tm[1] }); } return evs; },
    (html, base) => { const evs = []; for (const m of html.matchAll(/<a href="(\/?veranstaltung\/[^"#]+)[^"]*">[\s\S]{0,1500}?text-transform:uppercase;">([\s\S]*?)<\/span>([\s\S]{0,600}?)<\/p>/g)) {
        for (const d of m[3].matchAll(/(\d{2})\.(\d{2})\.(\d{2,4})/g)) evs.push({ name: strip(m[2]), start: ymd(d[1], d[2], d[3]), url: abs(m[1], base), allDay: true }); } return evs; }
  ];
  const out = [];
  const oper = (html, base) => { const evs = [];
    for (const b of html.split('class="performance__col performance__col--date"').slice(1)) { const c = b.slice(0, 5000);
      const sd = (c.match(/itemprop="startDate" content="([^"]+)"/) || [])[1]; const loc = strip((c.match(/class="performance__location[^"]*">([\s\S]*?)<\/div>/) || [])[1] || "");
      const ti = strip((c.match(/class="performance__title"[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || ""); const href = (c.match(/<a href="([^"]+)" class="performance__link"/) || [])[1];
      const cat = strip((c.match(/class="performance__category">([\s\S]*?)<\/span>/) || [])[1] || "");
      if (!sd || !ti || /duisburg/i.test(loc)) continue; evs.push({ name: ti, start: sd, url: abs(href || base, base), place: loc, cat }); } return evs; };
  const timeHead = (html, base) => { const evs = [];
    for (const m of html.matchAll(/<time[^>]*datetime="(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?[^"]*"[\s\S]{0,800}?<h[2-4][^>]*>\s*<a [^>]*?(?:title="([^"]*)")?[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      const nm = strip(m[3] || m[5]); if (nm) evs.push({ name: nm, start: m[1] + (m[2] ? "T" + m[2] + ":00" : ""), url: abs(m[4], base), allDay: !m[2] }); } return evs; };
  parsers.push(timeHead);
  await Promise.all(V.map(async ([venue, kind, urls, only]) => {
    for (const u of urls) {
      try { const html = await get(u, { type: "text", headers: H, ms: 25000 }); let rows = [];
        for (const p of (only === "oper" ? [oper] : parsers)) { try { rows.push(...p(html, u, venue).filter(ok)); } catch {} }
        console.log("::notice::Spielstätte " + venue + " " + u + ": " + rows.length + " Termine" + (rows[0] ? " z. B. " + rows[0].start + " " + rows[0].name : ""));
        if (rows.length) { out.push(...rows.map(r => ({ ...r, venue, kind: r.cat || kind }))); if (only !== "oper") break; }
      } catch (e) { console.log("::notice::Spielstätte " + venue + " " + u + ": " + (e.message || e)); }
    }
  }));
  // ---- Sport: Heimspiele DEG (DEL2, PSD Bank Dome) und Fortuna (OpenLigaDB, Merkur Spiel-Arena) ----
  try { const html = await get("https://www.del-2.org/spielplan/", { type: "text", headers: H, ms: 30000 }); const seenG = new Set(); const y0 = new Date().getFullYear(), m0 = new Date().getMonth() + 1;
    for (const m of html.matchAll(/href="(\/spiel\/dusseldorfer-eg-vs-([a-z0-9-]+)_(\d+))"([\s\S]{0,2500})/g)) { if (seenG.has(m[3])) continue;
      const w = m[4]; const al = (w.match(/^[^>]*aria-label="([^"]+)"/) || [])[1] || ""; const src = al || strip(w.slice(0, 2500));
      let d = src.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})?/), t = src.match(/(\d{1,2}):(\d{2})\s*Uhr/), day;
      if (/Heute/.test(al)) day = new Date(); else if (/Morgen/.test(al)) day = new Date(Date.now() + 864e5);
      let ds; if (day) ds = day.toISOString().slice(0, 10); else if (d) { const mo = +d[2]; const yy = d[3] ? (d[3].length === 2 ? 2000 + +d[3] : +d[3]) : (mo < m0 - 2 ? y0 + 1 : y0); ds = yy + "-" + String(mo).padStart(2, "0") + "-" + String(+d[1]).padStart(2, "0"); } else continue;
      const opp = (al.match(/ - zu - ([^,]+),/) || [])[1] || m[2].replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
      const ims = [...w.slice(0, 2500).matchAll(/<img src="(https:\/\/assets\.holema\.de\/[^"]+)"/g)].map(x => x[1]);
      seenG.add(m[3]); out.push({ team: "deg", icon: "https://assets.holema.de/core/image/G43DSMS7GUYF6X3BGAYTMMJY", icon2: ims[1] || "", name: "DEG – " + opp.trim(), start: ds + (t ? "T" + t[1].padStart(2, "0") + ":" + t[2] + ":00" : ""), allDay: !t, url: "https://www.del-2.org" + m[1], venue: "PSD Bank Dome", kind: "Eishockey" }); }
    // genaue Gegner-Namen und Bully-Zeiten von den Spielseiten (Titel „Düsseldorfer EG vs. X - TT.MM.JJ HH:MM Uhr“)
    const today = new Date(Date.now() - 864e5).toISOString().slice(0, 10); const dq = out.filter(r => r.kind === "Eishockey" && r.start.slice(0, 10) >= today); let dn = 0;
    await Promise.all(Array.from({ length: 4 }, async () => { while (dq.length) { const r = dq.shift(); try { const h = await get(r.url, { type: "text", headers: H, ms: 15000 });
      const t = strip((h.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || ""); const m = t.match(/vs\.\s+(.+?)\s+-\s+(\d{2})\.(\d{2})\.(\d{2})\s+(\d{1,2}):(\d{2})/);
      if (m) { r.name = "DEG – " + m[1]; r.start = "20" + m[4] + "-" + m[3] + "-" + m[2] + "T" + m[5].padStart(2, "0") + ":" + m[6] + ":00"; r.allDay = false; dn++; } } catch {} } }));
    for (let i = out.length - 1; i >= 0; i--) if (out[i].kind === "Eishockey" && out[i].start.slice(0, 10) < today) out.splice(i, 1);
    console.log("::notice::Spielstätte DEG (DEL2): " + seenG.size + " Heimspiele, " + dn + " kommende mit Zeit");
  } catch (e) { console.log("::notice::Spielstätte DEG: " + e.message); }
  try { let ms = [];
    for (const u of ["https://api.openligadb.de/getmatchesbyteam/Fortuna%20D%C3%BCsseldorf/0/30"]) { try { ms = await get(u, { ms: 20000 }); if (Array.isArray(ms) && ms.length) break; } catch (e) { console.log("::notice::Fortuna " + u + ": " + e.message); } }
    let n = 0; for (const m of ms || []) { const h = (m.team1 && m.team1.teamName) || ""; if (!/^Fortuna D(ü|ue)sseldorf$/i.test(h.trim())) continue; const g = (m.team2 && m.team2.teamName) || "";
      const st = m.matchDateTime || ""; if (!st) continue; n++; out.push({ team: "f95", icon: m.team1.teamIconUrl || "", icon2: (m.team2 && m.team2.teamIconUrl) || "", league: (m.leagueName || ""), name: "Fortuna Düsseldorf – " + g, start: st.slice(0, 19), url: "https://www.f95.de/", venue: "Merkur Spiel-Arena", kind: "Fußball" }); }
    console.log("::notice::Spielstätte Fortuna (OpenLigaDB): " + n + " Heimspiele von " + (ms || []).length);
  } catch (e) { console.log("::notice::Spielstätte Fortuna: " + e.message); }
  // ---- fehlende Anfangszeiten von den Detailseiten holen (mit Zwischenspeicher aus dem letzten Lauf) ----
  const prev = new Map(); try { ((await get(LIVE + "events-dus.json", { ms: 15000 })).data || []).forEach(r => { if (r.url && /T\d\d:\d\d/.test(r.start)) prev.set(r.url + "|" + r.start.slice(0, 10), r.start); }); } catch {}
  const need = out.filter(r => !/T\d\d:\d\d/.test(r.start) && r.url && /^https?:/.test(r.url));
  let hit = 0, fetched = 0; const q = need.slice(0, 260);
  const timeOf = html => { const c = html.replace(/\s+/g, " ");
    let m = c.match(/Einlass:<br>\s*Beginn:<br><\/div><div[^>]*>\s*\d{1,2}:\d{2}<br>\s*(\d{1,2}):(\d{2})/) || c.match(/Beginn:?\s*(?:<[^>]+>\s*)*(\d{1,2})[:.](\d{2})/i) || c.match(/event-time">\s*(\d{1,2})(?:[:.](\d{2}))?\s*Uhr/) || c.match(/Beginn[^0-9<]{0,12}(\d{1,2})(?:[:.](\d{2}))?\s*Uhr/i);
    return m ? String(+m[1]).padStart(2, "0") + ":" + (m[2] || "00") : null; };
  await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) { const r = q.shift(); const k = r.url + "|" + r.start.slice(0, 10);
    if (prev.has(k)) { r.start = prev.get(k); r.allDay = false; hit++; continue; }
    try { fetched++; const t = timeOf(await get(r.url, { type: "text", headers: H, ms: 15000 })); if (t && +t.slice(0, 2) < 24) { r.start = r.start.slice(0, 10) + "T" + t + ":00"; r.allDay = false; hit++; } } catch {} } }));
  console.log("::notice::Anfangszeiten ergänzt: " + hit + " von " + need.length + " (" + fetched + " Seiten geladen)");
  const seen = new Set();
  return out.filter(r => { const k = r.venue + "|" + r.name.toLowerCase().slice(0, 40) + "|" + r.start.slice(0, 10); if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => a.start.localeCompare(b.start));
}
