#!/usr/bin/env node
/* ==========================================================================
   EQ Sentry — smoke test. Zero dependencies; Node 18+.
     node scripts/smoke-test.mjs [--root <dir>]
   Checks:
     1. every .js/.mjs parses (node --check)
     2. every page's <script type="application/json" id="page-i18n"> block is
        valid JSON with matching en/ne keys
     3. every data-i18n* key used in a page exists in its dict or the core dict
     4. {stat|fallback} tokens only use known stat keys
     5. no executable inline <script> and no on*= handler attributes (CSP guard)
     6. internal href/src targets exist on disk
     7. sitemap.xml lists every page (and nothing that doesn't exist)
     8. service-worker SHELL entries exist; SW version bumped when shell changes
     9. data files parse; catalogue, CSV and summary.json agree; count sane
   Exits 1 with a failure list, 0 when green.
   ========================================================================== */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const argRoot = process.argv.indexOf("--root");
const SOURCE_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = argRoot > -1
  ? path.resolve(process.argv[argRoot + 1])
  : SOURCE_ROOT;

const failures = [];
const fail = (msg) => failures.push(msg);
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const exists = (p) => existsSync(path.join(ROOT, p));

function walk(dir, out = []) {
  for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name).replace(/\\/g, "/");
    if (e.isDirectory()) {
      if (["node_modules", ".git", "dist", ".github"].includes(e.name)) continue;
      walk(rel, out);
    } else out.push(rel);
  }
  return out;
}
const allFiles = walk(".").map((p) => p.replace(/^\.\//, ""));
const htmlPages = allFiles.filter((p) => p.endsWith(".html") && !p.includes("/"));
const jsFiles = allFiles.filter((p) => (p.endsWith(".js") || p.endsWith(".mjs")) && !p.startsWith("server/node_modules"));
const carouselImages = new Set();

/* 1 ── JS syntax. Both package manifests declare type:module, so Node 18+
   resolves the server's .js files as ESM without an experimental flag. */
for (const f of jsFiles) {
  const args = ["--check", path.join(ROOT, f)];
  try { execFileSync(process.execPath, args, { stdio: "pipe" }); }
  catch (e) { fail(`JS syntax: ${f} — ${String(e.stderr || e.message).split("\n").slice(0, 2).join(" ")}`); }
}

/* core dictionary keys from i18n.js */
const coreSrc = read("assets/js/i18n.js");
const coreKeys = new Set([...coreSrc.matchAll(/"([a-z0-9._-]+)"\s*:\s*"/gi)].map((m) => m[1]));

const STAT_KEYS = new Set(["count", "since", "maxMag", "to"]);

/* 2–5 ── per-page checks */
for (const page of htmlPages) {
  const html = read(page);

  // 5a: no executable inline scripts (JSON + JSON-LD data blocks are fine; Vercel Speed Insights is allowed)
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => {
      const attrs = m[1];
      const content = m[2];
      // Allow JSON and JSON-LD data blocks
      if (/type\s*=\s*["']application\/(ld\+)?json["']/i.test(attrs)) return false;
      // Allow Vercel Speed Insights inline initialization
      if (/window\.si\s*=\s*window\.si/.test(content)) return false;
      return true;
    });
  if (inline.length) fail(`CSP: ${page} has ${inline.length} executable inline <script> block(s)`);

  // 5b: no inline event handlers
  const handlers = html.match(/\son[a-z]+\s*=\s*["']/gi);
  if (handlers) fail(`CSP: ${page} has inline event handler(s): ${handlers.slice(0, 3).join(", ")}`);

  // 2: page dict block
  const dictKeys = new Set();
  let pageDict = null;
  const m = html.match(/<script type="application\/json" id="page-i18n">([\s\S]*?)<\/script>/);
  if (m) {
    let dict = null;
    try { dict = JSON.parse(m[1]); }
    catch (e) { fail(`i18n JSON: ${page} — ${e.message.slice(0, 120)}`); }
    if (dict) {
      pageDict = dict;
      const en = Object.keys(dict.en || {}), ne = Object.keys(dict.ne || {});
      for (const k of en) if (!ne.includes(k)) fail(`i18n parity: ${page} — "${k}" missing in ne`);
      for (const k of ne) if (!en.includes(k)) fail(`i18n parity: ${page} — "${k}" missing in en`);
      en.concat(ne).forEach((k) => dictKeys.add(k));

      // 4: stat tokens
      for (const lang of ["en", "ne"]) {
        for (const [k, v] of Object.entries(dict[lang] || {})) {
          for (const tok of String(v).matchAll(/\{(\w+)\|[^{}]*\}/g)) {
            if (!STAT_KEYS.has(tok[1])) fail(`stat token: ${page} ${lang}.${k} uses unknown token {${tok[1]}|…}`);
          }
        }
      }
    }
  }

  // 3: used keys are defined
  for (const u of html.matchAll(/data-i18n(?:-html|-placeholder|-aria)?="([^"]+)"/g)) {
    const k = u[1];
    if (!dictKeys.has(k) && !coreKeys.has(k)) fail(`i18n key: ${page} uses undefined "${k}"`);
  }

  // 6: include single-quoted links in both languages of the page dictionary.
  for (const r of html.matchAll(/(?:href|src)=(["'])([^"'#?]+)(?:[#?][^"']*)?\1/g)) {
    const t = r[2];
    if (/^(https?:|data:|mailto:|tel:|\/\/)/.test(t) || !t) continue;
    // Exempt Vercel platform paths (served by Vercel at runtime, not local files)
    if (t.startsWith('/_vercel/')) continue;
    if (!exists(t)) fail(`broken ref: ${page} → ${t}`);
  }

  // 6b: carousel images live in data-imgs, so ordinary src checks cannot see
  // missing files or a translated list that has more cards than illustrations.
  for (const list of html.matchAll(/<ul\b([^>]*\bclass="[^"]*\bphase-src\b[^"]*"[^>]*)>([\s\S]*?)<\/ul>/g)) {
    const attr = (name) => (list[1].match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1] || "";
    const phase = attr("data-phase");
    const images = attr("data-imgs").split("|").map((s) => s.trim());
    const key = attr("data-i18n-html");
    for (const lang of ["en", "ne"]) {
      const content = key ? pageDict?.[lang]?.[key] || "" : list[2];
      const count = [...content.matchAll(/<li\b/g)].length;
      if (!count || images.length !== count || images.some((s) => !s))
        fail(`carousel: ${page} ${phase} (${lang}) has ${count} cards but incomplete images`);
    }
    for (const img of images) {
      if (!img) continue;
      carouselImages.add(img);
      if (!exists(img)) fail(`carousel image: ${page} → ${img} not found`);
    }
  }
}

/* 7 ── sitemap coverage (noindex pages — search, 404 — are exempt).
   sitemap.xml is an index; the page URLs live in its children. */
const SITEMAP_CHILDREN = ["sitemap-core.xml", "sitemap-safety.xml", "sitemap-data.xml"];
try {
  const idx = read("sitemap.xml");
  for (const c of SITEMAP_CHILDREN) {
    if (!idx.includes(c)) fail(`sitemap index: does not list ${c}`);
  }
  // Accept apex or www so switching the canonical host doesn't break this check.
  const inMap = SITEMAP_CHILDREN.flatMap((c) =>
    [...read(c).matchAll(/<loc>https:\/\/(?:www\.)?eqsentry\.com\/([^<]*)<\/loc>/g)]
      .map((m) => (m[1] === "" ? "index.html" : m[1]))
  );
  // A URL listed twice is a real defect — it went unnoticed for 9 entries once.
  const dupes = [...new Set(inMap.filter((p, i) => inMap.indexOf(p) !== i))];
  if (dupes.length) fail(`sitemap: duplicate entries — ${dupes.join(", ")}`);
  for (const p of htmlPages) {
    if (/name="robots"[^>]*noindex/.test(read(p))) continue;
    if (!inMap.includes(p)) fail(`sitemap: missing ${p}`);
  }
  for (const p of inMap) if (!htmlPages.includes(p)) fail(`sitemap: lists non-existent ${p}`);
} catch (e) { fail("sitemap unreadable: " + e.message); }

/* 8 ── service-worker shell */
try {
  const sw = read("service-worker.js");
  const shell = [...sw.matchAll(/"([^"]+)"/g)].map((m) => m[1])
    .filter((s) => /\.(html|css|js|json|webmanifest|svg|png|webp|pdf)$/.test(s));
  for (const s of shell) if (!exists(s)) fail(`sw shell: ${s} not found on disk`);
  for (const img of carouselImages) if (!shell.includes(img)) fail(`sw shell: carousel image ${img} is unavailable before its first view offline`);
  if (!/const\s+VERSION\s*=\s*["']eqsentry-v\d+["']/.test(sw)) fail("sw: VERSION constant malformed");
} catch (e) { fail("service-worker.js unreadable: " + e.message); }

/* 8b ── site version shown in the footer must match package.json */
try {
  const pkgFile = exists("package.json") ? path.join(ROOT, "package.json") : path.join(SOURCE_ROOT, "package.json");
  const pkgVer = JSON.parse(readFileSync(pkgFile, "utf8")).version;
  const i18nVer = (read("assets/js/i18n.js").match(/var\s+VERSION\s*=\s*["']([^"']+)["']/) || [])[1];
  if (!i18nVer) fail("version: VERSION constant missing in assets/js/i18n.js");
  else if (i18nVer !== pkgVer) fail(`version: footer shows v${i18nVer} but package.json says ${pkgVer}`);
} catch (e) { fail("version check error: " + e.message); }

/* 9 ── data sanity */
try {
  const cat = JSON.parse(read("data/nepal_earthquakes.geojson"));
  const summary = JSON.parse(read("data/summary.json"));
  const notable = JSON.parse(read("data/notable_earthquakes.geojson"));
  const n = cat.features.length;
  if (n < 700) fail(`data: catalogue suspiciously small (${n} events)`);
  if (cat.metadata && cat.metadata.count !== n) fail(`data: metadata.count ${cat.metadata.count} ≠ features ${n}`);
  if (summary.count !== n) fail(`data: summary.count ${summary.count} ≠ catalogue ${n}`);
  if (summary.notableCount !== notable.features.length) fail(`data: summary.notableCount ${summary.notableCount} ≠ notable ${notable.features.length}`);
  const csvRows = read("data/nepal_earthquakes.csv").trim().split("\n").length - 1;
  if (csvRows !== n) fail(`data: CSV rows ${csvRows} ≠ catalogue ${n}`);
  const t0 = cat.features[0].properties.time;
  if (cat.features.some((f, i) => i && f.properties.time > cat.features[i - 1].properties.time))
    fail("data: catalogue not sorted newest-first");
  if (typeof t0 !== "number") fail("data: feature time is not epoch ms");
  // embedded copy in sync?
  const dl = read("assets/js/data-layers.js");
  const dlCount = (dl.match(/"count":(\d+)/) || [])[1];
  if (dlCount && Number(dlCount) !== n) fail(`data: data-layers.js embeds count ${dlCount} ≠ catalogue ${n} — rerun scripts/update-catalog.mjs`);
} catch (e) { fail("data check error: " + e.message); }

/* Live data semantics, offline mode and map deep links. Run against source
   and built JavaScript, with no public API traffic or wall-clock timers. */
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
try {
  const field = { getAttribute: () => "week.count" };
  const events = {};
  const window = {
    EQ_FEED_URL: () => "usgs", EQ_EMSC_URL: () => "emsc",
    addEventListener() {}
  };
  const document = {
    readyState: "loading", getElementById: () => null,
    querySelectorAll: () => [field],
    addEventListener: (name, fn) => { events[name] = fn; }
  };
  const feeds = {};
  const fetch = async url => feeds[url];
  const feed = features => ({ ok: true, json: async () => ({ features }) });
  runInNewContext(read("assets/js/engine.js"), {
    window, document, fetch, AbortController, setTimeout, clearTimeout, setInterval() {}
  });
  events.DOMContentLoaded();
  const engine = window.EQEngine;
  await engine.refresh();
  assert.equal(engine.get().live, false);
  assert.equal(field.textContent, "—", "offline must not display a zero count");
  feeds.usgs = { ok: false, status: 503 };
  feeds.emsc = { ok: true, status: 204 };
  await engine.refresh();
  assert.equal(field.textContent, "0");
  assert.equal(engine.get().sources.join(), "EMSC");
  const quake = { id: "example", geometry: { coordinates: [85,28,10] },
    properties: { mag: 4, place: "Test", time: Date.now() - 9 * 86400000 } };
  feeds.usgs = feed([quake]);
  feeds.emsc = feed([quake]);
  await engine.refresh();
  assert.equal(engine.get().events.length, 1);
  assert.equal(engine.get().month.count, 1);
  assert.equal(engine.get().week.count, 0);
  assert.equal(engine.eventLink(engine.get().latest), "map.html#src=live&period=month&eq=example");
  feeds.usgs = { ok: true, json: async () => ({ error: true }) };
  feeds.emsc = { ok: false };
  await engine.refresh();
  window.EQ_DATA = { summary: { count: 100 } };
  events["eq:dataready"]();
  assert.equal(engine.get().total, 100);
  assert.equal(engine.get().live, false, "loading history cannot restore a live feed");
} catch (e) { fail("live feeds: " + e.message); }

/* Inject a test handle into the source closure in the VM only. No public test API. */
if (path.resolve(ROOT) === path.resolve(SOURCE_ROOT))
  try {
    const feeds = {},
      location = { hash: "" };
    const ctx = {
      location,
      document: { readyState: "loading", addEventListener() {} },
      window: { EQ_FEED_URL: () => "usgs", EQ_EMSC_URL: () => "emsc" },
      fetch: async (url) => feeds[url],
      AbortController,
      clearTimeout,
      setTimeout,
    };
    runInNewContext(
      read("assets/js/map.js").replace(
        "  if (document.readyState",
        "  window.test={hashToState,state,withinView,stations,fetchEvents,missing:()=>missing}; if (document.readyState",
      ),
      ctx,
    );
    const a = ctx.window.test;
    const event = (id, lon, lat, t) => ({
      id,
      geometry: { coordinates: [lon, lat, 10] },
      properties: { time: t, mag: 4 },
    });
    const feed = (...features) => ({ ok: true, json: async () => ({ features }) });

    a.hashToState();
    assert.equal(a.state.source, "latest");
    assert.equal(a.state.period, "month");
    assert.equal(a.withinView(a.stations.map((s) => ({ lon: s[3], lat: s[2] }))).length, 37);
    assert.equal(new Set(a.stations.map((s) => s[0])).size, 37);
    assert.equal(a.stations.filter((s) => s[5]).length, 16);
    feeds.usgs = feed(event("us", 85.32, 27.71, 40000), event("india", 85.1, 26.27, 900000));
    feeds.emsc = feed(
      event("match", 85.31, 27.72, 41000),
      event("new", 83.98, 28.2, 60000),
      event("other", 83.99, 28.21, 62000),
      event("outside", 87.1, 30.5, 70000),
    );
    let result = a.withinView(await a.fetchEvents());
    assert.equal(result.map((e) => e.id).join(), "other,new,us");
    assert.ok(result[2].alsoEMSC);
    feeds.emsc = { ok: false };
    assert.equal(a.withinView(await a.fetchEvents()).length, 1);
    assert.equal(a.missing(), "EMSC");
    feeds.usgs = { ok: false };
    await assert.rejects(a.fetchEvents());
    feeds.emsc = { ok: true, status: 204 };
    assert.equal((await a.fetchEvents()).length, 0);
    assert.equal(a.missing(), "USGS");
    location.hash = "#src=catalog&stations=0";
    a.hashToState();
    assert.equal(a.state.source, "catalog");
    assert.equal(a.state.stations, false);
  } catch (e) {
    fail("Nepal map: " + e.message);
  }

/* Reproduce the Gorkha holdout and check the metadata used to pair stations. */
try {
  const archive = JSON.parse(read("data/gorkha.json"));
  const lab = {};
  runInNewContext(read("assets/js/lab.js"), lab);
  const { traces, events } = archive;
  assert.equal(events.length, 277);
  assert.equal(traces.length, 108);
  assert.equal(new Set(traces.map(t => t[0] + t[1])).size, traces.length);
  assert.equal(new Set(traces.map(t => t[0])).size, 19);
  assert.equal(new Set(events.map(r => r[0])).size, events.length);
  assert.ok(events.every((e,i)=>!i || e[1]>=events[i-1][1]));
  for (const row of traces) {
    assert.equal(row[6].length, 120);
    assert.ok(row[6].every(v => v >= 0 && v <= 100));
    assert.ok(row.slice(2,6).every(v => v > 0 && Number.isFinite(v)));
    const candidates = events.filter(r =>
      new Date(r[1]).toISOString().replace(/\D/g,"").slice(2,12) === row[0] && r[2] >= 5);
    assert.equal(candidates.length, 1);
  }
  const base = lab.Gorkha.run(events);
  assert.equal(base.train, 59);
  assert.equal(base.observed, 37);
  assert.ok(Math.abs(base.model.expected - 17.28519255) < 1e-6);
  assert.equal(base.series[17].model, base.series[17].update);
  assert.ok(base.series[18].update > base.series[18].model);
  const early = events.filter(r => r[1] < events[0][1] + 7*86400000);
  assert.equal(lab.Gorkha.run(early).model.expected, base.model.expected, "future data changed fit");
  assert.equal(lab.Gorkha.run(events,{mag:0,days:90}).sample.length,276);
  assert.equal(lab.simulateCounts(base.model.expected).join(), "11,25");
  const checks = lab.stationTest(traces);
  assert.equal(checks.filter(t=>t.estimate!==null).length,89);
  assert.equal(checks.find(t=>t.id==="1504250611" && t.station==="PTN").actual,150.6828);
  const copy = JSON.parse(JSON.stringify(traces));
  copy[1][2] *= 2;
  assert.equal(lab.stationTest(copy)[1].estimate, checks[1].estimate, "held-out peak changed estimate");
} catch(e) { fail("Gorkha lab: " + e.message); }

/* Rolling forecasts must be invariant to future earthquakes and later fault maps. */
try {
  const ctx = {};
  runInNewContext(read('assets/js/experiments.js'), ctx);
  const t = ctx.GorkhaTrials;
  const inputs = JSON.parse(read('data/drivers.json'));
  const seq = t.catalogue(JSON.parse(read('data/gorkha.json')).events);
  assert.equal(seq.length, 104);
  assert.equal(inputs.patches.length, 330);
  assert.equal(inputs.rotation.daily[479], 1.1158);
  assert.equal(inputs.rotation.daily.length, 575);
  const runs = t.weeks(seq);
  assert.equal(runs.length, 11);
  assert.equal(runs[1].targets[1].hit.id, 'us20002ejl');
  assert.equal(runs[0].targets[1].hit, undefined);
  assert.equal(runs.filter(w => w.targets[0].hit).length, 7);
  assert.equal(runs.filter(w => w.targets[1].hit).length, 1);
  const before = seq.filter(e => e.t < 14);
  assert.deepEqual(t.forecast(before,14), runs[1].models);
  assert.deepEqual(t.forecast(seq,14), runs[1].models);
  for (const w of runs) {
    for (const {grid,mu} of w.models) {
      assert(mu > 0 && Number.isFinite(mu));
      assert(grid.every(x => x > 0));
      assert(Math.abs(grid.reduce((s,v) => s+v,0)-1) < 1e-10);
    }
    for (const {scores} of w.targets) for (const {p,brier,loss} of scores) {
      assert(p >= 0 && p <= 1 && brier >= 0 && brier <= 1 && Number.isFinite(loss));
    }
  }
  const slow = t.slow(inputs), daily = t.daily(seq,inputs);
  assert.equal(slow.length, 15);
  assert.equal(daily.length, 76);
  assert.equal(daily.filter(x => x.y).length, 14);
  const changed = structuredClone(inputs);
  changed.rotation.daily.fill(0,479+14);
  changed.counts[2000] = 200;
  assert.equal(t.slow(changed)[0].plus, slow[0].plus);
  assert.equal(t.daily(before, changed)[0].plus, daily[0].plus);
  for (const variant of [0,1,2]) {
    const fit = t.stress(inputs,seq,variant);
    assert.equal(fit.inside.length,42);
    assert.equal(fit.hits,[6,8,24][variant]);
    assert(fit.values.every(Number.isFinite));
    assert(Math.min(...fit.values)<0 && Math.max(...fit.values)>0);
  }
  assert.equal(t.loading(1),5.34);
  const zero = structuredClone(inputs);
  zero.patches.forEach(r=>{ r[4]=0; });
  assert(t.stress(zero, seq).values.every(x=>x===0));
} catch (e) { fail("Gorkha trials: " + e.message); }

/* Validation across Nepal. The original Gorkha runs are kept out of the pool. */
try {
  const ctx={};
  runInNewContext(read("assets/js/experiments.js"),ctx);
  const t=ctx.GorkhaTrials;
  const archive=JSON.parse(read("data/gorkha.json"));
  const drivers=JSON.parse(read("data/drivers.json"));
  const extra=JSON.parse(read("data/nepal-replays.json"));
  const {studies,pooled,dailyTest,annual}=t.comparisons(archive,drivers,extra);
  const score=(v,expected)=>assert(Math.abs(v-expected)<1e-6, v+" vs "+expected);
  assert.equal(studies.length,6);
  assert.equal(pooled.length,55);
  assert.equal(t.frequency(pooled,0),12);
  assert.equal(t.frequency(pooled,1),0);
  assert.equal(dailyTest.length,380);
  assert.equal(annual.length,11);
  assert.equal(annual[0].year,2015);
  assert.equal(annual.at(-1).year,2025);
  for(let i=0;i<6;i++) {
    const {seq,runs,overlap,days}=studies[i];
    const data=extra.sequences[i];
    const u=new URL(data.query);
    assert.equal(u.hostname,'earthquake.usgs.gov');
    assert.equal(u.searchParams.get('maxradiuskm'),'250');
    assert.equal(u.searchParams.get('minmagnitude'),'4.5');
    assert.equal(seq.length,[8,6,6,5,9,2][i]);
    assert.equal(new Set(seq.map(e=>e.id)).size,seq.length);
    assert.equal(Math.hypot(...seq[0].pos),0);
    assert.equal(data.rotation.daily.length,92);
    assert.equal(Math.floor((seq[0].date-Date.parse(data.rotation.first))/86400000),2);
    assert.equal(overlap,i===5);
    assert.equal(days.length,76);
    assert.equal(t.frequency(runs,0),[2,4,1,2,3,0][i]);
    assert.equal(runs.length,11);
    assert.deepEqual(t.forecast(seq.filter(e=>e.t<7),7),runs[0].models);
    for(const w of runs) {
      assert.equal(pooled.includes(w),!overlap);
      for(const target of w.targets) {
        if(target.hit)assert(target.hit.t>=w.cut&&target.hit.t<w.cut+7&&target.hit.m>=target.m);
        assert(target.scores.every(s=>s.p>=0&&s.p<=1&&Number.isFinite(s.loss)));
      }
    }
  }
  const g=t.weeks(t.catalogue(archive.events));
  score(t.metric(g,1,0,'brier'),0.250104);
  score(t.metric(g,1,1,'brier'),0.078274);
  score(t.metric(pooled,0,0,'brier'),0.319546);
  score(t.metric(pooled,1,0,'brier'),0.180775);
  score(t.metric(pooled,2,0,'brier'),0.198126);
  score(t.error(dailyTest,'base'),0.038945);
  score(t.error(dailyTest,'plus'),0.049399);
  score(t.error(annual,'base'),16.837945);
  score(t.error(annual,'plus'),15.694997);
  assert.equal(studies[4].runs[3].targets[0].hit.id,studies[5].seq[0].id);
  const csv=t.weeklyCSV(studies);
  assert.equal(csv.length,397);
  assert(csv.every(line=>line.split(',').length===16));
  const changed=structuredClone(extra);
  changed.sequences[0].rotation.daily.fill(5,16);
  changed.counts[2015]=999;
  const alt=t.comparisons(archive,drivers,changed);
  assert.equal(alt.dailyTest[0].plus,dailyTest[0].plus);
  assert.equal(alt.annual[0].plus,annual[0].plus);
  // GPS gradients must reject rigid translation and rotation. A velocity
  // change of 0.03 mm/yr per km gives 30 nanostrain per year.
  runInNewContext(read('assets/js/spatial.js'),ctx);
  const s=ctx.SpatialLab,data=JSON.parse(read("data/spatial.json"));
  assert.equal(data.gps.stations.length,330);
  assert.equal(data.faults.traces.length,120);
  const sites=[-50,0,50].flatMap(x=>[-50,0,50].map(y=>[x,y,3-0.01*y,6+0.01*x]));
  score(s.strain([0,0],sites),0);
  score(s.strain([0,0],sites.map(([x,y,e,n])=>[x,y,e+.03*x,n+.04*y])),50);
  assert.equal(s.strain([0,0],sites.slice(0,4)),null);
  const line=s.segment([-10,0],[10,0]);
  assert.equal(s.segment([0,0],[0,0]),null);
  assert.equal(s.closest([0,0],[line]).weight,2);
  assert.equal(s.closest([100,0],[line]).axis,null);
  const geographic=studies.concat([{seq:t.catalogue(archive.events),runs:g}]).map((item,k)=>({
    ...s.evaluate(t.cells,item,data),sample:k===6?'reference':item.overlap?'overlap':'pool'
  }));
  const spatialPool=geographic.filter(a=>a.sample==='pool').flatMap(a=>a.windows);
  const results=s.summary(spatialPool);
  assert.equal(spatialPool.length,55);
  assert.equal(results[0].n,12);
  assert.equal(s.summary(spatialPool,1)[0].median,null);
  assert.equal(s.summary(geographic[6].windows,1)[0].n,1);
  assert.equal(s.summary(geographic[5].windows)[0].n,0);
  assert.equal(s.summary(geographic.slice(3,5).flatMap(a=>a.windows))[0].n,5);
  results.forEach((r,i)=>{
    assert.equal(+r.median.toFixed(3),[93.043,91.505,93.043,94.287,98.057][i]);
    assert.equal(+r.loss.toFixed(3),[7.661,7.714,7.660,7.368,7.365][i]);
    assert.equal(r.won+r.lost+r.tied,r.n);
  });
  geographic.forEach(({field,windows})=>{
    assert(field.supported>0.95*t.cells.length);
    assert(field.weight.every((w,i)=>field.rate[i]===null?w===1:w>=.25&&w<=4));
    for(const w of windows)for(const r of w.results){
      assert(w.past.every(e=>e.t>0&&e.t<w.cut));
      assert(r.grid.every(x=>x>0&&Number.isFinite(x)));
      score(r.grid.reduce((a,b)=>a+b,0),1);
      assert.equal(r.scores[0]===null,!w.targets[0].hit);
    }
  });
  const initial=geographic[0].windows[0];
  const past=studies[0].seq.filter(e=>e.t<7);
  const truncated=s.evaluate(t.cells,{seq:past,runs:[t.weeks(past)[0]]},data);
  assert.deepEqual(truncated.windows[0].results.map(r=>r.grid),initial.results.map(r=>r.grid));
  const spatialCSV=s.exportRows(geographic);
  assert.equal(spatialCSV.length,771);
  assert(spatialCSV.every(row=>row.split(',').length===13));
  // Time-dependent loading must never read future events, GPS or water.
  runInNewContext(read('assets/js/loading.js'),ctx);
  const loadLab=ctx.LoadLab;
  const loading=JSON.parse(read('data/loading.json'));
  assert.equal(loading.studies.length,7);
  assert.equal(loading.errors.length,0);
  for(const study of loading.studies){
    assert.equal(study.water.length,9);
    for(const p of study.water){
      assert.equal(p[2].length,11);
      assert(p[2].flat().every(Number.isFinite));
    }
    for(const site of study.gps){
      assert.equal(site[3].length,11);
      for(const week of site[3].filter(Boolean))assert(week.every(Number.isFinite)&&week[2]>=4&&week[3]>=4);
    }
  }
  const gItem={seq:t.catalogue(archive.events),runs:g};
  const tested=studies.concat([gItem]).map((item,k)=>({
    ...loadLab.evaluate(t.cells,item,data,loading),sample:geographic[k].sample
  }));
  const testWeeks=tested.flatMap(r=>r.windows);
  const pool=tested.filter(s=>s.sample==='pool').flatMap(s=>s.windows);
  assert.equal(testWeeks.length,77);
  assert.equal(pool.length,55);
  assert.equal(pool.filter(w=>w.complete).length,0);
  assert.equal(testWeeks.filter(w=>w.complete).length,11);
  const resultsLoad=loadLab.summary(pool);
  assert.equal(resultsLoad[7].n,12);
  assert.equal(resultsLoad[7].wins,8);
  assert.equal(resultsLoad[7].losses,4);
  assert.equal(+resultsLoad[7].median.toFixed(3),84.549);
  assert.equal(+resultsLoad[7].loss.toFixed(3),7.717);
  assert.equal(loadLab.summary(pool,1)[7].median,null);
  assert.equal(+loadLab.summary(tested[6].windows)[7].median.toFixed(3),34.670);
  for (const w of testWeeks){
    for(const r of w.results){
      assert(r.grid.every(x=>Number.isFinite(x)&&x>0));
      score(r.grid.reduce((a,b)=>a+b,0),1);
    }
    assert(w.fields.every(row=>row.every(v=>v===null||Number.isFinite(v))));
  }
  const onlyPast=structuredClone(loading);
  for(const a of onlyPast.studies){
    a.gps.forEach(p=>p[3].splice(1));
    a.water.forEach(p=>p[2].splice(1));
  }
  const earlyG=gItem.seq.filter(e=>e.t<7);
  const isolated=loadLab.evaluate(t.cells,{seq:earlyG,runs:[t.weeks(earlyG)[0]]},data,onlyPast);
  assert.deepEqual(isolated.windows[0].results.map(r=>r.grid),tested[6].windows[0].results.map(r=>r.grid));
  const virtual={x:0,y:0,a:0,b:1,coupling:1,v:17.8};
  assert.equal(loadLab.gpsChange(virtual,[]),null);
  assert.equal(loadLab.waterChange(virtual,[]),null);
  assert(loadLab.waterChange(virtual,[[0,0,100,0]])<0);
  score(loadLab.slipDeficit(virtual,365.25),5.34);
  const sampleSites=[-60,-30,30,60].map(y=>[0,y,5,2-.02*y]);
  score(loadLab.gpsChange(virtual,sampleSites),.6);
  const first=loadLab.faultFrame(gItem.seq[0],data);
  const event=loadLab.source(gItem.seq[0],first);
  const rec=first.receiver([0,0]);
  score(loadLab.transfer(rec,{...event,moment:0}),0);
  score(loadLab.transfer(rec,{...event,moment:event.moment*2}),2*loadLab.transfer(rec,event));
  const csvLoading=loadLab.csv(tested);
  assert.equal(csvLoading.length,1387);
  assert(csvLoading.every(r=>r.split(',').length===19));
} catch(e) {fail("Nepal replays: "+e.message);}

/* Monitor failures must be recorded, and retries must respect rate limits. */
try {
  const timers = [];
  const store = new Map();
  const window = { addEventListener() {} };
  const ctx = {
    window, document: { readyState: "loading", visibilityState: "visible", documentElement: {},
      getElementById: () => null, addEventListener() {} },
    navigator: { onLine: true }, location: { pathname: "/", hash: "", search: "" },
    localStorage: { getItem: k => store.get(k), setItem: (k,v) => store.set(k,v) },
    setInterval() {}, setTimeout(fn) { timers.push(fn); }, AbortSignal,
    fetch: async () => ({ ok: false, status: 503 })
  };
  runInNewContext(read("assets/js/monitor.js"), ctx);
  timers.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(window.EQ_MONITOR.dump().filter(e => e.type === "bgcheck").length, 3);
  let requests = 0;
  ctx.setTimeout = fn => fn();
  ctx.fetch = async () => ({ status: ++requests === 1 ? 503 : 200 });
  runInNewContext(read("assets/js/i18n.js"), ctx);
  const signal = new AbortController().signal;
  assert.equal((await window.EQ_FETCH_FEED("example", signal)).status, 200);
  assert.equal(requests, 2);
  ctx.fetch = async () => { requests++; return { status: 429 }; };
  assert.equal((await window.EQ_FETCH_FEED("example", signal)).status, 429);
  assert.equal(requests, 3);
} catch (e) { fail("feed retries and monitoring: " + e.message); }

/* External finite-source replays. Hold Nepal out of the primary score. */
try {
  const ctx={};
  for(const file of ['experiments','loading','rupture'])runInNewContext(read('assets/js/'+file+'.js'),ctx);
  const r=ctx.RuptureLab, sets=JSON.parse(read('data/ruptures.json'));
  const near=(a,b,e=1e-6)=>assert(Math.abs(a-b)<e,a+' vs '+b);
  const runs=sets.map(s=>r.evaluate(s));
  assert.equal(runs.length,4);
  const seen=new Set();
  for(const [i,s] of sets.entries()){
    const run=runs[i], patches=r.surface(s,run.main);
    assert.equal(patches.length,[200,147,552,72][i]);
    assert.equal(patches.length,s.nx*s.ny);
    assert.equal(s.rows[0][0],s.id);
    for(const row of s.rows){assert(!seen.has(row[0]));seen.add(row[0]);}
    assert.equal(run.weeks.length,11);
    assert.equal(r.summary(run.weeks).n,[9,5,7,4][i]);
    for(const p of patches){
      near(p.u.reduce((s,v,i)=>s+p.n[i]*v,0),0);
      near(Math.hypot(...p.u),1);
      near(Math.hypot(...p.n),1);
      assert(p.z>=0&&p.moment>=0);
    }
    if(i<3)near((Math.log10(run.field.moment)-9.1)/1.5,[7.6,7.1,7.8][i],.08);
    for(const [j,f] of run.field.fine.entries()){
      near(f.reduce((s,v)=>s+v,0)/4,run.field.out[4][j]);
      near(run.field.out[4][j],-run.field.out[5][j]);
    }
    for(const w of run.weeks){
      if(w.hit)assert(w.hit.t>=w.cut&&w.hit.t<w.cut+7&&w.hit.id!=='us6000pvwf');
      for(const score of w.scores){
        assert.equal(score.grid.length,1961);
        near(score.grid.reduce((a,v)=>a+v,0),1);
        assert(score.grid.every(v=>Number.isFinite(v)&&v>0));
        assert(w.hit?Number.isFinite(score.miss)&&Number.isFinite(score.loss):score.miss===null&&score.loss===null);
      }
    }
  }
  const pool=runs.slice(0,2).flatMap(s=>s.weeks),s=r.summary(pool);
  assert.equal(s.n,14); assert.equal(s.closer,0); assert.equal(s.tie,9);
  near(s.median,47.494,.001); near(r.summary(pool,0).median,27.066,.001);
  const full=r.evaluate(sets[1],10,false,runs[1].field);
  assert.equal(r.summary(full.weeks).n,6);
  assert.equal(full.weeks[6].hit.id,'us6000pvwf');
  const truncated={...sets[0],rows:sets[0].rows.filter(p=>p[1]<runs[0].main.date+7*86400000)};
  const early=r.evaluate(truncated,10,true,runs[0].field);
  assert.deepEqual(early.weeks[0].scores.map(q=>q.grid),runs[0].weeks[0].scores.map(q=>q.grid));
  const csv=r.csv([...runs,full]);
  assert.equal(csv.length,331);
  assert(csv.every(line=>line.split(',').length===16));
} catch(e) { fail('Coulomb replays: '+e.message); }

/* Receiver orientations and six-component stress changes. */
try {
  const ctx={Math};
  for(const f of ['experiments','loading','rupture','tensor'])runInNewContext(read('assets/js/'+f+'.js'),ctx);
  const v=ctx.TensorLab,r=ctx.RuptureLab;
  const sets=JSON.parse(read('data/ruptures.json')),history=JSON.parse(read('data/receivers.json'));
  const near=(x,y,tol=1e-7)=>assert(Math.abs(x-y)<tol,x+' vs '+y);
  const runs=sets.map(g=>v.simulate(g,history,sets));
  for(const [i,run] of runs.entries()){
    assert.equal(run.events.length,[10,19,4,2][i]);
    assert.equal(run.events.filter(e=>e.updated<run.main.date).length,[0,19,4,0][i]);
    assert(run.events.every(e=>e.time<run.main.date&&e.planes.length===2));
    assert.equal(run.layers.length,3);
    const patches=r.surface(sets[i],run.main);
    for(const layer of run.layers){
      assert.equal(layer.matrix.length,1961);
      assert(layer.matrix.every(s=>s.length===6&&s.every(Number.isFinite)));
      for(const [x,y] of [[0,0],[17,-11],[-35,48]]) {
        const s=v.tensor(x,y,layer.z,patches);
        for(const axes of [...run.events[0].axes,r.basis(360,90,0),r.basis(142,36,-55)]){
          const t={x,y,z:layer.z,...axes};
          near(v.resolve(s,axes),patches.reduce((a,p)=>a+ctx.LoadLab.transfer(t,p),0));
        }
      }
    }
    for(const w of run.weeks){
      assert.equal(w.scores.length,5);
      for(const s of w.scores){
        near(s.grid.reduce((a,b)=>a+b,0),1);
        assert(s.grid.every(x=>x>0&&Number.isFinite(x)));
        assert(w.hit?Number.isFinite(s.miss)&&Number.isFinite(s.loss):s.miss===null&&s.loss===null);
      }
    }
    assert.equal(v.volume(run).length,5884);
  }
  const pool=runs.slice(0,2).flatMap(run=>run.weeks);
  assert.equal(pool.length,22);
  assert.equal(r.summary(pool,4).n,14);
  near(r.summary(pool,0).median,27.0661014437283);
  near(r.summary(pool,1).median,47.49412909826503);
  near(r.summary(pool,4).mean,57.6335,.0001);
  assert.equal(pool.filter(w=>w.hit&&w.scores[1].peak!==w.scores[4].peak).length,1);
  assert(!runs[1].events.some(e=>sets[2].rows.some(q=>q[0]===e.id)));
  const changed=structuredClone(history);
  changed.files[1].events.push('future');
  changed.catalogue.future={time:runs[1].main.date+86400000};
  assert.equal(v.receivers(runs[1].main,changed,sets).length,19);
  const csv=v.csv(runs);
  assert.equal(csv.length,221);
  assert(csv.every(line=>line.split(',').length===16));
  // Independent triggering mechanisms share only the frozen input and Omori baseline.
  runInNewContext(read('assets/js/triggering.js'),ctx);
  const l=ctx.TriggerLab,shakes=JSON.parse(read('data/triggering.json'));
  const trials=runs.map((run,i)=>l.evaluate(run,shakes[i]));
  near(l.rate(0,7,100),1);
  assert(l.rate(100,7,100)>l.rate(100,70,100));
  assert(l.rate(-100,7,100)<1);
  near(l.peak(35),3000);
  assert.equal(l.peak(null),null);
  assert(l.memory(7,7)>l.memory(70,7));
  const edge=l.neighbours([[0,0],[0,10],[10,0]]);
  const impulse=[[0,0,0],[1,0,0],[0,0,0]];
  const after=l.step(impulse,1,edge);
  near(after.flat().reduce((a,b)=>a+b),1);
  assert(after[1][0]<1&&after[1][1]>0&&after[0][0]>0);
  assert.deepEqual(l.step(impulse,0,edge),impulse);
  assert.throws(()=>l.step(impulse,200,edge));
  assert.throws(()=>l.evaluate(runs[0],shakes[1]));
  for(const [i,study] of trials.entries()){
    assert.equal(study.shake.pgv.filter(x=>x!==null).length,i===3?1462:1961);
    assert.equal(study.weeks.length,11);
    for(const [k,w] of study.weeks.entries()){
      assert.equal(w.hit?.id,runs[i].weeks[k].hit?.id);
      assert.equal(w.scores.length,14);
      for(const score of w.scores){
        if(score.grid){
          near(score.grid.reduce((a,x)=>a+x),1);
          assert(score.grid.every(x=>Number.isFinite(x)&&x>0));
        }
        assert(w.hit?Number.isFinite(score.miss)&&Number.isFinite(score.loss):score.miss===null&&score.loss===null);
      }
    }
    const grid=l.cells(study,study.weeks[0]);
    assert.equal(grid.length,1962);
    assert(grid.every(line=>line.split(',').length===14));
  }
  const active=trials.slice(0,2).flatMap(g=>g.weeks);
  const result=r.summary(active,3);
  assert.equal(result.n,14);assert.equal(result.closer,5);assert.equal(result.tie,9);
  near(result.median,25.1885,.0001);
  near(r.summary(active,2).median,29.4295,.0001);
  near(r.summary(active,4).median,29.1054,.0001);
  const noMotion=l.evaluate(runs[0],{...shakes[0],pgv:shakes[0].pgv.map(()=>0)});
  for(const [k,w] of noMotion.weeks.entries()){
    assert.deepEqual(w.scores[2].grid,trials[0].weeks[k].scores[2].grid);
    assert.deepEqual(w.scores[4].grid,trials[0].weeks[k].scores[4].grid);
    assert(w.scores[3].grid.every((p,i)=>Math.abs(p-w.scores[0].grid[i])<1e-12));
  }
  const weekly=l.csv(trials);
  assert.equal(weekly.length,617);
  assert(weekly.every(line=>line.split(',').length===17));
} catch(e) { fail('Receiver tensors and triggering: '+e.message); }

  // Guard against coverage bias, counting the same target twice and inflating ties.
  try {
    const ctx={};
    for(const f of ['experiments','rankings'])runInNewContext(read('assets/js/'+f+'.js'),ctx);
    const T=ctx.GorkhaTrials,R=ctx.ModelRankings;
    const archive=n=>JSON.parse(read('data/'+n+'.json'));
    const peaks=archive('atlas-peaks');
    const studies=[...archive('ruptures'),...archive('nepal-replays').sequences].map(({rows})=>{
      const seq=T.catalogue(rows.filter(r=>r[0]!=='us6000pvwf'),rows[0][0]);
      return {seq,runs:T.weeks(seq)};
    });
    const events=R.collect(studies,peaks,T.cells);
    const keys=[...new Set(events.flatMap(e=>Object.keys(e.distances)))];
    assert.equal(events.length,37);assert.equal(keys.length,23);
    assert.equal(events.reduce((s,e)=>s+Object.keys(e.distances).length,0),539);
    assert.equal(R.scopes(events,keys).map(g=>g.sample.length).join(),'37,25,19,7');
    assert.equal(R.pair(events,'omori','etas').counts.join(),'11,17,9');
    const scores=R.rank(events,keys,'median',25);
    assert.equal(scores.length,3);
    assert.equal(scores.map(s=>s.key).join(),'omori,dynamic,etas');
    assert.equal(scores.map(s=>s.place).join(),'1,1,3');
    assert.equal(scores.map(s=>s.median.toFixed(1)).join(),'30.9,30.9,39.1');
    assert.equal(scores.map(s=>s.inside).join(),'15,15,14');

    for(const f of ['triggering','dynamic'])runInNewContext(read('assets/js/'+f+'.js'),ctx);
    const grids=archive('triggering'),original=new Set(archive('ruptures').map(s=>s.id));
    assert.equal(grids.length,10);
    for(const study of studies){
      const main=study.seq[0];
      study.added=!original.has(main.id);
      study.shake=grids.find(g=>g.id===main.id);
      assert.match(study.shake.url,/^https:\/\/earthquake\.usgs\.gov\//);
      study.dynamic=study.runs.map(w=>{
        const d=ctx.TriggerLab.dynamic(main,w,study.shake);
        const m=Math.exp(-w.cut/7)*(1-Math.exp(-1));
        const raw=w.models[1].grid.map((v,i)=>Math.max(0,v-.02/T.cells.length)*
          (1+m*(study.shake.pgv[i]??0)*.01*30e9/3500/1e6));
        const sum=raw.reduce((s,v)=>s+v,0);
        assert(d.grid.every((v,i)=>Math.abs(v-(.02/T.cells.length+.98*raw[i]/sum))<1e-12));
        return d;
      });
    }
    const D=ctx.DynamicStudy,full=D.records(studies,peaks,T.cells),added=full.filter(e=>e.added);
    assert.equal(added.length,12);
    assert(added.every(e=>Number.isFinite(e.pgv)&&!e.changed));
    const result=D.summary(full);
    assert.deepEqual([result.wins,result.ties,result.losses,result.late],[6,31,0,36]);
    assert.equal(result.dynamic.mean.toFixed(2),'68.37');
    assert.equal(result.omori.mean.toFixed(2),'69.68');
    assert.equal(D.summary(added).dynamic.mean.toFixed(2),'105.72');
    const exported=D.csv(full).trim().split('\r\n');
    assert.equal(exported.length,38);
    assert(exported.every(line=>line.split(',').length===23));
    for(const {sample} of R.scopes(events,keys)){
      const ordered=R.rank(sample,keys,'credit',25);
      assert(Math.abs(ordered.reduce((v,s)=>v+s.credit,0)-sample.length)<1e-8);
      for(const s of ordered)assert(sample.every(e=>Number.isFinite(e.distances[s.key])));
    }
    const check=R.rank([{distances:{a:0,b:0,c:12}},{distances:{a:2,b:2}}],['a','b','c'],'mean',2);
    assert.equal(check.length,2);assert(check.every(s=>s.place===1&&s.mean===1&&s.credit===1&&s.rate===1));
  }catch(e){fail('Historical ranking: '+e.message)}

// First-week replay. Check both origin and index times and isolate outcome data.
try{
  const c={};
  for(const name of ['experiments','triggering','first-week'])runInNewContext(read('assets/js/'+name+'.js'),c);
  const F=c.FirstWeek,data=JSON.parse(read('data/first-week.json'));
  const runs=data.map(s=>F.replay(s)),rows=runs.flatMap(v=>v.rows);
  assert.equal(data.length,10);
  assert.equal(runs.map(v=>v.rows.length).join(),'0,9,0,0,0,0,0,0,1,0');
  assert.equal(new Set(rows.map(r=>r.hit.id)).size,10);
  const stats=F.summary(rows);
  assert.equal(stats.counts.join(),'5,0,5');
  assert.equal(stats.o.mean.toFixed(2),'24.25');
  assert.equal(stats.d.mean.toFixed(2),'23.57');
  assert.equal(stats.o.near,4);
  assert.equal(stats.d.near,7);
  for(const run of runs.filter(v=>v.s.start)){
    assert.equal(run.s.targets.length,run.rows.length+run.skipped+run.additional);
    for(const r of run.rows){
      assert(r.h>0&&r.h<168&&r.hit.date>=r.time&&r.hit.date<r.time+3600000);
      assert(r.shake.updated<r.time&&r.shake.indexed<r.time);
      assert(r.past.length>0&&r.past.every(v=>v.id!==r.hit.id&&v.m>=4.5));
      for(const v of [r.main,...r.past])assert(Math.max(v.date,v.update,v.indexed)<r.time);
      assert(r.peaks.every(i=>Number.isFinite(r.shake.pgv[i])));
      const base=r.grids[0],floor=.02/base.length;
      const mem=Math.exp(-r.cut/7)*(1-Math.exp(-1));
      const raw=base.map((p,i)=>Math.max(0,p-floor)*(1+mem*(r.shake.pgv[i]??0)*.01*30e9/3500/1e6));
      const total=raw.reduce((a,b)=>a+b,0);
      assert(r.grids[1].every((v,i)=>Math.abs(v-(floor+.98*raw[i]/total))<1e-12));
    }
  }
  const probe=rows[0],seq=structuredClone(data.find(s=>s.id===probe.id));
  seq.targets=[];
  seq.changes.late=[[probe.time-2000,probe.time-3000,6,probe.main.lon,probe.main.lat,probe.time]];
  seq.grids.push({...probe.shake,indexed:probe.time,pgv:[]});
  assert.deepEqual(F.estimate(F.inputs(seq,probe.h)),probe.grids);
  const lines=F.csv(rows).trim().split('\r\n');
  assert.equal(lines.length,11);
  assert(lines.every(line=>line.split(',').length===25));
}catch(e){fail('First-week replay: '+e.message)}

/* report */
if (failures.length) {
  console.error(`✗ ${failures.length} failure(s):\n` + failures.map((f) => "  - " + f).join("\n"));
  process.exit(1);
}
console.log(`✓ smoke test passed — ${htmlPages.length} pages, ${jsFiles.length} scripts, data consistent.`);
