/* EQ Sentry Research Lab · Gorkha 2015. Elapsed days, half-open windows.
   A fixed-parameter modified Omori experiment, not a prospective warning. */
(function (scope) {
  "use strict";
  const day = 86400000,
    c = 0.05;
  function integral(t, p) {
    if (t <= 0) return 0;
    return p === 1 ? Math.log1p(t / c) : (c ** (1 - p) * Math.expm1((1 - p) * Math.log1p(t / c))) / (1 - p);
  }
  function run(events, { fit = 7, days = 30, mag = 4.5, p = 1 } = {}) {
    const main = events.find((r) => r[0] === "us20002926");
    if (!main || !(fit > 0 && days > fit && Number.isInteger(days) && Number.isInteger(fit) && p > 0))
      throw Error("Invalid study");
    const time = (r) => (r[1] - main[1]) / day;
    const sample = events.filter((r) => time(r) > 0 && time(r) < days && r[2] >= mag);
    const train = sample.filter((r) => time(r) < fit).length;
    const k = train / integral(fit, p);
    const secondary = sample.find((r) => r[0] === "us20002ejl");
    const t2 = secondary ? time(secondary) : Infinity;
    const curve = (t) => k * integral(t, p);
    const counts = Array(days).fill(0);
    for (const event of sample) counts[Math.floor(time(event))]++;
    let actual = 0;
    const series = Array.from({ length: days + 1 }, (_, i) => {
      const n = i ? counts[i - 1] : 0;
      actual += n;
      const model = curve(i);
      // Add the secondary sequence only after the observed M7.3. This
      // illustrative update conditions on information unavailable at day 7.
      const update = i > t2 ? model + 1 + 10 ** (secondary[2] - main[2]) * curve(i - t2) : model;
      return { i, n, actual, model, update, flat: (train * i) / fit };
    });
    function score(key) {
      let error = 0,
        logScore = 0;
      for (let i = fit + 1; i <= days; i++) {
        const mu = series[i][key] - series[i - 1][key],
          n = counts[i - 1];
        error += Math.abs(n - mu);
        // Poisson deviance per day. Zero observed events contribute 2*mu.
        logScore += 2 * (mu - n + (n ? n * Math.log(n / mu) : 0));
      }
      return {
        expected: series[days][key] - train,
        mae: error / (days - fit),
        deviance: logScore / (days - fit),
      };
    }
    return {
      sample,
      series,
      train,
      k,
      t2,
      observed: actual - train,
      model: score("model"),
      flat: score("flat"),
      update: score("update"),
    };
  }
  scope.Gorkha = { run, integral };
})(typeof window === "undefined" ? globalThis : window);

// Conditional simulation of 2,000 test-window totals under a fixed Omori
// intensity. Poisson additivity lets us split high means into stable pieces.
function simulateCounts(mean) {
  let seed = 20150425;
  function draw(mu) {
    const cutoff = Math.exp(-mu);
    let n = -1,
      u = 1;
    do {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      u *= (seed + 0.5) / 4294967296;
      n++;
    } while (u > cutoff);
    return n;
  }
  const parts = Math.max(1, Math.ceil(mean / 20));
  const counts = Array.from({ length: 2000 }, () => {
    let n = 0;
    for (let j = 0; j < parts; j++) n += draw(mean / parts);
    return n;
  }).sort((a, b) => a - b);
  return [counts[99], counts[1899]];
}

// Each station is compared with a same-event rock reference. Exclude the
// entire target event from the ratio estimate, including all its channels.
function stationTest(rows) {
  const h = (r) => Math.max(r[2], r[3]);
  const ref = new Map(rows.filter((r) => r[1] === "KTP").map((r) => [r[0], h(r)]));
  return rows.map((row) => {
    const [id, station] = row,
      actual = h(row);
    const pairs = rows
      .filter((r) => r[0] !== id && r[1] === station && ref.has(r[0]))
      .map((r) => h(r) / ref.get(r[0]))
      .sort((a, b) => a - b);
    const n = pairs.length;
    const ratio = n ? (pairs[Math.floor((n - 1) / 2)] + pairs[Math.floor(n / 2)]) / 2 : null;
    const base = ref.get(id);
    return {
      id,
      station,
      actual,
      n,
      base,
      estimate: station === "KTP" || !base || !ratio ? null : base * ratio,
      row,
    };
  });
}

