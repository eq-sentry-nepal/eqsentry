/* ==========================================================================
   EQ Sentry — Live map (Leaflet) with a Nepal station inventory:
   latest USGS + EMSC reports · stored Nepal catalogue · notable historic events
   Requires: Leaflet (L), i18n.js (window.EQ)
   ========================================================================== */
(function () {
  "use strict";

  var REGIONS = {
    nepal: { minLat: 26, maxLat: 31, minLon: 79, maxLon: 89, center: [28.3, 84.0], zoom: 6 },
    south: { minLat: 5, maxLat: 40, minLon: 60, maxLon: 100, center: [22, 82], zoom: 4 },
    world: { minLat: -90, maxLat: 90, minLon: -180, maxLon: 180, center: [20, 30], zoom: 2 }
  };

  var state = { source: "latest", stations: true, period: "week", mag: "2.5", region: "nepal", heat: false, plates: true, dateFrom: null, dateTo: null, fmag: 0 };
  var map, markerLayer, nepalMask, missing = "", current = [];
  var pendingFocus = null;              // quake id from a #eq= deep link (home feed)
  var requestId = 0, phase = "loading", activeFeed = null;
  var markersById = Object.create(null);
  var cache = {}; // local files
  var heatLayer = null, platesLayer = null;
  var seenLive = {}, liveTimer = null;
  var clusterLayer = null, youLayer = null, waveLayer = null, tileLayer = null;
  var youLoc = null;   // user's located position (for distance / arrival-time lines)
  // Tile template lives in config.js (window.EQ_BASEMAP) so every map shares one
  // source; the build can override it from CARTO_BASEMAP_DARK / _LIGHT.
  function tileURL() {
    return window.EQ_BASEMAP ? window.EQ_BASEMAP()
      : "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";
  }

  /* Plate boundaries embedded inline so they always render (no fetch / works on file://).
     Generalized India–Eurasia / India–Sunda boundary; based on Bird (2003) PB2002. */
  var PLATES = {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: { kind: "convergent",
          name_en: "Himalayan front — India–Eurasia plate boundary",
          name_ne: "हिमालयन मोर्चा — भारत–युरेसिया प्लेट सीमा" },
        geometry: { type: "LineString", coordinates: [
          [74.0,33.2],[75.0,32.6],[76.0,32.0],[77.2,31.0],[78.5,30.4],[80.0,29.9],
          [81.2,29.3],[82.4,28.8],[83.5,28.3],[84.6,27.9],[85.7,27.5],[86.8,27.1],
          [88.0,26.8],[89.0,26.8],[90.2,26.9],[91.5,27.0],[92.8,27.4],[94.2,28.2],[95.3,28.7] ] } },
      { type: "Feature", properties: { kind: "convergent",
          name_en: "Indo-Burman ranges — India–Sunda boundary",
          name_ne: "इन्डो-बर्मन शृंखला — भारत–सुन्डा सीमा" },
        geometry: { type: "LineString", coordinates: [
          [95.3,28.7],[96.2,27.5],[95.6,25.5],[94.6,23.5],[94.0,21.5],[93.6,19.5],[93.4,17.5] ] } },
      { type: "Feature", properties: { kind: "transform",
          name_en: "Chaman fault zone — western boundary",
          name_ne: "चमन भ्रंश क्षेत्र — पश्चिमी सीमा" },
        geometry: { type: "LineString", coordinates: [
          [74.0,33.2],[72.5,32.0],[71.0,30.5],[69.5,29.5],[67.8,28.5],[66.5,27.0],[65.8,25.5] ] } },
      { type: "Feature", properties: { kind: "fault",
          name_en: "Main Boundary Thrust (MBT)", name_ne: "मुख्य सीमा थ्रस्ट (MBT)" },
        geometry: { type: "LineString", coordinates: [
          [80.0,30.25],[81.2,29.65],[82.4,29.15],[83.5,28.65],[84.6,28.25],[85.7,27.85],[86.8,27.45],[88.0,27.15] ] } },
      { type: "Feature", properties: { kind: "fault",
          name_en: "Main Central Thrust (MCT)", name_ne: "मुख्य केन्द्रीय थ्रस्ट (MCT)" },
        geometry: { type: "LineString", coordinates: [
          [80.0,30.6],[81.2,30.0],[82.4,29.5],[83.5,29.0],[84.6,28.6],[85.7,28.2],[86.8,27.8],[88.0,27.5] ] } }
    ]
  };

  function T(k) { return window.EQ ? window.EQ.t(k) : k; }
  function dg(s) { return (window.EQ && window.EQ.dg) ? window.EQ.dg(s) : String(s); }
  function PL(s) { return (window.EQ && window.EQ.place) ? window.EQ.place(s) : String(s == null ? "" : s); }
  var AC;
  function sndOn() { try { return localStorage.getItem("eqsentry_snd") === "1"; } catch (e) { return false; } }
  function chirp() {
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === "suspended") AC.resume();
      var t0 = AC.currentTime;
      [880, 660].forEach(function (f, i) {
        var o = AC.createOscillator(), g = AC.createGain();
        o.type = "sine"; o.frequency.value = f;
        g.gain.setValueAtTime(0.001, t0 + i * 0.28);
        g.gain.exponentialRampToValueAtTime(0.25, t0 + i * 0.28 + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.28 + 0.24);
        o.connect(g); g.connect(AC.destination);
        o.start(t0 + i * 0.28); o.stop(t0 + i * 0.28 + 0.26);
      });
    } catch (e) {}
    if (navigator.vibrate) { try { navigator.vibrate([180, 90, 180]); } catch (e) {} }
  }
  function updateSnd() {
    var b = document.getElementById("sndToggle"); if (!b) return;
    var on = sndOn();
    b.textContent = T(on ? "map.snd.on" : "map.snd.off");
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.classList.toggle("active", on);
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* ---------- Shareable URLs: filters live in the hash (#src=…&fmag=…) ---------- */
  var DEFAULTS = { period: "week", mag: "2.5", region: "nepal", fmag: "0" };
  function dateStr(ms) { return new Date(ms).toISOString().slice(0, 10); }
  function stateToHash() {
    var p = ["src=" + state.source];
    if (state.region !== DEFAULTS.region) p.push("region=" + state.region);
    if (state.period !== DEFAULTS.period) p.push("period=" + state.period);
    if (String(state.mag) !== DEFAULTS.mag) p.push("mag=" + state.mag);
    if (Number(state.fmag)) p.push("fmag=" + state.fmag);
    if (state.dateFrom != null) p.push("from=" + dateStr(state.dateFrom));
    if (state.dateTo != null) p.push("to=" + dateStr(state.dateTo));
    if (state.heat) p.push("heat=1");
    if (!state.plates) p.push("plates=0");
    if (!state.stations) p.push("stations=0");
    var url = location.pathname + location.search + (p.length ? "#" + p.join("&") : "");
    if (history.replaceState) history.replaceState(null, "", url);
  }
  function hashToState() {
    var h = location.hash.replace(/^#/, "");
    if (!h) { state.period = "month"; return; }
    var q = Object.create(null);
    h.split("&").forEach(function (kv) {
      var i = kv.indexOf("="); if (i > 0) { try { q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); } catch (_) {} }
    });
    // Prior links omitted src when sharing catalogue filters.
    if (!q.src && (q.from || q.to || q.fmag)) state.source = "catalog";
    if (/^(latest|live|emsc|catalog|notable)$/.test(q.src || "")) state.source = q.src;
    if (/^(nepal|south|world)$/.test(q.region || "")) state.region = q.region;
    if (/^(day|week|month)$/.test(q.period || "")) state.period = q.period;
    if (/^(2\.5|4\.5)$/.test(q.mag || "")) state.mag = q.mag;
    if (/^(5|6|7)$/.test(q.fmag || "")) state.fmag = q.fmag;
    var from = q.from ? Date.parse(q.from + "T00:00:00Z") : NaN;
    var to = q.to ? Date.parse(q.to + "T23:59:59Z") : NaN;
    if (!isNaN(from)) state.dateFrom = from;
    if (!isNaN(to)) state.dateTo = to;
    if (q.heat === "1") state.heat = true;
    if (q.plates === "0") state.plates = false;
    if (q.stations === "0") state.stations = false;
    if (!q.period && state.source === "latest") state.period = "month";
    if (q.eq) {
      pendingFocus = q.eq;
      if (!q.period) state.period = "month";
    }
  }
  function syncSeg(id, value) {
    var seg = document.getElementById(id); if (!seg) return;
    seg.querySelectorAll("button").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-value") === String(value));
      b.setAttribute("aria-pressed", String(b.classList.contains("active")));
    });
  }
  function syncControlsToState() {
    syncSeg("segSource", state.source);
    syncSeg("segRegion", state.region);
    syncSeg("segPeriod", state.period);
    syncSeg("segMag", state.mag);
    syncSeg("segFmag", state.fmag || "0");
    var f = document.getElementById("dateFrom"), t = document.getElementById("dateTo");
    if (f && state.dateFrom != null) f.value = dateStr(state.dateFrom);
    if (t && state.dateTo != null) t.value = dateStr(state.dateTo);
    if (state.dateFrom != null || state.dateTo != null) clearPreset();
  }

  function magColor(m) {
    if (m == null) return "#6B7480";
    if (m >= 6) return "#EF4444";
    if (m >= 5) return "#F97316";
    if (m >= 4) return "#FB923C";
    if (m >= 3) return "#FBBF24";
    return "#34D399";
  }
  function magRadius(m, notable) {
    if (m == null) return 4;
    var r = Math.max(4, Math.pow(Math.max(m, 1), 1.55) * 1.35);
    return notable ? r + 3 : r;
  }
  function fmtLocal(ms) {
    if (window.EQ && window.EQ.fmtDT) return window.EQ.fmtDT(ms);
    try { return new Date(ms).toLocaleString(); } catch (e) { return ""; }
  }

  function initMap() {
    map = L.map("map", { scrollWheelZoom: true, zoomSnap: 0.25, maxBoundsViscosity: 1, zoomControl: true })
      .setView(REGIONS.nepal.center, REGIONS.nepal.zoom);
    tileLayer = L.tileLayer(tileURL(), {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>',
      subdomains: "abcd", maxZoom: 19
    }).addTo(map);
    document.addEventListener("eq:themechange", function () { if (tileLayer) tileLayer.setUrl(tileURL()); });
    initGeography();
    markerLayer = L.layerGroup().addTo(map);
    if (typeof L.markerClusterGroup === "function")
      clusterLayer = L.markerClusterGroup({ chunkedLoading: true, maxClusterRadius: 48, showCoverageOnHover: false });
  }

  // Natural Earth Admin 0 (1:10m), via world-atlas 2. Generalized, lat/lon.
  var border = [
    [27.8604,88.1199],[27.8553,88.1415],[27.852,88.1559],[27.8452,88.1631],[27.8334,88.1667],[27.8148,88.1559],[27.7743,88.1595],[27.7489,88.1487],
    [27.7236,88.1343],[27.6392,88.1091],[27.5446,88.0479],[27.4957,88.0227],[27.4838,88.0227],[27.4754,88.0227],[27.4551,88.0299],[27.4501,88.0299],
    [27.4416,88.0407],[27.4382,88.0407],[27.4298,88.0407],[27.4231,88.0335],[27.418,88.0299],[27.4112,88.0263],[27.3893,88.0155],[27.3775,88.0155],
    [27.364,88.0155],[27.3538,88.0191],[27.3336,88.0335],[27.3217,88.0335],[27.2981,88.0299],[27.2491,88.0047],[27.2187,87.9903],[27.1478,87.9867],
    [27.1191,87.9723],[27.1107,87.9687],[27.1022,87.9723],[27.0955,87.9759],[27.082,87.9903],[27.0448,88.0083],[27.0347,88.0263],[27.0296,88.0443],
    [27.0178,88.0551],[26.9925,88.0767],[26.9587,88.0983],[26.9249,88.1127],[26.908,88.1199],[26.8776,88.1415],[26.8624,88.1523],[26.8456,88.1559],
    [26.8033,88.1595],[26.7628,88.1667],[26.7442,88.1703],[26.7257,88.1667],[26.7054,88.1631],[26.6615,88.1451],[26.5821,88.1019],[26.5399,88.0875],
    [26.518,88.0803],[26.5078,88.0803],[26.4943,88.0839],[26.4538,88.0731],[26.4048,88.0443],[26.3694,88.0083],[26.366,87.9759],[26.3795,87.9615],
    [26.3964,87.9291],[26.4082,87.9147],[26.4183,87.9075],[26.4352,87.9003],[26.4437,87.8967],[26.4437,87.8931],[26.4606,87.8715],[26.4639,87.8715],
    [26.4606,87.8535],[26.4369,87.8211],[26.4369,87.8031],[26.4454,87.7851],[26.4521,87.7707],[26.4471,87.7563],[26.4251,87.7491],[26.4099,87.7419],
    [26.4032,87.7275],[26.4048,87.7095],[26.4167,87.6987],[26.4234,87.6807],[26.4183,87.6591],[26.4099,87.6483],[26.393,87.6231],[26.3778,87.5871],
    [26.3863,87.5511],[26.4234,87.4791],[26.4285,87.4503],[26.4268,87.4179],[26.4183,87.3855],[26.4032,87.3567],[26.3896,87.3459],[26.3525,87.3279],
    [26.3441,87.3135],[26.3457,87.2991],[26.3626,87.2595],[26.3711,87.2451],[26.3829,87.2379],[26.3981,87.2307],[26.4082,87.2199],[26.3998,87.1875],
    [26.3947,87.1335],[26.4048,87.1047],[26.4319,87.0831],[26.4656,87.0651],[26.4943,87.0579],[26.545,87.0435],[26.5619,87.0435],[26.5805,87.0399],
    [26.5805,87.0291],[26.5686,87.0147],[26.5399,86.9859],[26.5315,86.9715],[26.5197,86.9355],[26.5112,86.9067],[26.4943,86.8743],[26.4724,86.8671],
    [26.4521,86.8455],[26.4386,86.8203],[26.4319,86.7951],[26.4335,86.7879],[26.4454,86.7519],[26.4437,86.7375],[26.4335,86.7303],[26.4217,86.7231],
    [26.415,86.7123],[26.4183,86.6943],[26.4555,86.6259],[26.4842,86.5575],[26.4943,86.5395],[26.5095,86.5251],[26.5197,86.5107],[26.5281,86.4963],
    [26.5315,86.4747],[26.5433,86.4459],[26.572,86.3847],[26.5821,86.3523],[26.5821,86.3451],[26.5805,86.3235],[26.5805,86.3163],[26.5872,86.3091],
    [26.6024,86.3091],[26.6092,86.3019],[26.6125,86.2839],[26.6092,86.2623],[26.5973,86.2263],[26.5838,86.2047],[26.5821,86.1975],[26.5838,86.1867],
    [26.5889,86.1795],[26.594,86.1759],[26.5973,86.1687],[26.6007,86.1543],[26.6007,86.1471],[26.6007,86.1435],[26.6007,86.1219],[26.6024,86.1147],
    [26.6075,86.1111],[26.6446,86.0427],[26.6547,86.0103],[26.6446,85.9743],[26.6412,85.9527],[26.6328,85.9347],[26.5805,85.8663],[26.5686,85.8447],
    [26.5669,85.8303],[26.572,85.8231],[26.5788,85.8195],[26.5889,85.8195],[26.5973,85.8159],[26.6024,85.8087],[26.6007,85.8015],[26.5973,85.7907],
    [26.599,85.7799],[26.6379,85.7259],[26.6531,85.7115],[26.6885,85.7007],[26.7628,85.7079],[26.7966,85.7007],[26.8118,85.6863],[26.8506,85.6107],
    [26.854,85.5999],[26.827,85.5207],[26.805,85.4775],[26.7881,85.4379],[26.7831,85.4199],[26.7881,85.4019],[26.7881,85.3875],[26.7746,85.3695],
    [26.7594,85.3551],[26.7578,85.3515],[26.7476,85.3371],[26.7375,85.3011],[26.7375,85.2867],[26.7594,85.1967],[26.7865,85.1643],[26.8202,85.1643],
    [26.8506,85.1607],[26.8658,85.1211],[26.8641,85.0995],[26.8439,85.0455],[26.8456,85.0203],[26.8591,85.0167],[26.8743,85.0167],[26.8827,85.0023],
    [26.8844,84.9878],[26.8861,84.977],[26.8979,84.9518],[26.9165,84.9446],[26.9367,84.9374],[26.9553,84.923],[26.9671,84.9014],[26.9823,84.851],
    [26.9942,84.8294],[27.011,84.8186],[27.0144,84.8006],[27.0077,84.7862],[26.9992,84.7718],[26.9992,84.761],[27.0279,84.6386],[27.0364,84.6278],
    [27.0583,84.6206],[27.0803,84.6314],[27.1039,84.6458],[27.1259,84.653],[27.1647,84.6602],[27.2035,84.6566],[27.2407,84.6494],[27.2778,84.6314],
    [27.3099,84.6062],[27.3285,84.5774],[27.3758,84.2894],[27.3893,84.2678],[27.4129,84.2498],[27.4315,84.239],[27.4399,84.2246],[27.4366,84.1958],
    [27.4382,84.185],[27.4636,84.1742],[27.472,84.167],[27.4805,84.1418],[27.4872,84.131],[27.4957,84.1202],[27.5125,84.1166],[27.5176,84.0986],
    [27.5092,84.0806],[27.4534,84.0302],[27.4416,84.0086],[27.4399,83.9762],[27.4467,83.9366],[27.4501,83.9222],[27.4433,83.9006],[27.4416,83.8538],
    [27.4349,83.8358],[27.418,83.843],[27.3893,83.8718],[27.3808,83.8754],[27.3707,83.879],[27.3623,83.879],[27.3589,83.8682],[27.3538,83.861],
    [27.3454,83.8538],[27.3504,83.8466],[27.3656,83.8034],[27.4315,83.663],[27.4568,83.591],[27.4703,83.4794],[27.4703,83.3858],[27.4619,83.3606],
    [27.4518,83.357],[27.4399,83.3534],[27.4281,83.357],[27.4095,83.3714],[27.3977,83.3678],[27.3859,83.3642],[27.3572,83.3426],[27.342,83.3246],
    [27.3319,83.3066],[27.3302,83.2814],[27.3386,83.2598],[27.3488,83.249],[27.3623,83.2418],[27.3808,83.231],[27.3943,83.2202],[27.4315,83.1698],
    [27.445,83.1338],[27.4433,83.0114],[27.4568,82.9466],[27.4805,82.8998],[27.4872,82.8746],[27.4957,82.7522],[27.5176,82.7306],[27.5564,82.7198],
    [27.6307,82.709],[27.6696,82.6982],[27.6949,82.6802],[27.6966,82.673],[27.7034,82.6514],[27.6746,82.5254],[27.6662,82.439],[27.6763,82.403],
    [27.7253,82.349],[27.7608,82.2698],[27.8486,82.151],[27.8638,82.1078],[27.8722,82.0898],[27.8908,82.0718],[27.906,82.0502],[27.9127,82.0286],
    [27.9161,81.9746],[27.906,81.9458],[27.8638,81.9062],[27.8486,81.8846],[27.8503,81.8558],[27.8655,81.827],[27.884,81.8018],[27.9094,81.7514],
    [27.9482,81.7118],[27.9634,81.6902],[27.9702,81.665],[27.982,81.6146],[27.9955,81.5966],[28.0141,81.5822],[28.0259,81.5606],[28.0664,81.4742],
    [28.0765,81.4598],[28.0867,81.4526],[28.0968,81.4526],[28.112,81.449],[28.1306,81.4346],[28.1475,81.4166],[28.161,81.395],[28.1677,81.3734],
    [28.166,81.359],[28.1576,81.3518],[28.1441,81.3482],[28.1323,81.3374],[28.1255,81.323],[28.1238,81.3086],[28.1289,81.2978],[28.1424,81.2978],
    [28.1458,81.2834],[28.1542,81.2762],[28.1626,81.2798],[28.1677,81.2942],[28.1914,81.2834],[28.2505,81.2258],[28.2792,81.2114],[28.3383,81.1898],
    [28.3619,81.1682],[28.372,81.1466],[28.3889,81.0458],[28.3974,80.999],[28.4075,80.9918],[28.421,80.9918],[28.4311,80.9882],[28.4362,80.9774],
    [28.4328,80.9594],[28.4328,80.9414],[28.4362,80.9198],[28.4413,80.9054],[28.4531,80.8874],[28.4666,80.8802],[28.4818,80.8802],[28.497,80.873],
    [28.5021,80.8586],[28.5021,80.8154],[28.5054,80.7974],[28.5156,80.783],[28.5493,80.7434],[28.5595,80.7254],[28.5679,80.6966],[28.5747,80.6786],
    [28.5865,80.6678],[28.6203,80.6498],[28.6287,80.6354],[28.6338,80.5994],[28.6388,80.5814],[28.6473,80.5634],[28.6557,80.5562],[28.6642,80.5562],
    [28.6726,80.5598],[28.6794,80.5562],[28.6794,80.5346],[28.6794,80.5166],[28.6709,80.4986],[28.6557,80.4878],[28.6388,80.4842],[28.5764,80.495],
    [28.5628,80.4878],[28.5713,80.4698],[28.6169,80.4266],[28.627,80.4086],[28.627,80.387],[28.6219,80.369],[28.6203,80.351],[28.627,80.3294],
    [28.6405,80.3186],[28.6895,80.2898],[28.6946,80.2826],[28.6996,80.2646],[28.703,80.2574],[28.7097,80.2502],[28.7266,80.2394],[28.7334,80.2322],
    [28.7418,80.2178],[28.7469,80.1818],[28.7537,80.1638],[28.7638,80.1458],[28.8026,80.1134],[28.8195,80.081],[28.8212,80.0738],[28.8246,80.0558],
    [28.8364,80.0378],[28.8769,80.0306],[28.8972,80.0306],[28.9158,80.0342],[28.9326,80.0414],[28.9495,80.0522],[28.9597,80.0702],[28.9681,80.0846],
    [28.9765,80.099],[28.9951,80.1062],[29.0272,80.1062],[29.0728,80.1134],[29.1099,80.1314],[29.1234,80.1638],[29.1218,80.1818],[29.1218,80.1998],
    [29.1268,80.2214],[29.1386,80.2322],[29.1555,80.2322],[29.1961,80.2142],[29.2113,80.2178],[29.2129,80.2358],[29.2045,80.2502],[29.2028,80.2574],
    [29.2687,80.279],[29.2906,80.2826],[29.3109,80.279],[29.3159,80.2718],[29.3159,80.2646],[29.3159,80.2538],[29.3278,80.2502],[29.3666,80.243],
    [29.4004,80.2214],[29.4173,80.2142],[29.4341,80.2178],[29.4409,80.2286],[29.4493,80.2574],[29.4595,80.2646],[29.4713,80.2646],[29.4781,80.2718],
    [29.4848,80.2826],[29.4949,80.2898],[29.5084,80.3114],[29.5152,80.3186],[29.5253,80.3258],[29.5304,80.3294],[29.5355,80.3258],[29.5422,80.3222],
    [29.549,80.3258],[29.5523,80.333],[29.5591,80.3438],[29.5625,80.351],[29.5844,80.3726],[29.6047,80.3834],[29.6266,80.387],[29.6537,80.3762],
    [29.679,80.3654],[29.7043,80.3546],[29.7296,80.3546],[29.7584,80.369],[29.7769,80.3942],[29.7904,80.4554],[29.8056,80.477],[29.863,80.5274],
    [29.8934,80.549],[29.9289,80.5634],[29.9475,80.5706],[29.9542,80.585],[29.9576,80.621],[29.9627,80.6426],[29.9711,80.6534],[29.9914,80.6786],
    [30.0133,80.7146],[30.0235,80.7254],[30.064,80.7542],[30.0775,80.7686],[30.1163,80.8298],[30.1433,80.8514],[30.1704,80.837],[30.1822,80.8514],
    [30.2008,80.8694],[30.2109,80.8838],[30.1974,80.8946],[30.1805,80.9018],[30.1771,80.9198],[30.1974,80.9882],[30.1974,80.9954],[30.1889,81.0062],
    [30.1721,81.0206],[30.1535,81.0314],[30.1197,81.0422],[30.0876,81.0674],[30.0724,81.0746],[30.0285,81.0854],[30.0268,81.0854],[30.0167,81.0962],
    [30.0235,81.125],[30.0235,81.1466],[30.0049,81.1934],[30.0083,81.2186],[30.0218,81.2258],[30.0505,81.2258],[30.0589,81.2402],[30.064,81.2582],
    [30.0707,81.2654],[30.0724,81.269],[30.0792,81.2726],[30.0961,81.2762],[30.1028,81.2762],[30.118,81.2654],[30.1248,81.2654],[30.1315,81.2762],
    [30.1332,81.2942],[30.1315,81.3086],[30.1332,81.323],[30.1433,81.3374],[30.1569,81.3518],[30.1737,81.359],[30.2041,81.3626],[30.2227,81.3734],
    [30.2328,81.377],[30.2413,81.377],[30.2565,81.3698],[30.2666,81.3698],[30.3004,81.3698],[30.3173,81.3698],[30.3308,81.3806],[30.3443,81.3878],
    [30.3612,81.3842],[30.3747,81.3878],[30.3798,81.4058],[30.373,81.4274],[30.3409,81.4634],[30.3325,81.4814],[30.3291,81.5102],[30.3325,81.521],
    [30.3696,81.5318],[30.3781,81.5354],[30.3831,81.5426],[30.3848,81.5642],[30.3916,81.575],[30.4,81.5822],[30.4085,81.5858],[30.4135,81.593],
    [30.4169,81.6146],[30.4101,81.6362],[30.3629,81.7586],[30.3578,81.7802],[30.3612,81.8018],[30.3679,81.8234],[30.3713,81.845],[30.3544,81.8882],
    [30.3578,81.9206],[30.3544,81.9422],[30.3477,81.9494],[30.3342,81.9638],[30.3291,81.9674],[30.3274,81.9782],[30.3291,81.989],[30.3342,81.9998],
    [30.3375,82.007],[30.3392,82.0502],[30.3375,82.0718],[30.3308,82.0898],[30.3139,82.0934],[30.2565,82.0826],[30.2312,82.0862],[30.2143,82.097],
    [30.2025,82.115],[30.194,82.1402],[30.1822,82.1546],[30.1619,82.151],[30.1248,82.1258],[30.1113,82.1294],[30.0893,82.1366],[30.0691,82.1438],
    [30.0589,82.1546],[30.0555,82.1726],[30.0623,82.1906],[30.064,82.2122],[30.0403,82.2554],[30.037,82.277],[30.037,82.295],[30.0319,82.3202],
    [30.0251,82.3274],[30.01,82.3382],[30.0032,82.349],[30.0015,82.3634],[30.0032,82.3778],[30.0032,82.3958],[29.9948,82.4102],[29.9796,82.4246],
    [29.966,82.439],[29.9542,82.457],[29.9458,82.475],[29.9323,82.5254],[29.9238,82.5434],[29.8394,82.619],[29.8293,82.637],[29.8293,82.6478],
    [29.8343,82.6658],[29.8343,82.6766],[29.8276,82.6874],[29.8191,82.6874],[29.809,82.6838],[29.7972,82.6802],[29.7803,82.691],[29.7398,82.7522],
    [29.7145,82.7702],[29.7043,82.781],[29.6993,82.7918],[29.6959,82.8062],[29.6908,82.817],[29.6773,82.8206],[29.6604,82.835],[29.6655,82.8566],
    [29.6807,82.8818],[29.6891,82.8998],[29.6841,82.9106],[29.6689,82.925],[29.6638,82.9322],[29.6621,82.943],[29.6655,82.9646],[29.6638,82.9754],
    [29.6199,83.033],[29.6098,83.0402],[29.5861,83.0546],[29.5794,83.0654],[29.5794,83.0798],[29.5912,83.087],[29.6047,83.087],[29.6148,83.0942],
    [29.6182,83.1014],[29.6233,83.1266],[29.625,83.1518],[29.625,83.1626],[29.6216,83.1734],[29.6114,83.1878],[29.6064,83.1914],[29.5929,83.195],
    [29.5895,83.1986],[29.5844,83.2058],[29.5794,83.2202],[29.576,83.231],[29.5557,83.2526],[29.5422,83.2598],[29.527,83.2634],[29.5186,83.2598],
    [29.5135,83.2526],[29.5068,83.249],[29.4949,83.2454],[29.473,83.2634],[29.4848,83.3282],[29.4612,83.3534],[29.4426,83.357],[29.4274,83.3534],
    [29.4156,83.357],[29.3936,83.3858],[29.3818,83.3894],[29.37,83.3894],[29.3565,83.393],[29.3463,83.4038],[29.3413,83.4182],[29.3328,83.429],
    [29.3058,83.4362],[29.2974,83.447],[29.2872,83.4758],[29.2754,83.4938],[29.2602,83.5046],[29.2231,83.5118],[29.2011,83.5154],[29.191,83.5154],
    [29.1842,83.5226],[29.1792,83.537],[29.1758,83.5622],[29.169,83.573],[29.1623,83.5838],[29.1555,83.6234],[29.1555,83.6378],[29.1606,83.6558],
    [29.1741,83.663],[29.1927,83.6666],[29.2096,83.6738],[29.2265,83.6954],[29.2332,83.7206],[29.2349,83.7458],[29.2315,83.771],[29.2349,83.7926],
    [29.2535,83.8394],[29.2602,83.861],[29.2636,83.8682],[29.2771,83.879],[29.2822,83.8826],[29.2889,83.915],[29.2923,83.933],[29.2923,83.9438],
    [29.2889,83.9582],[29.2839,83.969],[29.2771,83.9726],[29.2636,83.9762],[29.2704,83.987],[29.272,84.0014],[29.2704,84.0122],[29.2602,84.023],
    [29.2484,84.0338],[29.2501,84.0518],[29.2568,84.0734],[29.2568,84.0914],[29.2467,84.0986],[29.2197,84.1058],[29.2096,84.113],[29.2062,84.1274],
    [29.2079,84.1418],[29.2062,84.1562],[29.1927,84.1634],[29.1758,84.1562],[29.1606,84.1418],[29.1437,84.131],[29.1251,84.1382],[29.1049,84.1598],
    [29.0981,84.167],[29.0897,84.1706],[29.0576,84.1742],[29.0458,84.1994],[29.039,84.221],[29.0255,84.2318],[28.9411,84.2066],[28.9141,84.2246],
    [28.9006,84.2354],[28.8735,84.2858],[28.8617,84.3542],[28.8567,84.365],[28.8482,84.3758],[28.8246,84.3938],[28.8077,84.4154],[28.7992,84.4226],
    [28.7537,84.437],[28.7334,84.4514],[28.7266,84.4766],[28.7283,84.4982],[28.7216,84.5162],[28.7131,84.5306],[28.7064,84.5522],[28.6979,84.6062],
    [28.6929,84.617],[28.676,84.6242],[28.6692,84.6314],[28.6625,84.653],[28.6591,84.671],[28.6506,84.6818],[28.6051,84.6782],[28.5966,84.689],
    [28.5949,84.7358],[28.5848,84.7538],[28.5595,84.7826],[28.546,84.8006],[28.5426,84.8114],[28.5409,84.8222],[28.5443,84.8798],[28.5426,84.8906],
    [28.5375,84.9086],[28.5358,84.9194],[28.5392,84.9302],[28.5443,84.9374],[28.5679,84.9482],[28.5747,84.9554],[28.5882,84.9842],[28.5915,84.995],
    [28.5949,85.0023],[28.6034,85.0095],[28.6203,85.0203],[28.6287,85.0239],[28.6338,85.0311],[28.6388,85.0563],[28.6321,85.0743],[28.6084,85.1103],
    [28.5949,85.1607],[28.5831,85.1679],[28.5324,85.1571],[28.5257,85.1535],[28.5156,85.1463],[28.5105,85.1391],[28.5054,85.1247],[28.497,85.1175],
    [28.4919,85.1175],[28.4733,85.1139],[28.4598,85.1103],[28.4463,85.0851],[28.4362,85.0779],[28.3805,85.0851],[28.3619,85.0851],[28.3315,85.0815],
    [28.318,85.0815],[28.3045,85.0887],[28.2927,85.1103],[28.2927,85.1355],[28.3011,85.1535],[28.3045,85.1751],[28.2775,85.2075],[28.2724,85.2255],
    [28.2673,85.2435],[28.2673,85.2579],[28.269,85.2723],[28.2808,85.3011],[28.2825,85.3119],[28.2775,85.3263],[28.269,85.3335],[28.2606,85.3443],
    [28.2589,85.3623],[28.2657,85.3767],[28.2893,85.4019],[28.296,85.4163],[28.2977,85.4307],[28.2927,85.4451],[28.2792,85.4775],[28.2825,85.4991],
    [28.2825,85.5207],[28.2808,85.5423],[28.2758,85.5639],[28.264,85.5855],[28.2505,85.5999],[28.2505,85.6107],[28.2876,85.6395],[28.2944,85.6467],
    [28.3011,85.6683],[28.3062,85.6755],[28.3146,85.6755],[28.3248,85.6755],[28.3332,85.6791],[28.3349,85.6935],[28.3129,85.6971],[28.269,85.7007],
    [28.2437,85.7151],[28.2217,85.7331],[28.2032,85.7583],[28.188,85.7835],[28.1711,85.8267],[28.1593,85.8483],[28.1441,85.8627],[28.1323,85.8663],
    [28.1103,85.8735],[28.09,85.8879],[28.0816,85.8915],[28.0715,85.8915],[28.0596,85.8915],[28.036,85.8987],[28.0225,85.9095],[27.9955,85.9455],
    [27.9769,85.9563],[27.9566,85.9563],[27.9364,85.9527],[27.9161,85.9527],[27.8908,85.9635],[27.8857,85.9815],[27.8891,86.0247],[27.8874,86.0499],
    [27.8874,86.0535],[27.8891,86.0607],[27.8942,86.0751],[27.9229,86.1075],[27.9262,86.1147],[27.9381,86.1111],[27.9448,86.1075],[27.9499,86.1003],
    [27.9583,86.0967],[27.9685,86.0967],[27.9769,86.0967],[27.9853,86.0967],[27.9955,86.0895],[28.0005,86.0787],[28.0073,86.0787],[28.0141,86.0787],
    [28.0208,86.0787],[28.0394,86.0823],[28.0444,86.0859],[28.0512,86.0823],[28.0664,86.0715],[28.0765,86.0679],[28.1559,86.1543],[28.1525,86.1759],
    [28.1339,86.1867],[28.1086,86.1867],[28.0884,86.1795],[28.0715,86.1723],[28.063,86.1759],[28.0546,86.1831],[28.0444,86.1903],[28.0141,86.1975],
    [28.0022,86.2047],[27.9955,86.2191],[27.9887,86.2371],[27.987,86.2587],[27.9837,86.2767],[27.9718,86.2947],[27.9465,86.3199],[27.9398,86.3271],
    [27.9381,86.3379],[27.9414,86.3451],[27.9448,86.3523],[27.9465,86.3631],[27.9414,86.3703],[27.9178,86.4063],[27.9094,86.4243],[27.9111,86.4387],
    [27.9279,86.4747],[27.9381,86.4963],[27.9533,86.5107],[27.9718,86.5179],[27.9955,86.5179],[28.0124,86.5179],[28.0242,86.5215],[28.0343,86.5323],
    [28.0478,86.5395],[28.0613,86.5395],[28.0782,86.5395],[28.0934,86.5431],[28.1035,86.5539],[28.1069,86.5683],[28.0985,86.5827],[28.0867,86.5971],
    [28.0799,86.6115],[28.0833,86.6259],[28.1019,86.6511],[28.1069,86.6619],[28.1052,86.6799],[28.0985,86.6979],[28.0884,86.7195],[28.0765,86.7303],
    [28.0647,86.7375],[28.0343,86.7339],[28.0208,86.7411],[28.0124,86.7699],[28.0141,86.8419],[27.9955,86.8671],[27.9702,86.8779],[27.955,86.8923],
    [27.9448,86.9139],[27.9431,86.9391],[27.9482,86.9715],[27.9499,86.9823],[27.9533,86.9895],[27.9516,87.0075],[27.9381,87.0291],[27.9077,87.0615],
    [27.8452,87.1155],[27.8266,87.1551],[27.8249,87.1803],[27.83,87.2343],[27.8165,87.2919],[27.8283,87.3135],[27.8469,87.3351],[27.8553,87.3639],
    [27.8486,87.3855],[27.8351,87.3819],[27.8199,87.3675],[27.8047,87.3675],[27.8047,87.3855],[27.8266,87.4755],[27.8351,87.5151],[27.8368,87.5331],
    [27.8317,87.5511],[27.8266,87.5547],[27.8199,87.5583],[27.8114,87.5655],[27.8047,87.5727],[27.8047,87.5907],[27.8199,87.6195],[27.8232,87.6375],
    [27.8199,87.6591],[27.8131,87.6771],[27.8064,87.6987],[27.808,87.7275],[27.8199,87.7563],[27.8401,87.7815],[27.8638,87.7995],[27.8908,87.8139],
    [27.906,87.8247],[27.9077,87.8355],[27.8992,87.8571],[27.8959,87.9363],[27.8925,87.9435],[27.8823,87.9651],[27.8807,87.9795],[27.8823,87.9903],
    [27.8925,88.0191],[27.8942,88.0299],[27.8857,88.0515],[27.8655,88.0947],[27.8604,88.1199]
  ];
  // ISC International Seismograph Station Registry, doi:10.31905/EL3FQQ40
  // Nepal entries, December 2026, excluding closed records. Status is registry
  // metadata only. [code, name, lat, lon, elevation metres, listed open].
  var stations = [
    ["BADN","Badegauja",28.733,81.167,1556,0],
    ["BAYN","Bayana",29.47,81.2,3050,1],
    ["BHMN","Bhimchula",28.656,81.714,2283,1],
    ["BNGN","",27.7176,83.1757,170,0],
    ["CHA","Chatra",26.8333,87.1667,161,0],
    ["DANN","Dangsing",28.35,83.76,2500,1],
    ["DARC","",29.6987,80.5435,1435.9,0],
    ["DMN","Daman",27.609,85.106,2225,1],
    ["DUMJ","",27.3847,85.7989,860,0],
    ["EVN","Everest",27.95681,86.81669,5037,0],
    ["GBAN","Gaibana",28.68,81.614,2120,0],
    ["GHAN","Ghanteswor",29.18,80.63,2450,1],
    ["GJRN","Ganjari",29.48,80.74,2934,0],
    ["GKN","Gorkha",28.003,84.637,1478,1],
    ["GNKN","Gaynekanda",28.633,81.331,1334,0],
    ["GUN","Gumba",27.9106,85.8794,2900,1],
    ["HARN","Harre",28.42,81.67,1230,0],
    ["JIRN","Jiri",27.66,86.19,3064,1],
    ["JOMS","",28.8292,83.9756,3282.8,0],
    ["JUML","",29.4057,81.9724,2541.3,0],
    ["KHAD","",27.2769,87.2833,964.6,0],
    ["KKN","Kakani",27.79,85.28,1920,1],
    ["KOLN","Koldanda",27.77,83.6,1830,1],
    ["KTMD","",27.7188,85.3167,1350,0],
    ["LAMJ","",28.2806,84.3074,2084.7,0],
    ["LGAT","Lohaghat",29.45,81.83333,null,0],
    ["MEGN","Megha",28.71,82.34,2740,0],
    ["ODAN","Odare",26.86,87.39,2045,1],
    ["PKI","Pulchoki",27.571,85.409,2758,1],
    ["PKIN","Phulchoki",27.577,85.3965,2300,1],
    ["PUSN","Pusma",28.875,81.271,1524,0],
    ["PYUN","Piuthan",28.1,82.99,1867,1],
    ["RAMN","Ramite",26.95,86.6,2134,1],
    ["RASU","",28.1558,85.2558,2438.7,0],
    ["TAPN","Taplejung",27.35,87.71,2530,1],
    ["TLIN","TLI",29.806,80.616,708,0],
    // EarthScope MDA https://ds.iris.edu/mda/NQ/KTNP2/ (instrument epoch only).
    ["NQ.KTNP2","Kathmandu",27.711941,85.315002,1310,0,"USGS NetQuakes"]
  ];
  var stationLayer, stationMarkers = {}, fitButton, countryBounds;
  function inNepal(lon, lat) {
    var inside = false;
    for (var i = 0, j = border.length - 1; i < border.length; j = i++) {
      var a = border[i], b = border[j];
      if ((a[0] > lat) !== (b[0] > lat) &&
          lon < (b[1] - a[1]) * (lat - a[0]) / (b[0] - a[0]) + a[1]) inside = !inside;
    }
    return inside;
  }
  function fitNepal() {
    if (state.region !== "nepal") return;
    map.setMinZoom(1);
    map.fitBounds(countryBounds, { padding: [22, 26], animate: false });
    map.setMinZoom(map.getZoom());
  }
  function revealMap() {
    var el = map.getContainer(), rect = el.getBoundingClientRect();
    if (rect.bottom < 140 || rect.top > window.innerHeight - 140) el.scrollIntoView({ block: "center" });
  }
  function initGeography() {
    countryBounds = L.latLngBounds(border);
    map.createPane("countryMask").style.zIndex = 410;
    map.getPane("countryMask").style.pointerEvents = "none";
    map.createPane("sensors").style.zIndex = 420;
    map.createPane("events").style.zIndex = 430;
    stationLayer = L.layerGroup();
    var fit = L.control({position:"topright"});
    fit.onAdd = function () {
      fitButton = L.DomUtil.create("button", "country-fit");
      fitButton.type = "button";
      L.DomEvent.disableClickPropagation(fitButton);
      fitButton.onclick = function () { map.closePopup(); fitNepal(); };
      return fitButton;
    };
    fit.addTo(map);
    map.on("resize", fitNepal);
    document.getElementById("stationPicker").onchange = function () {
      var marker = stationMarkers[this.value];
      if (!marker) return;
      if (currentWaveStop) currentWaveStop();
      revealMap();
      map.setView(marker.getLatLng(), Math.max(map.getZoom(), 10), { animate:false });
      marker.openPopup();
    };
  }
  function drawStations() {
    var local = state.region === "nepal", visible = local && state.stations;
    fitButton.hidden = !local;
    fitButton.textContent = T("map.fit");
    document.getElementById("btnStations").hidden = !local;
    document.getElementById("stationPanel").hidden = !visible;
    stationLayer.clearLayers();
    stationMarkers = {};
    if (!visible) return;
    stationLayer.addTo(map);
    var picker = document.getElementById("stationPicker"), open = 0;
    picker.replaceChildren(new Option(T("map.choose"), ""));
    stations.forEach(function (s) {
      var label = s[0] + (s[1] ? " · " + s[1] : "");
      var status = T(s[5] ? "map.open" : "map.unknown");
      open += s[5];
      picker.add(new Option(label + " — " + status, s[0]));
      var marker = L.marker([s[2], s[3]], {
        pane: "sensors", title: label, keyboard: false,
        icon: L.divIcon({className: "sensor" + (s[5] ? "" : " unconfirmed"), iconSize:[18,18]})
      }).bindTooltip(label).bindPopup('<div class="lpop"><b>' + esc(label) + '</b><br>' +
        dg(s[2] + '° N · ' + s[3] + '° E' + (s[4] != null ? ' · ' + s[4] + ' m' : '')) +
        '<br>' + (s[6] || 'ISC') + ' · ' + status + '<br><span class="sub">' + T("map.snapshot") + '</span></div>');
      marker.on("popupopen", function () { picker.value = s[0]; });
      marker.on("popupclose", function () { if (picker.value === s[0]) picker.value = ""; });
      stationMarkers[s[0]] = marker.addTo(stationLayer);
    });
    document.getElementById("stationCount").textContent = dg(stations.length);
    document.getElementById("stationKey").innerHTML = '<b>▲</b> ' + dg(open) + ' ' + T("map.open") +
      ' &nbsp; <b>△</b> ' + dg(stations.length - open) + ' ' + T("map.unknown");
  }
  function drawRegionOutline() {
    map.closePopup();
    map.stop();
    map.setMaxBounds(null);
    map.setMinZoom(1);
    if (nepalMask) { map.removeLayer(nepalMask); nepalMask = null; }
    if (youLayer && state.region === "nepal" && youLoc && !inNepal(youLoc.lon, youLoc.lat)) youLayer.clearLayers();
    if (state.region === "nepal") {
      fitNepal();
      map.setMaxBounds(countryBounds.pad(0.18));
      nepalMask = L.polygon([[[-85,-180],[-85,180],[85,180],[85,-180]], border], {
        pane:"countryMask", interactive:false, color:"#6696aa", weight:1.5,
        fillColor:"var(--bg)", fillOpacity:1, fillRule:"evenodd", smoothFactor:0.3
      }).addTo(map);
    } else {
      var r = REGIONS[state.region];
      map.setView(r.center, r.zoom, { animate:false });
    }
    drawStations();
  }

  function setStatus(html, spinning) {
    var el = document.getElementById("mapStatus");
    if (el) el.innerHTML = (spinning ? '<span class="spinner"></span>' : "") + html;
  }

  function youLine(e) {
    if (!youLoc || typeof e.lat !== "number") return "";
    var d = haversineKm(youLoc.lat, youLoc.lon, e.lat, e.lon);
    return '<br><span class="sub" style="color:var(--accent-2)">' + T("map.youline")
      .replace("{d}", dg(Math.round(d))).replace("{p}", dg(Math.max(1, Math.round(d / 8))))
      .replace("{s}", dg(Math.max(1, Math.round(d / 4.6)))) + '</span>';
  }
  function popupHTML(e) {
    var color = magColor(e.mag);
    if (e.notable) {
      var name = window.EQ.getLang() === "ne" ? e.name_ne : e.name_en;
      var sum = window.EQ.getLang() === "ne" ? e.summary_ne : e.summary_en;
      return '<div class="lpop"><span class="m" style="color:' + color + '">' + dg("M " + e.mag.toFixed(1)) + '</span> · ' + dg(e.year) + (e.time ? ' <span class="sub">(' + T("u.bs") + ' ' + dg(window.EQ.bsYear(e.time)) + ')</span>' : '') +
        '<br><b>' + name + '</b><br>' +
        (e.deaths ? '<span class="sub">' + dg(e.deaths.toLocaleString()) + ' ' + T("map.deaths") + '</span><br>' : '') +
        '<span style="font-size:.82rem;color:var(--ink-soft)">' + sum + '</span>' + youLine(e) +
        (e.url ? '<br><a href="' + e.url + '" target="_blank" rel="noopener">' + T("map.viewusgs") + " →</a>" : "") + '</div>';
    }
    return '<div class="lpop"><span class="m" style="color:' + color + '">' + dg("M " + (e.mag != null ? e.mag.toFixed(1) : "?")) +
      '</span><br><b>' + esc(PL(e.place || "—")) + '</b><br><span class="sub">' + T("map.depth") + ": " +
      dg((e.depth != null ? e.depth.toFixed(0) : "?") + " km") + " · " + fmtLocal(e.time) + '</span>' +
      (e.mmi != null ? '<br><span class="sub">' + T("map.mmi") + ": " + dg(e.mmi.toFixed(1)) + '</span>' : "") +
      (e.felt != null && e.felt > 0 ? '<br><span class="sub">' + T("map.felt") + ": " + dg(e.felt) + (e.cdi != null ? " · " + T("map.cdi") + " " + dg(e.cdi.toFixed(1)) : "") + '</span>' : "") +
      youLine(e) +
      (e.url ? '<br><a href="' + e.url + '" target="_blank" rel="noopener">' + (e.source === "EMSC" ? T("map.viewemsc") : T("map.viewusgs")) + " →</a>" : "") +
      (e.url && e.source !== "EMSC" ? '<br><a href="' + e.url + '/tellus" target="_blank" rel="noopener" style="color:var(--accent)">' + T("map.dyfi") + "</a>" : "") + "</div>";
  }

  function render(list) {
    phase = "ready";
    updateSourceBadge();
    stateToHash();
    current = list;
    latestSummary(list[0]);
    markerLayer.clearLayers();
    if (clusterLayer) clusterLayer.clearLayers();
    var useCluster = state.source === "catalog" && clusterLayer;
    if (useCluster) { if (!map.hasLayer(clusterLayer)) clusterLayer.addTo(map); }
    else if (clusterLayer && map.hasLayer(clusterLayer)) map.removeLayer(clusterLayer);
    var target = useCluster ? clusterLayer : markerLayer;
    markersById = Object.create(null);
    var box = document.getElementById("quakeList");
    box.innerHTML = "";

    if (!list.length) {
      box.innerHTML = '<div style="padding:26px 18px;color:var(--ink-faint)">' + T("map.empty") + "</div>";
      buildHeat([]);
      if (pendingFocus) { pendingFocus = null; toast(T("map.eqgone")); }
      setStatus(dg(0) + " " + T("map.quakes"), false);
      return;
    }

    var maxMag = -Infinity;
    list.forEach(function (e, i) {
      var color = magColor(e.mag);
      var m = L.circleMarker([e.lat, e.lon], {
        pane: "events", radius: magRadius(e.mag, e.notable),
        color: e.notable ? "#fff" : "rgba(255,255,255,.65)",
        weight: e.notable || (i === 0 && isLive()) ? 3 : 1, fillColor: color, fillOpacity: .8
      });
      m.bindPopup(popupHTML(e));
      m.on("click", function () { playWave(e.lat, e.lon, e.mag); });
      m.addTo(target);
      var key = e.id || ("n" + i);
      m._eq = e;
      markersById[key] = m;
      if (e.mag != null && e.mag > maxMag) maxMag = e.mag;

      var sub = e.notable
        ? (dg(e.year) + (e.deaths ? " · " + dg(e.deaths.toLocaleString()) + " " + T("map.deaths") : ""))
        : (T("map.depth") + " " + dg((e.depth != null ? e.depth.toFixed(0) : "?") + " km") + " · " + window.EQ.fmtAgo(e.time));
      var place = esc(e.notable ? (window.EQ.getLang() === "ne" ? e.name_ne : e.name_en) : PL(e.place || "—"));

      var item = document.createElement("button");
      item.type = "button";
      item.className = "quake-item";
      item.innerHTML = '<div class="mag-badge" style="background:' + color + '">' +
        dg(e.mag != null ? e.mag.toFixed(1) : "?") + '</div><div class="quake-meta"><div class="place">' +
        place + '</div><div class="sub">' + (e.source ? eventSource(e) + " · " : "") + sub + "</div></div>";
      item.addEventListener("click", function () {
        revealMap();
        map.setView([e.lat, e.lon], Math.max(map.getZoom(), 9), { animate:false });
        if (useCluster) clusterLayer.zoomToShowLayer(m, function () { m.openPopup(); });
        else m.openPopup();
        playWave(e.lat, e.lon, e.mag);
      });
      box.appendChild(item);
    });

    if (isLive()) target.getLayers()[0].bringToFront();
    var label = state.source === "notable" ? T("map.events") : T("map.quakes");
    if (window.EQ.getLang() === "en" && list.length === 1) label = label.replace(/s$/, "");
    setStatus(dg(list.length) + " " + label +
      (maxMag > -Infinity ? " · " + T("map.largest") + " " + dg("M" + maxMag.toFixed(1)) : ""), false);

    buildHeat(list);
    if (platesLayer && state.plates) platesLayer.bringToFront();
    if (isLive()) list.forEach(function (e) { if (e.id) seenLive[e.id] = 1; if (e.emscId) seenLive[e.emscId] = 1; });

    // Deep link from the homepage feed: focus one quake and open its popup.
    if (pendingFocus) {
      var fid = pendingFocus;
      var fm = markersById[fid];
      pendingFocus = null;                 // one attempt only — never hijack a later re-render
      if (!fm) {
        try { toast(T("map.eqgone")); } catch (e) {}
      }
      if (fm) {
      var fll = fm.getLatLng();
      map.setView(fll, Math.max(map.getZoom() || 0, 9), { animate: true });
      setTimeout(function () {
        var show = function () {
          if (markersById[fid] !== fm) return;
          fm.openPopup();
          if (fm._eq) playWave(fm._eq.lat, fm._eq.lon, fm._eq.mag);   // same HUD as a direct marker tap
        };
        if (clusterLayer && state.source === "catalog" && clusterLayer.zoomToShowLayer) {
          try { clusterLayer.zoomToShowLayer(fm, show); } catch (e) { show(); }
        } else { show(); }
      }, 320);
      }
    }
    stateToHash();
  }

  function inRegion(lon, lat) {
    var R = REGIONS[state.region];
    return lat >= R.minLat && lat <= R.maxLat && lon >= R.minLon && lon <= R.maxLon;
  }
  function withinView(list) {
    // A homepage deep link can refer to an event across the border.
    if (state.region !== "nepal") return list;
    if (pendingFocus && list.some(function (e) { return e.id === pendingFocus && !inNepal(e.lon, e.lat); })) {
      state.region = "south";
      syncControlsToState();
      load();
      return null;
    }
    return list.filter(function (e) { return inNepal(e.lon, e.lat); });
  }

  function getLocal(path) {
    if (cache[path]) return Promise.resolve(cache[path]);
    return fetch(path).then(function (r) { if (!r.ok) throw new Error("nf"); return r.json(); })
      .then(function (j) { cache[path] = j; return j; });
  }
  // Prefer inline embedded data (works offline / via file://), else fetch the file.
  function getData(key, path) {
    var w = window.EQData ? window.EQData.whenReady() : Promise.resolve();
    return w.then(function () {
      if (window.EQ_DATA && window.EQ_DATA[key]) return window.EQ_DATA[key];
      return getLocal(path);
    });
  }

  function parseUSGS(data) {
    return (data.features || []).filter(function (f) {
      var c = f.geometry && f.geometry.coordinates; return c && inRegion(c[0], c[1]);
    }).map(function (f) {
      var c = f.geometry.coordinates, p = f.properties;
      return { id: f.id, lat: c[1], lon: c[0], depth: c[2], mag: p.mag, place: p.place, time: p.time, url: p.url, mmi: p.mmi, felt: p.felt, cdi: p.cdi, source: "USGS" };
    }).sort(function (a, b) { return b.time - a.time; });
  }
  function parseEMSC(data) {
    return (data.features || []).map(function (f) {
      var c = (f.geometry && f.geometry.coordinates) || [], p = f.properties || {};
      var t = typeof p.time === "number" ? p.time : Date.parse(p.time);
      return { id: f.id || p.unid, lat: c[1], lon: c[0],
        depth: p.depth != null ? Math.abs(p.depth) : (c[2] != null ? Math.abs(c[2]) : null),
        mag: (p.mag != null ? p.mag : p.magnitude), place: p.flynn_region || p.region || "—", time: t,
        url: p.unid ? "https://www.seismicportal.eu/eventdetails.html?unid=" + p.unid : null, source: "EMSC" };
    }).filter(function (e) { return e.lat != null && e.lon != null && !isNaN(e.time) && inRegion(e.lon, e.lat); })
      .sort(function (a, b) { return b.time - a.time; });
  }
  // Month also covers deep links from the regional feed.
  function sourceFeed(source) {
    if (source === "emsc") {
      var R = REGIONS[state.region], days = state.period === "month" ? 30 : (state.period === "day" ? 1 : 7);
      var start = new Date(Date.now() - days * 86400000).toISOString().slice(0, 19);
      var params = "format=json&orderby=time&limit=900&minmagnitude=" + state.mag + "&starttime=" + start
        + (state.region === "world" ? "" : "&minlatitude=" + R.minLat + "&maxlatitude=" + R.maxLat + "&minlongitude=" + R.minLon + "&maxlongitude=" + R.maxLon);
      var url = window.EQ_EMSC_URL ? window.EQ_EMSC_URL(params) : "https://www.seismicportal.eu/fdsnws/event/1/query?" + params;
      return { url: url, parse: parseEMSC };
    }
    return { url: window.EQ_FEED_URL(state.mag + "_" + state.period), parse: parseUSGS };
  }

  function isLive() { return state.source === "latest" || state.source === "live" || state.source === "emsc"; }
  function updateSourceBadge() {
    var badge = document.getElementById("sourceBadge");
    if (!badge) return;
    badge.classList.toggle("live", isLive() && phase === "ready");
    badge.textContent = phase === "error" ? T("map.unavailable") :
      phase === "loading" ? T("map.loading") : T(isLive() ? "map.live" : "src." + state.source);
  }
  function mergeReports(usgs, emsc) {
    // Match only across agencies and at most once, so a sequence reported
    // twice by a single network retains both events. Keep the USGS solution.
    var combined = usgs.slice(), matched = new Set();
    emsc.forEach(function (event) {
      var other = usgs.find(function (u) {
        return Math.abs(u.time - event.time) < 30000 && !matched.has(u) &&
          haversineKm(u.lat, u.lon, event.lat, event.lon) < 50;
      });
      if (other) { matched.add(other); other.alsoEMSC = true; other.emscId = event.id; }
      else combined.push(event);
    });
    return combined.sort(function (a,b) { return b.time - a.time; });
  }
  function fetchEvents() {
    if (activeFeed) activeFeed.abort();
    var controller = activeFeed = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 15000);
    function read(source) {
      var f = sourceFeed(source);
      var response = window.EQ_FETCH_FEED ? window.EQ_FETCH_FEED(f.url, controller.signal) : fetch(f.url, { signal: controller.signal });
      return response.then(function (r) {
        if (!r.ok) throw new Error("http");
        return r.status === 204 ? { features: [] } : r.json();
      }).then(function (data) {
        if (!Array.isArray(data.features)) throw new Error("Invalid feed");
        return f.parse(data).filter(function (e) {
          return Number.isFinite(e.time) && Number.isFinite(e.mag) && e.mag >= Number(state.mag);
        });
      });
    }
    var result = state.source !== "latest" ? read(state.source) :
      Promise.all([read("live").catch(function () { return null; }), read("emsc").catch(function () { return null; })])
      .then(function (feeds) {
        if (!feeds[0] && !feeds[1]) throw new Error("No feeds");
        if (activeFeed === controller) missing = !feeds[0] ? "USGS" : !feeds[1] ? "EMSC" : "";
        return mergeReports(feeds[0] || [], feeds[1] || []);
      });
    return result.finally(function () { clearTimeout(timer); });
  }
  function eventSource(e) { return e.alsoEMSC ? "USGS + EMSC" : e.source; }
  function latestSummary(e) {
    var card = document.getElementById("mostRecent"), partial = document.getElementById("partialFeed");
    var messages = [];
    if (missing) messages.push(T("map.partial") + " · " + missing);
    if (!e && phase === "ready") messages.push(T("map.empty"));
    if (phase === "error") messages.push(T("map.error"));
    partial.hidden = !messages.length;
    partial.textContent = messages.join(" · ");
    card.hidden = !e || !isLive();
    if (card.hidden) { card.replaceChildren(); card.onclick = null; return; }
    card.style.setProperty("--mag", magColor(e.mag));
    card.innerHTML = '<strong>M' + dg(e.mag.toFixed(1)) + '</strong><small>' +
      T("map.newest") + ' · ' + eventSource(e) + '</small><b>' + esc(PL(e.place)) +
      '</b><small>' + fmtLocal(e.time) + '</small>';
    card.onclick = function () { document.querySelector("#quakeList button").click(); };
  }
  function clearResults() {
    if (currentWaveStop) currentWaveStop();
    current = [];
    missing = "";
    latestSummary(null);
    markersById = Object.create(null);
    markerLayer.clearLayers();
    if (clusterLayer) clusterLayer.clearLayers();
    buildHeat([]);
    document.getElementById("quakeList").replaceChildren();
  }
  function load() {
    if (!map) return;
    var id = ++requestId;
    if (activeFeed) activeFeed.abort();
    function failed() { if (id === requestId) fail(); }
    phase = "loading";
    clearResults();
    updateSourceBadge();
    stateToHash();
    drawRegionOutline();
    setStatus(T("map.loading"), true);
    if (isLive()) {
      fetchEvents().then(function (list) { if (id === requestId) renderRegion(list); }).catch(failed);
    } else if (state.source === "catalog") {
      getData("catalog", "data/nepal_earthquakes.geojson").then(function (fc) {
        if (id !== requestId) return;
        var list = fc.features.filter(function (f) {
          var c = f.geometry.coordinates; return inRegion(c[0], c[1]);
        }).map(function (f) {
          var c = f.geometry.coordinates, p = f.properties;
          return { id: f.id || p.id, lat: c[1], lon: c[0], depth: c[2], mag: p.mag, place: p.place, time: p.time, url: p.url };
        }).sort(function (a, b) { return b.time - a.time; });
        renderRegion(applyFilters(list));
      }).catch(failed);

    } else { // notable
      getData("notable", "data/notable_earthquakes.geojson").then(function (fc) {
        if (id !== requestId) return;
        var list = fc.features.map(function (f) {
          var c = f.geometry.coordinates, p = f.properties;
          return { lat: c[1], lon: c[0], mag: p.mag, notable: true, year: p.year, deaths: p.deaths, url: p.usgs_url,
                   name_en: p.name_en, name_ne: p.name_ne, summary_en: p.summary_en, summary_ne: p.summary_ne, time: null };
        }).sort(function (a, b) { return b.year - a.year; });
        renderRegion(list);
      }).catch(failed);
    }
  }

  function renderRegion(list) {
    var filtered = withinView(list);
    if (filtered) render(filtered);
  }
  function fail() {
    phase = "error";
    clearResults();
    updateSourceBadge();
    setStatus(T("map.error"), false);
    var retry = document.createElement("button");
    retry.className = "btn btn-outline";
    retry.type = "button";
    retry.textContent = T("map.retry");
    retry.addEventListener("click", load);
    document.getElementById("quakeList").appendChild(retry);
  }

  /* ---------- Live auto-refresh + new-quake toast ---------- */
  function toast(html) {
    var el = document.getElementById("eqToast");
    if (!el) { el = document.createElement("div"); el.id = "eqToast"; el.className = "eq-toast"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite"); document.body.appendChild(el); }
    el.innerHTML = '<span class="dot"></span><span>' + html + "</span>";
    el.classList.add("show");
    clearTimeout(el._t); el._t = setTimeout(function () { el.classList.remove("show"); }, 6500);
  }
  function autoRefreshLive() {
    if (!isLive() || document.hidden || phase === "loading") return;
    if (phase === "error") { load(); return; }
    var id = ++requestId;
    fetchEvents().then(function (list) {
      if (id !== requestId) return;
      list = withinView(list);
      if (!list) return;
      var newest = current.length ? current[0].time : 0;
      var fresh = list.filter(function (e) { return e.time > newest && e.id && !seenLive[e.id] && !seenLive[e.emscId]; });
      render(list);
      if (fresh.length) { if (sndOn()) chirp(); var n = fresh[0]; toast("<b>" + T("map.new") + ":</b> " + dg("M" + (n.mag != null ? n.mag.toFixed(1) : "?")) + " — " + esc(PL(n.place))); }
    }).catch(function () { if (id === requestId) fail(); });
  }
  function manageAutoRefresh() {
    if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    if (isLive()) liveTimer = setInterval(autoRefreshLive, 120000);
  }

  // Educational replay only. These constant speeds and shading are illustrative.
  var waveAnimId = 0, currentWaveStop = null;
  function playWave(lat, lon, mag) {
    if (typeof lat !== "number") return;
    if (mag == null) mag = 5;
    if (currentWaveStop) currentWaveStop();             // dismiss any wave already playing
    if (!waveLayer) waveLayer = L.layerGroup().addTo(map);
    waveLayer.clearLayers();
    var orphan = map.getContainer().querySelector(".wave-hud");
    if (orphan) orphan.parentNode.removeChild(orphan);
    var myId = ++waveAnimId;

    var vP = 8.0, vS = 4.6;                                   // km/s — regional crustal averages
    var SIM = 72;                                             // seconds of real-time animation (>= 60)
    var feltKm = Math.min(500, 12 * Math.pow(10, 0.30 * (mag - 3))); // strong-shaking radius ~ magnitude
    var accent = magColor(mag);

    var feltDisk = L.circle([lat, lon], { radius: 0, stroke: false, fillColor: accent, fillOpacity: 0.10 }).addTo(waveLayer);
    var sRing = L.circle([lat, lon], { radius: 0, color: accent, weight: 3, fill: false, opacity: 0.9 }).addTo(waveLayer);
    var pRing = L.circle([lat, lon], { radius: 0, color: "#9ecbff", weight: 1.5, dashArray: "4 5", fill: false, opacity: 0.85 }).addTo(waveLayer);
    var epi = L.circleMarker([lat, lon], { radius: 5, color: "#fff", weight: 2, fillColor: accent, fillOpacity: 1 }).addTo(waveLayer);

    var hud = document.createElement("div");
    hud.className = "wave-hud";
    hud.innerHTML = '<b>' + T("map.replay") + " · " + dg("M " + mag.toFixed(1)) + '</b><span><i class="wd wp"></i>' + T("map.pwave") + ' <u id="wpk">' + dg("0") + '</u> ' + T("u.km") + '</span>' +
      '<span><i class="wd ws"></i>' + T("map.swave") + ' <u id="wsk">' + dg("0") + '</u> ' + T("u.km") + '</span><span class="wt"><u id="wts">' + dg("0") + '</u> ' + T("u.s") + '</span>' +
      '<button type="button" class="wave-x" aria-label="' + T("map.stopwave") + '" title="' + T("map.stopwave") + ' (Esc)">✕</button>';
    map.getContainer().appendChild(hud);
    var wpk = hud.querySelector("#wpk"), wsk = hud.querySelector("#wsk"), wts = hud.querySelector("#wts");

    function stop() {
      waveAnimId++;                                      // halt the animation loop
      if (waveLayer) waveLayer.clearLayers();
      if (hud.parentNode) hud.parentNode.removeChild(hud);
      document.removeEventListener("keydown", onKey);
      if (currentWaveStop === stop) currentWaveStop = null;
    }
    function onKey(e) { if (e.key === "Escape" || e.key === "Esc") stop(); }
    document.addEventListener("keydown", onKey);
    hud.querySelector(".wave-x").addEventListener("click", stop);
    currentWaveStop = stop;

    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      pRing.setRadius(vP * SIM * 1000); sRing.setRadius(vS * SIM * 1000); feltDisk.setRadius(feltKm * 1000);
      if (wpk) wpk.textContent = dg(Math.round(vP * SIM)); if (wsk) wsk.textContent = dg(Math.round(vS * SIM)); if (wts) wts.textContent = dg(SIM);
      return;
    }

    var start = performance.now();
    function step(now) {
      if (myId !== waveAnimId) return;                       // a newer wave took over
      var te = (now - start) / 1000;                         // real seconds elapsed
      var pr = vP * te, sr = vS * te;                        // wavefront radii (km)
      pRing.setRadius(pr * 1000);
      sRing.setRadius(sr * 1000);
      feltDisk.setRadius(Math.min(sr, feltKm) * 1000);
      feltDisk.setStyle({ fillOpacity: 0.13 * Math.max(0, 1 - sr / (feltKm * 1.7)) });
      pRing.setStyle({ opacity: Math.max(0.12, 0.85 - pr / 1500) });
      sRing.setStyle({ opacity: Math.max(0.18, 0.95 - sr / 950) });
      epi.setStyle({ radius: 5 + 2.2 * Math.abs(Math.sin(te * 5)) });
      if (wpk) wpk.textContent = dg(Math.round(pr));
      if (wsk) wsk.textContent = dg(Math.round(sr));
      if (wts) wts.textContent = dg(te.toFixed(0));
      if (te < SIM) { requestAnimationFrame(step); return; }
      var fadeStart = now;
      (function fade(n2) {
        if (myId !== waveAnimId) return;
        var k = 1 - (n2 - fadeStart) / 1400;
        if (k <= 0) { stop(); return; }
        pRing.setStyle({ opacity: 0.5 * k }); sRing.setStyle({ opacity: 0.65 * k });
        feltDisk.setStyle({ fillOpacity: 0.13 * k }); hud.style.opacity = k;
        requestAnimationFrame(fade);
      })(now);
    }
    requestAnimationFrame(step);
  }

  /* ---------- "Quakes near me" (geolocation) ---------- */
  function haversineKm(aLat, aLon, bLat, bLon) {
    var R = 6371, toRad = function (d) { return d * Math.PI / 180; };
    var dLat = toRad(bLat - aLat), dLon = toRad(bLon - aLon);
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function nearMe() {
    if (!navigator.geolocation) { toast(T("map.geoerr")); return; }
    toast(T("map.locating"));
    navigator.geolocation.getCurrentPosition(function (pos) {
      var la = pos.coords.latitude, lo = pos.coords.longitude;
      if (state.region === "nepal" && !inNepal(lo, la)) { toast(T("map.outside")); return; }
      youLoc = { lat: la, lon: lo };
      if (current && current.length) render(current.slice());   // rebuild popups with distance/arrival lines
      if (!youLayer) youLayer = L.layerGroup().addTo(map);
      youLayer.clearLayers();
      L.circle([la, lo], { radius: 30000, color: "#3b82f6", weight: 1, fillColor: "#3b82f6", fillOpacity: 0.06 }).addTo(youLayer);
      L.circleMarker([la, lo], { radius: 8, color: "#fff", weight: 2, fillColor: "#3b82f6", fillOpacity: 1 })
        .bindPopup(T("map.you")).addTo(youLayer).openPopup();
      map.setView([la, lo], 7);
      if (current && current.length) {
        var best = null, bd = Infinity;
        current.forEach(function (e) { var d = haversineKm(la, lo, e.lat, e.lon); if (d < bd) { bd = d; best = e; } });
        if (best) {
          var place = best.notable ? (window.EQ.getLang() === "ne" ? best.name_ne : best.name_en) : best.place;
          toast(T("map.nearest") + ": " + dg("M" + (best.mag != null ? best.mag.toFixed(1) : "?")) + " — " + dg(Math.round(bd) + " km") + " · " + esc(place));
        }
      }
    }, function () { toast(T("map.geoerr")); }, { timeout: 8000, enableHighAccuracy: false });
  }

  /* ---------- Heatmap ---------- */
  function heatIntensity(m) {
    if (m == null) return 0.2;
    return Math.max(0.15, Math.min(1, (m - 3.5) / 4.5));
  }
  function buildHeat(list) {
    if (heatLayer) { map.removeLayer(heatLayer); heatLayer = null; }
    if (!list.length || !state.heat || typeof L.heatLayer !== "function") return;
    var pts = list.map(function (e) { return [e.lat, e.lon, heatIntensity(e.mag)]; });
    heatLayer = L.heatLayer(pts, {
      radius: 24, blur: 18, minOpacity: 0.25, max: 1.0,
      gradient: { 0.2: "#22d3ee", 0.4: "#34D399", 0.6: "#FBBF24", 0.8: "#FB923C", 1.0: "#EF4444" }
    }).addTo(map);
    if (heatLayer._canvas) heatLayer._canvas.style.pointerEvents = "none";
  }

  /* ---------- Tectonic plate boundaries ---------- */
  function ensurePlates() {
    if (platesLayer) return;
    var data = PLATES; // authoritative inline data (includes MFT boundary + MBT/MCT faults)
    platesLayer = L.geoJSON(data, {
      style: function (f) {
        var k = f.properties && f.properties.kind;
        if (k === "transform") return { color: "#22d3ee", weight: 3, opacity: .9, dashArray: "7 6", lineCap: "round" };
        if (k === "fault") return { color: "#fbbf24", weight: 1.8, opacity: .8, dashArray: "2 6", lineCap: "round" };
        return { color: "#f59e0b", weight: 3, opacity: .95, lineCap: "round" };
      },
      onEachFeature: function (f, layer) {
        var p = f.properties || {};
        var nm = window.EQ.getLang() === "ne" ? p.name_ne : p.name_en;
        if (nm) layer.bindTooltip(nm, { sticky: true, className: "plate-tip" });
      }
    });
    applyPlates();
  }
  function applyPlates() {
    if (!platesLayer) return;
    if (state.plates) { platesLayer.addTo(map); platesLayer.bringToFront(); }
    else if (map.hasLayer(platesLayer)) map.removeLayer(platesLayer);
  }
  function refreshPlates() { // rebuild for language change
    if (platesLayer && map.hasLayer(platesLayer)) map.removeLayer(platesLayer);
    platesLayer = null;
    ensurePlates();
  }

  /* ---------- Date / magnitude filters (catalogue) ---------- */
  function applyFilters(list) {
    var from = state.dateFrom, to = state.dateTo, fm = Number(state.fmag) || 0;
    if (from == null && to == null && !fm) return list;
    return list.filter(function (e) {
      if (fm && (e.mag == null || e.mag < fm)) return false;
      if (e.time == null) return true;
      if (from != null && e.time < from) return false;
      if (to != null && e.time > to) return false;
      return true;
    });
  }
  function todayStr() { return new Date().toISOString().slice(0, 10); }
  function clearPreset() { var seg = document.getElementById("segPreset"); if (seg) seg.querySelectorAll("button").forEach(function (x) { x.classList.remove("active"); }); }
  function wireDates() {
    var f = document.getElementById("dateFrom"), to = document.getElementById("dateTo");
    if (f) { f.max = todayStr(); f.addEventListener("change", function () {
      state.dateFrom = f.value ? Date.parse(f.value + "T00:00:00Z") : null; clearPreset(); load(); }); }
    if (to) { to.max = todayStr(); to.addEventListener("change", function () {
      state.dateTo = to.value ? Date.parse(to.value + "T23:59:59Z") : null; clearPreset(); load(); }); }
  }
  function wirePresets() {
    var seg = document.getElementById("segPreset"); if (!seg) return;
    seg.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () {
        seg.querySelectorAll("button").forEach(function (x) { x.classList.remove("active"); });
        b.classList.add("active");
        var v = b.getAttribute("data-value"), now = Date.now(), from = null;
        if (v === "1y") from = now - 365 * 86400000;
        else if (v === "10y") from = now - 3650 * 86400000;
        else if (v === "2015") from = Date.parse("2015-01-01T00:00:00Z");
        state.dateFrom = from; state.dateTo = null;
        var fi = document.getElementById("dateFrom"), ti = document.getElementById("dateTo");
        if (fi) fi.value = from != null ? new Date(from).toISOString().slice(0, 10) : "";
        if (ti) ti.value = "";
        load();
      });
    });
  }

  function setControls() {
    var liveGroup = document.getElementById("liveGroup");
    var regionGroup = document.getElementById("regionGroup");
    var note = document.getElementById("srcNote");
    if (liveGroup) liveGroup.classList.toggle("hidden", !isLive());
    if (regionGroup) regionGroup.classList.remove("hidden");
    var filterGroup = document.getElementById("filterGroup");
    if (filterGroup) filterGroup.classList.toggle("hidden", state.source !== "catalog");
    if (note) note.textContent = state.source === "catalog" ? T("map.catalognote")
      : state.source === "notable" ? T("map.notablenote")
      : state.source === "latest" ? T("map.latestnote")
      : state.source === "emsc" ? T("map.emscnote")
      : T("map.livenote");
    updateSourceBadge();
    document.getElementById("sndToggle").classList.toggle("hidden", !isLive());
    manageAutoRefresh();
  }

  function wireSeg(id, key, after) {
    var seg = document.getElementById(id);
    if (!seg) return;
    seg.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () {
        seg.querySelectorAll("button").forEach(function (x) { x.classList.remove("active"); });
        b.classList.add("active");
        pendingFocus = null;
        state[key] = b.getAttribute("data-value");
        syncSeg(id, state[key]);
        if (after) after();
        load();
      });
    });
  }

  function wireLayerToggles() {
    [["btnStations", "stations"], ["btnHeat", "heat"], ["btnPlates", "plates"]].forEach(function (pair) {
      var b = document.getElementById(pair[0]);
      if (!b) return;
      b.setAttribute("aria-pressed", String(state[pair[1]]));
      if (state[pair[1]]) b.classList.add("active");
      b.addEventListener("click", function () {
        state[pair[1]] = !state[pair[1]];
        b.classList.toggle("active", state[pair[1]]);
        b.setAttribute("aria-pressed", String(state[pair[1]]));
        if (pair[1] === "stations") drawStations();
        else if (pair[1] === "heat") buildHeat(current);
        else applyPlates();
        stateToHash();
      });
    });
  }

  function init() {
    if (typeof L === "undefined") {
      setStatus(T("map.error"), false);
      var reload = document.createElement("button");
      reload.className = "btn btn-outline";
      reload.textContent = T("map.retry");
      reload.addEventListener("click", function () { location.reload(); });
      document.getElementById("map").appendChild(reload);
      return;
    }
    hashToState();                       // restore filters from a shared link
    initMap();
    ensurePlates();
    wireSeg("segSource", "source", setControls);
    wireSeg("segRegion", "region");
    wireSeg("segPeriod", "period");
    wireSeg("segMag", "mag");
    wireSeg("segFmag", "fmag");
    wireDates();
    wirePresets();
    wireLayerToggles();
    syncControlsToState();               // reflect restored state in the UI
    var nm = document.getElementById("btnNearMe");
    if (nm) nm.addEventListener("click", nearMe);
    // Copy a shareable link (filters live in the hash)
    var sh = document.getElementById("btnShare");
    if (sh) sh.addEventListener("click", function () {
      var url = location.href;
      var done = function () { toast(T("map.copied")); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { window.prompt("URL", url); });
      else window.prompt("URL", url);
    });
    // Fullscreen map
    var fu = document.getElementById("btnFull"), layout = document.querySelector(".map-layout");
    if (fu && layout && layout.requestFullscreen) {
      fu.addEventListener("click", function () {
        if (document.fullscreenElement) document.exitFullscreen();
        else layout.requestFullscreen().catch(function () {});
      });
      document.addEventListener("fullscreenchange", function () {
        setTimeout(function () { if (map) map.invalidateSize(); }, 150);
      });
    } else if (fu) fu.style.display = "none";
    setControls();
    load();
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) autoRefreshLive();
    });
    document.addEventListener("eq:langchange", function () {
      setControls();
      updateSnd();
      refreshPlates();
      drawStations();
      if (phase === "ready") render(current.slice());
      else if (phase === "error") fail();
      else setStatus(T("map.loading"), true);
    });
    // refresh the source note once the catalogue arrives ({count|…} tokens resolve)
    var sndBtn = document.getElementById("sndToggle");
    if (sndBtn) {
      updateSnd();
      sndBtn.addEventListener("click", function () {
        var on = !sndOn();
        try { localStorage.setItem("eqsentry_snd", on ? "1" : "0"); } catch (e) {}
        if (on) chirp();                                   // user gesture unlocks audio + preview
        updateSnd();
      });
    }
    document.addEventListener("eq:dataready", setControls);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
