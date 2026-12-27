// Drawing helpers shared by the city map (app.js) and the state map (state.js).
const LABELS = { quiet_riding: "Quiet riding", climbing: "Climbing", scenery: "Scenery",
  rideable_days: "Good weather", flow: "Few stops" };
const dark = globalThis.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : { matches: false };
// One hue, seven steps. Low scores fade toward the background in both themes.
const STEPS = [0, .3, .4, .5, .6, .7, .8];
const BLUES = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
const ramp = () => dark.matches ? [...BLUES].reverse() : BLUES;
const color = (v, steps = STEPS) => ramp()[steps.filter(s => v >= s).length - 1];
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e;
};
const two = v => v === null ? "–" : v.toFixed(2);

// The words and colored steps at the top of a legend.
function legendSteps(steps) {
  const box = make("div", { className: "steps" });
  ramp().forEach((c, i) => { const b = make("i"); b.style.background = c;
    box.append(make("div", {}, b, i ? String(steps[i]).replace(/^0/, "") : "0")); });
  return [dark.matches ? "Score, lighter is better" : "Score, darker is better", box];
}

function decode(text) {
  const out = []; let i = 0, y = 0, x = 0;
  const next = () => {
    let shift = 0, value = 0, b;
    do { b = text.charCodeAt(i++) - 63; value |= (b & 31) << shift; shift += 5; } while (b >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (i < text.length) { y += next(); x += next(); out.push([x / 1e5, y / 1e5]); }
  return out;
}

function radar(names, series) {
  const R = 88, cx = 160, cy = 118, n = names.length;
  const at = (k, v) => { const a = 2 * Math.PI * k / n - Math.PI / 2;
    return [cx + R * v * Math.cos(a), cy + R * v * Math.sin(a)]; };
  const ring = v => names.map((_, k) => at(k, v).map(x => x.toFixed(1)).join(",")).join(" ");
  let s = `<svg viewBox="0 0 320 236" role="img" aria-label="${series.map(x => x.name + ": " +
    names.map((k, i) => LABELS[k] + " " + two(x.parts[i])).join(", ")).join("; ")}">`;
  for (const v of [.25, .5, .75, 1])
    s += `<polygon points="${ring(v)}" fill="none" stroke="var(${v === 1 ? "--axis" : "--grid"})"/>`;
  names.forEach((k, i) => {
    const [x, y] = at(i, 1), [tx, ty] = at(i, 1.13), right = tx > cx + 5, left = tx < cx - 5;
    s += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="var(--grid)"/>` +
      `<text x="${tx}" y="${ty + (ty > cy ? 9 : 0)}" text-anchor="${right ? "start" : left ? "end" : "middle"}">${LABELS[k]}</text>`;
  });
  series.forEach(x => {
    const pts = x.parts.map((v, k) => at(k, v));
    s += `<polygon points="${pts.map(p => p.map(q => q.toFixed(1)).join(",")).join(" ")}" fill="var(${x.color})" fill-opacity=".12" stroke="var(${x.color})" stroke-width="2"/>`;
    pts.forEach(([a, b], k) => { s += `<circle cx="${a}" cy="${b}" r="4" fill="var(${x.color})" stroke="var(--surface)" stroke-width="2"><title>${x.name}, ${LABELS[names[k]]}: ${two(x.parts[k])}</title></circle>`; });
  });
  return s + "</svg>";
}

// A GPX track of a ride, which Strava's route builder and bike computers can import.
function gpx(name, points) {
  const safe = name.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="cycling-utopia" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${safe}</name></metadata>
<trk><name>${safe}</name><type>cycling</type><trkseg>
${points.map(([lon, lat]) => `<trkpt lat="${lat.toFixed(5)}" lon="${lon.toFixed(5)}"></trkpt>`).join("\n")}
</trkseg></trk>
</gpx>
`;
}

// Points evenly spaced along a line, leaving out both ends.
function spaced(points, n) {
  const far = [0], squash = Math.cos(points[0][1] * Math.PI / 180);
  for (let i = 1; i < points.length; i++)
    far.push(far[i - 1] + Math.hypot((points[i][0] - points[i - 1][0]) * squash, points[i][1] - points[i - 1][1]));
  return Array.from({ length: n }, (_, k) => points[far.findIndex(d => d >= far.at(-1) * (k + 1) / (n + 1))]);
}

// Google finds its own way between the stops, so this only roughly follows the ride.
// It allows nine stops, or three in a phone's browser.
function googleLink(points, stops) {
  const at = ([lon, lat]) => lat.toFixed(5) + "," + lon.toFixed(5);
  return "https://www.google.com/maps/dir/?" + new URLSearchParams({ api: 1, travelmode: "bicycling",
    origin: at(points[0]), destination: at(points.at(-1)), waypoints: spaced(points, stops).map(at).join("|") });
}

function routeLinks(name, line) {
  const points = decode(line), save = make("button", { textContent: "Download GPX" });
  save.onclick = () => {
    const url = URL.createObjectURL(new Blob([gpx(name, points)], { type: "application/gpx+xml" }));
    make("a", { href: url, download: name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".gpx" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  const see = make("a", { textContent: "Roughly, in Google Maps", target: "_blank", rel: "noopener noreferrer",
    href: googleLink(points, matchMedia("(pointer: coarse)").matches ? 3 : 9) });
  return make("span", { className: "links" }, save, see);
}
if (typeof module !== "undefined") module.exports = { decode, gpx, spaced, googleLink };