if (typeof document !== "undefined")
  (async function () {
    "use strict";
    const $ = (id) => document.getElementById(id);
    const tr = (en, ne) => (window.EQ.getLang() === "ne" ? ne : en);
    const num = (x, d = 0) => window.EQ.dg(x.toFixed(d));
    const pad = (n) => String(n).padStart(2, "0");
    const date = (ms) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
    const key = (r) => date(r[1]).replace(/\D/g, "").slice(2, 12);
    const start = "us20002926";
    const msDay = 86400000;
    const heading = (names) =>
      "<thead><tr>" + names.map((s) => '<th scope="col">' + s + "</th>").join("") + "</tr></thead>";
    const cells = (arr) => "<tr>" + arr.map((s) => "<td>" + s + "</td>").join("") + "</tr>";
    let data;
    try {
      const response = await fetch("data/gorkha.json");
      if (!response.ok) throw Error("Archive unavailable");
      data = await response.json();
      if (data.events.length !== 277 || data.traces.length !== 108 || data.events[0][0] !== start)
        throw Error("Incomplete archive");
    } catch {
      $("labStatus").textContent = tr(
        "The observation file could not load. Reconnect and reload the page.",
        "अभिलेख खुलेन। इन्टरनेट जडान गरी पृष्ठ फेरि खोल्नुहोस्।",
      );
      return;
    }
    const events = data.events,
      main = events[0],
      stations = stationTest(data.traces);
    const time = (e) => (e[1] - main[1]) / msDay;
    const records = Array.from(new Set(stations.map((r) => r.id)));
    for (const id of records) {
      const e = events.find((e) => key(e) === id && e[2] >= 5);
      $("record").add(new Option(date(e[1]) + "  ·  M" + e[2].toFixed(1), id));
    }
    let settings, run, timer;
    $("labStatus").hidden = true;
    $("study").hidden = false;
    // Natural Earth 1:10m country outline (simplified for the regional inset).
    const border = [
      [27.8604, 88.1199],
      [27.8452, 88.1631],
      [27.7743, 88.1595],
      [27.6392, 88.1091],
      [27.4838, 88.0227],
      [27.4501, 88.0299],
      [27.4298, 88.0407],
      [27.4112, 88.0263],
      [27.364, 88.0155],
      [27.3217, 88.0335],
      [27.2187, 87.9903],
      [27.1107, 87.9687],
      [27.082, 87.9903],
      [27.0296, 88.0443],
      [26.9587, 88.0983],
      [26.8776, 88.1415],
      [26.8033, 88.1595],
      [26.7257, 88.1667],
      [26.5821, 88.1019],
      [26.5078, 88.0803],
      [26.4048, 88.0443],
      [26.3795, 87.9615],
      [26.4183, 87.9075],
      [26.4437, 87.8931],
      [26.4606, 87.8535],
      [26.4454, 87.7851],
      [26.4251, 87.7491],
      [26.4048, 87.7095],
      [26.4183, 87.6591],
      [26.3778, 87.5871],
      [26.4285, 87.4503],
      [26.4032, 87.3567],
      [26.3441, 87.3135],
      [26.3711, 87.2451],
      [26.4082, 87.2199],
      [26.4048, 87.1047],
      [26.4943, 87.0579],
      [26.5805, 87.0399],
      [26.5399, 86.9859],
      [26.5112, 86.9067],
      [26.4521, 86.8455],
      [26.4335, 86.7879],
      [26.4335, 86.7303],
      [26.4183, 86.6943],
      [26.4943, 86.5395],
      [26.5281, 86.4963],
      [26.572, 86.3847],
      [26.5805, 86.3235],
      [26.6024, 86.3091],
      [26.6092, 86.2623],
      [26.5821, 86.1975],
      [26.594, 86.1759],
      [26.6007, 86.1471],
      [26.6024, 86.1147],
      [26.6547, 86.0103],
      [26.6328, 85.9347],
      [26.5669, 85.8303],
      [26.5889, 85.8195],
      [26.6007, 85.8015],
      [26.6379, 85.7259],
      [26.7628, 85.7079],
      [26.8506, 85.6107],
      [26.805, 85.4775],
      [26.7881, 85.4019],
      [26.7594, 85.3551],
      [26.7375, 85.3011],
      [26.7865, 85.1643],
      [26.8658, 85.1211],
      [26.8456, 85.0203],
      [26.8827, 85.0023],
      [26.8979, 84.9518],
      [26.9553, 84.923],
      [26.9942, 84.8294],
      [27.0077, 84.7862],
      [27.0279, 84.6386],
      [27.0803, 84.6314],
      [27.1647, 84.6602],
      [27.2778, 84.6314],
      [27.3758, 84.2894],
      [27.4315, 84.239],
      [27.4382, 84.185],
      [27.4805, 84.1418],
      [27.5125, 84.1166],
      [27.4534, 84.0302],
      [27.4467, 83.9366],
      [27.4416, 83.8538],
      [27.3893, 83.8718],
      [27.3623, 83.879],
      [27.3454, 83.8538],
      [27.4315, 83.663],
      [27.4703, 83.3858],
      [27.4399, 83.3534],
      [27.3977, 83.3678],
      [27.342, 83.3246],
      [27.3386, 83.2598],
      [27.3808, 83.231],
      [27.445, 83.1338],
      [27.4805, 82.8998],
      [27.5176, 82.7306],
      [27.6696, 82.6982],
      [27.7034, 82.6514],
      [27.6763, 82.403],
      [27.8486, 82.151],
      [27.8908, 82.0718],
      [27.9161, 81.9746],
      [27.8486, 81.8846],
      [27.884, 81.8018],
      [27.9634, 81.6902],
      [27.9955, 81.5966],
      [28.0664, 81.4742],
      [28.0968, 81.4526],
      [28.1475, 81.4166],
      [28.166, 81.359],
      [28.1323, 81.3374],
      [28.1289, 81.2978],
      [28.1542, 81.2762],
      [28.1914, 81.2834],
      [28.3383, 81.1898],
      [28.3889, 81.0458],
      [28.421, 80.9918],
      [28.4328, 80.9594],
      [28.4413, 80.9054],
      [28.4818, 80.8802],
      [28.5021, 80.8154],
      [28.5493, 80.7434],
      [28.5747, 80.6786],
      [28.6287, 80.6354],
      [28.6473, 80.5634],
      [28.6726, 80.5598],
      [28.6794, 80.5166],
      [28.6388, 80.4842],
      [28.5713, 80.4698],
      [28.627, 80.387],
      [28.627, 80.3294],
      [28.6946, 80.2826],
      [28.7097, 80.2502],
      [28.7418, 80.2178],
      [28.7638, 80.1458],
      [28.8212, 80.0738],
      [28.8769, 80.0306],
      [28.9326, 80.0414],
      [28.9681, 80.0846],
      [29.0272, 80.1062],
      [29.1234, 80.1638],
      [29.1268, 80.2214],
      [29.1961, 80.2142],
      [29.2045, 80.2502],
      [29.2906, 80.2826],
      [29.3159, 80.2646],
      [29.3666, 80.243],
      [29.4341, 80.2178],
      [29.4595, 80.2646],
      [29.4848, 80.2826],
      [29.5152, 80.3186],
      [29.5355, 80.3258],
      [29.5523, 80.333],
      [29.5844, 80.3726],
      [29.6537, 80.3762],
      [29.7296, 80.3546],
      [29.7904, 80.4554],
      [29.8934, 80.549],
      [29.9542, 80.585],
      [29.9711, 80.6534],
      [30.0235, 80.7254],
      [30.1163, 80.8298],
      [30.1822, 80.8514],
      [30.1974, 80.8946],
      [30.1974, 80.9882],
      [30.1721, 81.0206],
      [30.0876, 81.0674],
      [30.0268, 81.0854],
      [30.0235, 81.1466],
      [30.0218, 81.2258],
      [30.064, 81.2582],
      [30.0792, 81.2726],
      [30.118, 81.2654],
      [30.1332, 81.2942],
      [30.1433, 81.3374],
      [30.2041, 81.3626],
      [30.2413, 81.377],
      [30.3004, 81.3698],
      [30.3443, 81.3878],
      [30.3798, 81.4058],
      [30.3325, 81.4814],
      [30.3696, 81.5318],
      [30.3848, 81.5642],
      [30.4085, 81.5858],
      [30.4101, 81.6362],
      [30.3612, 81.8018],
      [30.3544, 81.8882],
      [30.3477, 81.9494],
      [30.3274, 81.9782],
      [30.3375, 82.007],
      [30.3308, 82.0898],
      [30.2312, 82.0862],
      [30.194, 82.1402],
      [30.1248, 82.1258],
      [30.0691, 82.1438],
      [30.0623, 82.1906],
      [30.037, 82.277],
      [30.0251, 82.3274],
      [30.0015, 82.3634],
      [29.9948, 82.4102],
      [29.9542, 82.457],
      [29.9238, 82.5434],
      [29.8293, 82.6478],
      [29.8276, 82.6874],
      [29.7972, 82.6802],
      [29.7145, 82.7702],
      [29.6959, 82.8062],
      [29.6604, 82.835],
      [29.6891, 82.8998],
      [29.6638, 82.9322],
      [29.6638, 82.9754],
      [29.5861, 83.0546],
      [29.5912, 83.087],
      [29.6182, 83.1014],
      [29.625, 83.1626],
      [29.6064, 83.1914],
      [29.5844, 83.2058],
      [29.5557, 83.2526],
      [29.5186, 83.2598],
      [29.4949, 83.2454],
      [29.4612, 83.3534],
      [29.4156, 83.357],
      [29.37, 83.3894],
      [29.3413, 83.4182],
      [29.2974, 83.447],
      [29.2602, 83.5046],
      [29.191, 83.5154],
      [29.1758, 83.5622],
      [29.1555, 83.6234],
      [29.1741, 83.663],
      [29.2265, 83.6954],
      [29.2315, 83.771],
      [29.2602, 83.861],
      [29.2822, 83.8826],
      [29.2923, 83.9438],
      [29.2771, 83.9726],
      [29.272, 84.0014],
      [29.2484, 84.0338],
      [29.2568, 84.0914],
      [29.2096, 84.113],
      [29.2062, 84.1562],
      [29.1606, 84.1418],
      [29.1049, 84.1598],
      [29.0576, 84.1742],
      [29.0255, 84.2318],
      [28.9006, 84.2354],
      [28.8567, 84.365],
      [28.8077, 84.4154],
      [28.7334, 84.4514],
      [28.7216, 84.5162],
      [28.6979, 84.6062],
      [28.6692, 84.6314],
      [28.6506, 84.6818],
      [28.5949, 84.7358],
      [28.546, 84.8006],
      [28.5443, 84.8798],
      [28.5358, 84.9194],
      [28.5679, 84.9482],
      [28.5915, 84.995],
      [28.6203, 85.0203],
      [28.6388, 85.0563],
      [28.5949, 85.1607],
      [28.5257, 85.1535],
      [28.5054, 85.1247],
      [28.4733, 85.1139],
      [28.4362, 85.0779],
      [28.3315, 85.0815],
      [28.2927, 85.1103],
      [28.3045, 85.1751],
      [28.2673, 85.2435],
      [28.2808, 85.3011],
      [28.269, 85.3335],
      [28.2657, 85.3767],
      [28.2977, 85.4307],
      [28.2825, 85.4991],
      [28.2758, 85.5639],
      [28.2505, 85.6107],
      [28.3011, 85.6683],
      [28.3248, 85.6755],
      [28.3129, 85.6971],
      [28.2217, 85.7331],
      [28.1711, 85.8267],
      [28.1323, 85.8663],
      [28.0816, 85.8915],
      [28.036, 85.8987],
      [27.9769, 85.9563],
      [27.9161, 85.9527],
      [27.8891, 86.0247],
      [27.8891, 86.0607],
      [27.9262, 86.1147],
      [27.9499, 86.1003],
      [27.9769, 86.0967],
      [28.0005, 86.0787],
      [28.0208, 86.0787],
      [28.0512, 86.0823],
      [28.1559, 86.1543],
      [28.1086, 86.1867],
      [28.063, 86.1759],
      [28.0141, 86.1975],
      [27.9887, 86.2371],
      [27.9718, 86.2947],
      [27.9381, 86.3379],
      [27.9465, 86.3631],
      [27.9094, 86.4243],
      [27.9381, 86.4963],
      [27.9955, 86.5179],
      [28.0343, 86.5323],
      [28.0782, 86.5395],
      [28.1069, 86.5683],
      [28.0799, 86.6115],
      [28.1069, 86.6619],
      [28.0884, 86.7195],
      [28.0343, 86.7339],
      [28.0141, 86.8419],
      [27.955, 86.8923],
      [27.9482, 86.9715],
      [27.9516, 87.0075],
      [27.8452, 87.1155],
      [27.83, 87.2343],
      [27.8469, 87.3351],
      [27.8351, 87.3819],
      [27.8047, 87.3855],
      [27.8368, 87.5331],
      [27.8199, 87.5583],
      [27.8047, 87.5907],
      [27.8199, 87.6591],
      [27.808, 87.7275],
      [27.8638, 87.7995],
      [27.9077, 87.8355],
      [27.8925, 87.9435],
      [27.8823, 87.9903],
      [27.8857, 88.0515],
    ];
    const svg = (w, h, title, html) =>
      '<svg role="img" aria-label="' +
      title +
      '" viewBox="0 0 ' +
      w +
      " " +
      h +
      '"><title>' +
      title +
      "</title>" +
      html +
      "</svg>";
    const line = (a, b, c, d) =>
      '<line class="line" x1="' + a + '" y1="' + b + '" x2="' + c + '" y2="' + d + '"/>';
    const label = (x, y, s, anchor = "start", cl = "") =>
      '<text class="' + cl + '" x="' + x + '" y="' + y + '" text-anchor="' + anchor + '">' + s + "</text>";
    const modelName = () => tr("Mainshock only", "मुख्य धक्का मात्र");
    const replayName = () => tr("Updated replay", "पुनर्गणना");
    function chart() {
      const { fit, days } = settings,
        { series, t2 } = run;
      const w = Math.max(290, $("curve").clientWidth),
        h = w < 540 ? 255 : 310;
      const right = w - 12,
        bottom = h - 47;
      const show = $("update").checked;
      const top =
        Math.ceil(Math.max(...series.map((a) => Math.max(a.actual, a.model, show ? a.update : 0))) / 4) * 4;
      const x = (t) => 36 + ((right - 36) * t) / days,
        y = (n) => bottom - ((bottom - 32) * n) / top;
      let g =
        '<rect x="36" y="23" width="' +
        (x(fit) - 36) +
        '" height="' +
        (bottom - 23) +
        '" fill="var(--ink)" opacity=".065"/>';
      for (let j = 0; j <= 4; j++)
        g +=
          line(36, y((top * j) / 4), right, y((top * j) / 4)) +
          label(29, y((top * j) / 4) + 4, num((top * j) / 4), "end");
      const ticks = w < 500 ? 5 : 10;
      for (let i = 0; i <= ticks; i++)
        g += label(x((i * days) / ticks), bottom + 18, num((i * days) / ticks), "middle");
      g += label((w + 30) / 2, h - 3, tr("Days since April 25", "अप्रिल २५ पछिका दिन"), "middle");
      g += label(36, 13, tr("Cumulative events", "कुल घटना"), "start", "major");
      g += '<path d="M' + x(fit) + " 23 V" + bottom + '" stroke="var(--ink-soft)" stroke-dasharray="3 4"/>';
      g += '<path d="M' + x(t2) + " 23 V" + bottom + '" stroke="var(--iris)" stroke-dasharray="2 3"/>';
      g += label(x(t2) + 4, 29, tr("May 12", "मे १२"), "start", "major");
      const path = (d, color, dash) =>
        '<path d="' +
        d +
        '" stroke="' +
        color +
        '" fill="none" stroke-width="2.35" stroke-linejoin="round" stroke-dasharray="' +
        dash +
        '"/>';
      const curve = (t) => run.k * Gorkha.integral(t, settings.p);
      const d = (adjust) =>
        Array.from({ length: 601 }, (_, i) => {
          const t = (i * days) / 600,
            n = curve(t) + (adjust && t > t2 ? 1 + Math.sqrt(0.1) * curve(t - t2) : 0);
          return (i ? "L" : "M") + x(t).toFixed(2) + " " + y(n).toFixed(2);
        }).join("");
      if (show) g += path(d(true), "var(--iris)", "4 3");
      g += path(d(false), "var(--aqua)", "7 4");
      g += path(
        "M36 " + bottom + run.sample.map((e, i) => "H" + x(time(e)) + "V" + y(i + 1)).join("") + "H" + right,
        "var(--orange)",
        "none",
      );
      $("curve").innerHTML = svg(
        w,
        h,
        tr(
          "Observed and modelled cumulative counts. Shaded days fit the model.",
          "वास्तविक र अनुमानित कुल घटना। छायाङ्कित दिन मोडेल मिलाउन प्रयोग भएका छन्।",
        ),
        '<g font-size="' + (w < 500 ? 10 : 12) + '">' + g + "</g>",
      );
      window.LabAtlas?.probe($("curve"), days+1, i => tr("Day ","दिन ")+i+" · "+
        tr("Recorded ","वास्तविक ")+run.sample.filter(e=>time(e)<i).length+" · "+
        tr("Model ","मोडेल ")+num(curve(i),1)+(show?" · "+tr("Replay ","पुनः परीक्षण ")+num(curve(i)+(i>t2?1+Math.sqrt(.1)*curve(i-t2):0),1):""),36,right);
    }
    function scores() {
      const { fit, days, p } = settings,
        a = run;
      const interval = simulateCounts(a.model.expected);
      $("fitSummary").textContent = tr(
        "Fit on " +
          a.train +
          " reports in the first " +
          fit +
          (fit === 1 ? " day" : " days") + " (shaded). Scores cover days " +
          (fit + 1) +
          "–" +
          days +
          " only.",
        "छायाङ्कित सुरुका " +
          num(fit) +
          " दिनका " +
          num(a.train) +
          " घटनामा मोडेल मिलाइएको छ। परीक्षण दिन " +
          num(fit + 1) +
          "–" +
          num(days) +
          " को मात्र हो।",
      );
      $("obs").textContent = num(a.observed);
      $("exp").textContent = num(a.model.expected, 1);
      $("range").textContent = interval.map((n) => num(n)).join("–");
      const diff = a.observed - a.model.expected;
      $("gap").textContent = (diff > 0 ? "+" : "") + num(diff, 1);
      const col = (s, b) => cells([s, num(b.expected, 1), num(b.mae, 2), num(b.deviance, 2)]);
      $("scores").innerHTML =
        col(modelName(), a.model) +
        col(tr("Constant rate", "स्थिर दर"), a.flat) +
        ($("update").checked ? col(replayName(), a.update) : "");
      const jump = a.sample.filter((e) => time(e) >= a.t2 && time(e) < a.t2 + 1).length;
      const position = a.observed > interval[1] ? tr("above","माथि") :
        a.observed < interval[0] ? tr("below","तल") : tr("inside","भित्र");
      $("result").textContent = tr(
        "The observed count was " + position + " the simulated range. ",
        "वास्तविक सङ्ख्या सिमुलेसनको दायरा" + (position === "भित्र" ? "भित्र" : "भन्दा " + position) + " थियो। "
      ) + tr(
        "In the 24 hours starting with the May 12 shock, USGS recorded " +
          jump +
          " qualifying events, including that shock. The first model expected " +
          (a.k * (Gorkha.integral(a.t2 + 1, p) - Gorkha.integral(a.t2, p))).toFixed(1) +
          ".",
        "मे १२ को धक्कासहित त्यसपछिका २४ घण्टामा USGS ले " +
          num(jump) +
          " घटना मापन गर्‍यो। मुख्य मोडेलको अनुमान " +
          num(a.k * (Gorkha.integral(a.t2 + 1, p) - Gorkha.integral(a.t2, p)), 1) +
          " थियो।",
      );
    }
    function geography() {
      const day = +$("day").value,
        visible = run.sample.filter((e) => time(e) < day);
      const w = 820,
        h = 355,
        x = (lon) => 20 + (lon - 82.4) * 151,
        y = (lat) => 20 + (28.85 - lat) * 171;
      let g =
        '<polygon points="' +
        border.map(([lat, lon]) => x(lon).toFixed(1) + "," + y(lat).toFixed(1)).join(" ") +
        '" fill="var(--line)" stroke="var(--ink-faint)" stroke-width="1.3"/>';
      const small = $("epicentres").clientWidth < 570;
      for (let lon = 83; lon <= 87; lon++)
        g += line(x(lon), 0, x(lon), h) + label(x(lon), h - 10, lon + "°E", "middle");
      for (let lat of [27.5, 28, 28.5])
        g += line(0, y(lat), w, y(lat)) + (small ? "" : label(8, y(lat) - 6, lat + "°N"));
      const dot = (cx, cy, r, fill, opacity, tip) =>
        '<circle cx="' +
        cx +
        '" cy="' +
        cy +
        '" r="' +
        r +
        '" fill="' +
        fill +
        '" fill-opacity="' +
        opacity +
        '" stroke="' +
        fill +
        '" stroke-width="1.25"><title>' +
        tip +
        "</title></circle>";
      for (let e of visible)
        g += dot(
          x(e[4]),
          y(e[5]),
          2 + Math.pow(e[2] - 3, 1.7),
          time(e) < settings.fit ? "var(--orange)" : "var(--aqua)",
          0.28,
          date(e[1]) + " UTC · M" + e[2],
        );
      for (let e of [main, ...visible.filter((e) => e[2] >= 7)]) {
        g +=
          label(x(e[4]), y(e[5]) + 8, "✦", "middle", "major") +
          label(x(e[4]), y(e[5]) - 22, "M" + e[2], "middle", "major");
      }
      for (let [name, lon, lat] of [
        [tr("Kathmandu", "काठमाडौं"), 85.324, 27.718],
        [tr("Pokhara", "पोखरा"), 83.985, 28.209],
      ]) {
        g +=
          dot(x(lon), y(lat), 4, "var(--ink)", 1, name) + label(x(lon), y(lat) + 44, name, "middle", "major");
      }
      $("epicentres").innerHTML = svg(
        w,
        h,
        tr("Observed epicentres by elapsed day", "दिनअनुसार भूकम्पका केन्द्रबिन्दु"),
        '<g font-size="' + (small ? 25 : 17) + '">' + g + "</g>",
      );
      $("dayLabel").textContent = tr(
        "Day " + day + " · " + visible.length + " events",
        "दिन " + num(day) + " · " + num(visible.length) + " घटना",
      );
      $("ledger").innerHTML =
        "<table>" +
        heading(["UTC", "M", tr("Depth", "गहिराइ"), "°N", "°E", "USGS"]) +
        "<tbody>" +
        [main, ...visible]
          .map((e) =>
            cells([
              date(e[1]),
              e[2] + " " + e[3],
              e[6] + " km",
              e[5],
              e[4],
              '<a href="https://earthquake.usgs.gov/earthquakes/eventpage/' + e[0] + '">' + e[0] + " ↗</a>",
            ]),
          )
          .join("") +
        "</tbody></table>";
    }
    function motion() {
      const rows = stations.filter((s) => s.id === $("record").value);
      $("signals").innerHTML = rows
        .map((r) => {
          const bins = r.row[6],
            color = r.station === "KTP" ? "var(--orange)" : "var(--aqua)";
          const trace =
            '<svg aria-hidden="true" viewBox="0 0 360 55" preserveAspectRatio="none"><path stroke="' +
            color +
            '" stroke-width="2.4" d="' +
            bins.map((b, i) => "M" + (i * 3 + 1.5) + " 54v-" + (0.7 + b * 0.52)).join("") +
            '"/></svg>';
          return (
            '<div class="signal"><b>' +
            r.station +
            "</b>" +
            trace +
            "<div>" +
            num(r.actual, 2) +
            " cm/s²<small>D5–95 · " +
            num(r.row[5], 1) +
            " s</small></div></div>"
          );
        })
        .join("");
      $("signals").insertAdjacentHTML(
        "beforeend",
        '<p class="labSmall">0 – ' +
          (rows[0].id === "1504250611" ? "100" : "180") +
          " s · " +
          tr("Time from recording start", "रेकर्ड सुरु भएपछिको समय") +
          "</p>",
      );
      const length=rows[0].id==="1504250611"?100:180;
      window.LabAtlas?.probe($("signals"),120,i=>num(i*length/120,1)+"–"+num((i+1)*length/120,1)+" s · "+
        rows.map(r=>r.station+" "+r.row[6][i]+"%").join(" · ")+tr(" of each peak"," आ–आफ्नो शिखरको"),0,360);
      $("stationTest").innerHTML =
        "<table>" +
        heading([
          tr("Site", "केन्द्र"),
          tr("Observed", "मापन") + " (cm/s²)",
          tr("Estimate", "अनुमान"),
          tr("Estimate − observed", "अन्तर"),
        ]) +
        "<tbody>" +
        rows
          .map((s) =>
            cells([
              s.station,
              num(s.actual, 2),
              s.estimate ? num(s.estimate, 2) : tr("Reference", "आधार"),
              s.estimate ? num(s.estimate - s.actual, 2) : "—",
            ]),
          )
          .join("") +
        "</tbody></table>";
      const valid = stations.filter((r) => r.estimate !== null);
      const error = (k) =>
        num(
          Math.exp(valid.reduce((acc, r) => acc + Math.abs(Math.log(r[k] / r.actual)), 0) / valid.length),
          2,
        );
      $("motionResult").textContent = tr(
        "Across " +
          valid.length +
          " held-out station records, the typical error factor fell from " +
          error("base") +
          "× using KTP alone to " +
          error("estimate") +
          "× using site ratios. The adjusted model still overestimated all three mainshock peaks. The factor is the exponential of mean absolute log error.",
        "परीक्षणका " +
          num(valid.length) +
          " रेकर्डमा KTP मात्र प्रयोग गर्दा त्रुटि गुणक " +
          error("base") +
          " थियो। स्थानको अनुपात जोड्दा यो " +
          error("estimate") +
          " भयो। तर मुख्य भूकम्पमा तीनवटै केन्द्रको अनुमान वास्तविकभन्दा बढी थियो। गुणक औसत निरपेक्ष लग त्रुटिको घातीय मान हो।",
      );
    }
    function stop() {
      clearInterval(timer);
      timer = null;
      $("play").textContent = tr("▶ Play", "▶ चलाउनुहोस्");
    }
    $("play").onclick = () => {
      if (timer) return stop();
      if (+$("day").value >= settings.days) $("day").value = 0;
      geography();
      $("play").textContent = tr("Ⅱ Pause", "Ⅱ रोक्नुहोस्");
      timer = setInterval(
        () => {
          $("day").stepUp();
          geography();
          if (+$("day").value >= settings.days) stop();
        },
        settings.days > 30 ? 180 : 350,
      );
    };
    $("day").oninput = () => {
      stop();
      geography();
    };
    $("record").onchange = motion;
    $("csv").onclick = () => {
      const output = [
        "elapsed_day,phase,min_magnitude,fit_days,p,observed_daily,observed_total,omori_total,constant_total,conditional_replay_total",
        ...run.series
          .slice(1)
          .map((d) =>
            [
              d.i,
              d.i <= settings.fit ? "fit" : "test",
              settings.mag,
              settings.fit,
              settings.p,
              d.n,
              d.actual,
              d.model,
              d.flat,
              d.update,
            ].join(","),
          ),
      ];
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([output.join("\r\n")], { type: "text/csv" }));
      link.download = "gorkha-" + settings.days + "d.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    };
    function refresh() {
      stop();
      settings = {
        fit: +$("fit").value,
        days: +$("days").value,
        mag: +$("minMag").value,
        p: +$("decay").value,
      };
      run = Gorkha.run(events, settings);
      $("day").max = settings.days;
      $("day").value = settings.days;
      scores();
      chart();
      geography();
      motion();
    }
    $("settings").onchange = refresh;
    $("settings").onreset = () => {
      $("update").checked = true;
      setTimeout(refresh, 0);
    };
    $("update").onchange = () => {
      scores();
      chart();
    };
    window.addEventListener("resize", () => {
      chart();
      geography();
    });
    document.addEventListener("eq:langchange", () => {
      stop();
      scores();
      chart();
      geography();
      motion();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
    });
    refresh();
  })();
