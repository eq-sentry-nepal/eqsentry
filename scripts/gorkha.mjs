// Rebuild the public Gorkha observation file from the original publications.
// Node 22+, Info-ZIP unzip. No browser credentials or API keys required.
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = { events: [], traces: [], shaking: [] };
const root = await mkdtemp(join(tmpdir(), "gorkha-"));
const note = console.log;
async function download(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(40000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length < 50) throw new Error("empty file");
  return bytes;
}
function record(name, data) {
  const text = data.toString("utf8").trim(),
    main = name.endsWith(".dat");
  const matches = text.match(/(?:acceleration data at |Station code\s+)([A-Z]{3})/i);
  const sta = matches?.[1].toUpperCase();
  const points = text
    .split(/\r?\n/)
    .map((s) => s.trim().split(/\s+/).map(Number))
    .filter((row) => row.length === 4 && row.every(Number.isFinite));
  if (
    !sta ||
    !/^(KTP|TVU|PTN|THM|KPN|PPR|RNB|BKT)$/.test(sta) ||
    points.length !== (main ? 10000 : 18000) ||
    points.some((r, i) => Math.abs(r[0] - points[0][0] - 0.01 * i) > 0.0001)
  )
    throw Error("Unexpected format: " + name);
  // Trust the embedded station ID. Three mainshock filenames disagree with it.
  const peak = [0, 0, 0],
    trace = [],
    energy = [];
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const row = points[i];
    for (let k = 0; k < 3; k++) peak[k] = Math.max(peak[k], Math.abs(row[k + 1]));
    const at = Math.floor((i * 120) / points.length);
    trace[at] = Math.max(trace[at] || 0, Math.abs(row[1]), Math.abs(row[2]));
    sum += row[1] ** 2 + row[2] ** 2;
    energy.push(sum);
  }
  const q = (f) => energy.findIndex((v) => v >= f * sum);
  const width = (q(0.95) - q(0.05)) / 100;
  const key = name.match(/(15\d{8})\./)[1];
  out.traces.push([
    key,
    sta,
    ...peak,
    width,
    trace.map((v) => Math.round((100 * v) / Math.max(peak[0], peak[1]))),
    name,
  ]);
}
async function readFirst(list, minimum) {
  for (const url of list) {
    try {
      const data = await download(url);
      if (data.length >= minimum) {
        note("Read " + url + " " + data.length);
        return data;
      }
      note(url + " short response " + data.length);
    } catch (e) {
      note(url + " " + e.message);
    }
  }
  throw new Error("source unavailable");
}
async function intensity() {
  out.shaking = [];
  for (const id of [
    "us20002926",
    "us20002ejl",
    "us200029bt",
    "us2000292y",
    "us20002bi4",
    "us20002ek5",
  ]) {
    const data = JSON.parse(
      await download("https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/" + id + ".geojson"),
    );
    const file = data.properties.products.shakemap?.[0]?.contents?.["download/stationlist.json"];
    if (!file || new URL(file.url).hostname !== "earthquake.usgs.gov") continue;
    const fc = JSON.parse(await download(file.url));
    const stations = fc.features.filter(
      (s) => s.properties.station_type === "seismic" && s.properties.pga != null,
    );
    note(id + " stations " + stations.length);
    for (const f of stations)
      out.shaking.push([
        id,
        f.id,
        ...f.geometry.coordinates,
        ...["pga", "pgv"].map((k) => Number.parseFloat(f.properties[k])),
      ]);
  }
}
async function after() {
  const path = join(root, "shigefuji.zip");
  const zip = await readFirst(
    [
      "https://ndownloader.figshare.com/files/36721743",
      "https://figshare.com/ndownloader/files/36721743",
      "https://api.figshare.com/v2/file/download/36721743",
      "https://figshare.com/ndownloader/articles/19809052/versions/2",
    ],
    1000000,
  );
  if (zip.length !== 31869369) throw Error("Invalid archive size");
  await writeFile(path, zip);
  note("Shigefuji archive bytes " + zip.length + " " + zip.subarray(0, 8).toString("hex"));
  const read = (...args) => execFileSync("unzip", args, { maxBuffer: 4 * 1024 * 1024 });
  const files = read("-Z1", path)
    .toString()
    .trim()
    .split("\n")
    .filter((x) => !x.includes("__MACOSX"));
  note("Archive entries " + files.length + " " + files.slice(0, 6).join(", "));
  for (const file of files)
    if (/(^|\/)[A-Z]{3}15\d{8}\.txt$/i.test(file))
      record(file.split("/").at(-1), read("-p", path, file));
}
async function main() {
  const stations = ["KTP", "TVU", "PTN", "THM"];
  for (let i = 1; i <= 4; i++) {
    const file = "40623_2016_383_MOESM" + i + "_ESM.dat";
    const data = await readFirst(
      [
        "https://eprints.lib.hokudai.ac.jp/repo/huscap/all/60622/Additional%20file%20" +
          i +
          "%20" +
          stations[i - 1] +
          "001504250611.dat",
        "https://static-content.springer.com/esm/art%3A10.1186%2Fs40623-016-0383-7/MediaObjects/" + file,
        "https://media.springernature.com/full/springer-static/esm/art%3A10.1186%2Fs40623-016-0383-7/MediaObjects/" +
          file,
      ],
      500000,
    );
    record(stations[i - 1] + "001504250611.dat", data);
  }
}
async function catalogue() {
  const bytes = await download(
    "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=2015-04-25T06:11:24&endtime=2015-07-24T06:11:26&latitude=28.2305&longitude=84.7314&maxradiuskm=250&orderby=time-asc&eventtype=earthquake",
  );
  const obj = JSON.parse(bytes);
  out.events = obj.features.map((f) => [
    f.id,
    f.properties.time,
    f.properties.mag,
    f.properties.magType,
    ...f.geometry.coordinates,
  ]);
  note("USGS events " + out.events.length);
}
try {
  const results = await Promise.allSettled([after(), main(), catalogue(), intensity()]);
  for (const r of results) if (r.status === "rejected") throw r.reason;
  out.traces.sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  if (
    out.traces.length !== 108 ||
    out.events[0][0] !== "us20002926" ||
    new Set(out.traces.map((t) => t[0] + t[1])).size !== 108
  )
    throw Error("Incomplete observation set");
  note("Station records " + out.traces.length);
  // Do not overwrite the reviewed snapshot when an agency revises a solution.
  await writeFile(process.argv[2] || "gorkha-review.json", JSON.stringify(out) + "\n");
} finally {
  await rm(root, { recursive: true, force: true });
}
