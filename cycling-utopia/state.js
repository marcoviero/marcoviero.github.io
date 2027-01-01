const data = window.CYCLING_STATE, names = data.names;
// Finer steps at the top, where the ranked cells are.
const CELL_STEPS = [0, .2, .4, .6, .8, .9, .95];
const people = n => n < 100 ? "under 100 people" : Math.round(n / 100) * 100 >= 1e6
  ? (n / 1e6).toFixed(1) + " million people" : (Math.round(n / 100) * 100).toLocaleString("en-US") + " people";
const state = { view: 0, gravel: false, region: null, cell: null, ride: [0, 0] };  // ride: which short and long one to draw
let map, ready = false, hovered = null, overMap = false;  // hovered: the region under the pointer, in the list or on the map

// Older data files have no gravel views, and one set of rough scores for all.
const VIEW_NAMES = [...new Set(data.views.map(v => v.name))], HAS_GRAVEL = data.views.some(v => v.gravel);
const view = () => data.views.find(v => v.name === VIEW_NAMES[state.view] && !!v.gravel === state.gravel);
const rough = i => view().quick ? view().quick[i] : data.cells[i].quick;
const roughParts = i => view().quickParts ? view().quickParts[i] : data.cells[i].parts;
const full = i => view().cells[i];               // a ranked cell, or undefined
const shown = c => c.people >= view().people;
const score = i => full(i) ? full(i).score : rough(i);
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const cellFeatures = () => ({ type: "FeatureCollection", features: data.cells.flatMap((c, i) => shown(c) ? [{
  type: "Feature", geometry: { type: "Polygon", coordinates: [c.ring] },
  properties: { i, full: !!full(i), picked: i === state.cell, fill: color(score(i), CELL_STEPS) } }] : []) });
const regionFeatures = () => ({ type: "FeatureCollection", features: view().regions.map((g, k) => ({
  type: "Feature", geometry: g.outline, properties: { k, picked: k === state.region } })) });
const rideFeatures = () => ({ type: "FeatureCollection", features:
  (state.cell !== null && full(state.cell) ? full(state.cell).rides : []).map((list, k) => list[state.ride[k]]).flatMap((r, k) => r ? [{
    type: "Feature", properties: { long: k === 1 }, geometry: { type: "LineString", coordinates: decode(r.line) } }] : []) });

function addLayers() {
  map.addSource("cells", { type: "geojson", data: cellFeatures() });
  map.addSource("regions", { type: "geojson", data: regionFeatures() });
  map.addSource("rides", { type: "geojson", data: rideFeatures() });
  map.addLayer({ id: "cell-fill", type: "fill", source: "cells", paint: {
    "fill-color": ["get", "fill"], "fill-opacity": ["case", ["get", "full"], .8, .35] } });
  map.addLayer({ id: "region-line", type: "line", source: "regions", paint: {
    "line-color": css("--ink"), "line-width": ["case", ["get", "picked"], 3, 1] } });
  const over = ["==", ["get", "k"], hovered ?? -1];
  map.addLayer({ id: "hover-fill", type: "fill", source: "regions", filter: over, paint: { "fill-color": css("--series-2"), "fill-opacity": .3 } });
  map.addLayer({ id: "hover-line", type: "line", source: "regions", filter: over, paint: { "line-color": css("--series-2"), "line-width": 3 } });
  map.addLayer({ id: "cell-line", type: "line", source: "cells", filter: ["get", "picked"],
    paint: { "line-color": css("--series-2"), "line-width": 3 } });
  for (const [id, long] of [["ride-long", true], ["ride-short", false]]) {
    const filter = ["==", ["get", "long"], long], layout = { "line-join": "round" };
    map.addLayer({ id: id + "-halo", type: "line", source: "rides", filter, layout,
      paint: { "line-color": css("--surface"), "line-width": 7 } });
    map.addLayer({ id, type: "line", source: "rides", filter, layout, paint: { "line-color": css("--series-2"),
      "line-width": 3, ...(long ? { "line-dasharray": [2, 1.5] } : {}) } });
  }
  ready = true;
}

function fit(points, maxZoom) {
  if (!map || !points.length) return;
  const box = new maplibregl.LngLatBounds();
  points.forEach(p => box.extend(p));
  map.fitBounds(box, { padding: 40, maxZoom, duration: calm() ? 0 : 800 });
}

// Light up a region in both the list and the map. From the map, also bring it into view in the list.
function hover(k, fromMap = false) {
  overMap = fromMap;
  if (k === hovered) return;
  hovered = k;
  [...$("regions").children].forEach((li, n) => li.firstChild.classList.toggle("hover", n === k));
  if (ready) for (const id of ["hover-fill", "hover-line"]) map.setFilter(id, ["==", ["get", "k"], k ?? -1]);
  if (fromMap && k !== null) {
    // Moves only the list. scrollIntoView could move the page as well.
    const list = $("regions"), a = list.getBoundingClientRect(), b = list.children[k].getBoundingClientRect();
    const by = b.top < a.top ? b.top - a.top : Math.max(0, b.bottom - a.bottom);
    if (by) list.scrollBy({ top: by, behavior: calm() ? "auto" : "smooth" });
  }
}

function pickRegion(k) {
  state.region = k; state.cell = null; update();
  fit(view().regions[k].cells.flatMap(i => data.cells[i].ring), 10.5);
}
function pickCell(i) {
  $("tip").hidden = true; hover(null);
  state.ride = [0, 0];
  state.cell = i; state.region = full(i) ? full(i).region : null; update(); showCell(i);
}
function showCell(i) {
  fit([...data.cells[i].ring, ...rideFeatures().features.flatMap(f => f.geometry.coordinates)], 11.5);
}

// Say so when a ride has gravel, or when its surface is mostly an estimate.
const surface = r => (r.gravel ? `, about ${r.gravel} km of gravel` : "") +
  (r.guessed >= 20 ? `, surface estimated for ${r.guessed}%` : "");

// Older data doesn't say how much of a ride is on the same roads twice.
const shape = r => r.repeated === undefined ? "" : r.repeated < .3 ? "Loop, " : r.repeated <= .8 ? "Partly a loop, " : "There and back, ";
// Up to seven rides of each length. The chosen ones are on the map.
function rides(cell, town) {
  return cell.rides.map((list, k) => {
    const what = k ? "long" : "short", i = make("i", { className: k ? "dash" : "" });
    i.style.borderColor = "var(--series-2)";
    const box = make("div", {}, make("p", { className: "keys" }, make("span", {}, i,
      list.length > 1 ? `${list.length} ${what} rides, ${list[0].repeated === undefined ? "best first" : "best first, loops favored"}` : `A ${what} ride`)));
    if (!list.length) box.append(make("p", { textContent: "None found." }));
    list.forEach((r, n) => {
      const pick = make("button", { className: "ride" }, `${shape(r)}${r.km} km, ${r.climb} m of climbing, about ${r.stops} stops${surface(r)}`,
        make("b", { textContent: two(r.score) }));
      pick.setAttribute("aria-pressed", n === state.ride[k]);
      pick.onclick = () => { state.ride[k] = n; update(); showCell(state.cell); };
      box.append(pick);
    });
    const r = list[state.ride[k]];
    if (r) box.append(routeLinks(`${town} ${what} ride ${state.ride[k] + 1}, ${Math.round(r.km)} km`, r.line));
    return box;
  });
}

function detail() {
  const g = state.region === null ? null : view().regions[state.region];
  const i = state.cell, box = $("rides"); box.replaceChildren(); $("radar").replaceChildren();
  $("title").textContent = i !== null ? "Cell near " + data.cells[i].town : g ? g.name : "Pick a region";
  $("headline").replaceChildren(); $("reason").textContent = "";
  if (i === null && !g) {
    $("reason").textContent = "Click a region in the list, or any cell on the map."; return;
  }
  const back = make("button", { textContent: "Back to " + STATES[STATE] });
  back.onclick = () => { state.region = state.cell = null; update(); fit(data.box, 9); };
  if (i === null) {
    const c = full(g.cells[0]);
    $("headline").append(make("b", { textContent: two(g.best) }), "best cell, " +
      (g.cells.length > 1 ? `${two(g.median)} typical, ${g.cells.length} cells` : "the only one") + ", " + people(g.people));
    $("reason").textContent = g.reason;
    $("radar").innerHTML = radar(names, [{ name: g.name, parts: g.parts, color: "--series-1" }]);
    const see = make("button", { textContent: "See rides from its best cell" });
    see.onclick = () => pickCell(g.cells[0]); box.append(see, " ", back); return;
  }
  const c = full(i);
  $("headline").append(make("b", { textContent: two(score(i)) }), c
    ? `${two(c.high)} with high traffic, ${two(c.low)} with low, ` : "a rough score from 6 homes, ", people(data.cells[i].people));
  $("radar").innerHTML = radar(names, [{ name: "This cell", parts: c ? c.parts : roughParts(i), color: "--series-1" }]);
  if (c) box.append(...rides(c, data.cells[i].town), make("p", { className: "note", textContent: "They all start from the most typical of the homes scored here, not the best one. Check a route before riding it: the roads come from map data, and nobody has ridden them for this." }));
  box.append(back);
}

function lists() {
  hover(null);
  $("regions").replaceChildren(...view().regions.map((g, k) => {
    const b = make("button", {}, make("span", { className: "name" }, g.name, make("b", { textContent: two(g.best) })),
      make("small", { textContent: g.reason }));
    b.setAttribute("aria-pressed", k === state.region); b.onclick = () => pickRegion(k);
    b.onpointerenter = e => { if (e.pointerType !== "touch") hover(k); };  // a tap would leave it lit
    b.onpointerleave = b.onblur = () => hover(null);
    b.onfocus = () => { if (b.matches(":focus-visible")) hover(k); };
    return make("li", {}, b);
  }));
  table();
}

// Clicking a heading sorts by it. Earlier choices settle ties, so climbing and then quiet riding
// gives the quietest first and, among equals, the hilliest.
const count = n => Math.round(n / 100) * 100;
const COLUMNS = [["Region", g => g.name], ["Best cell", g => g.best], ["Typical cell", g => g.median],
  ["High traffic", g => g.high], ["Low traffic", g => g.low], ["Cells", g => g.cells.length, String],
  ["People", g => g.people, n => n < 100 ? "under 100" : count(n).toLocaleString("en-US")],
  ...names.map((k, j) => [LABELS[k], g => g.parts[j]]),
  // Not a part of the score, so it stands last. Older data files don't have it.
  ...(data.views[0].regions[0]?.goodRides === undefined ? [] : [["Good rides", g => g.goodRides, n => n.toFixed(1)]])]
  .map(([title, value, text]) => ({ title, value, text: text ?? (v => typeof v === "string" ? v : two(v)) }));
let sorting = [{ column: 1, down: true }];

function sortBy(column) {
  const now = sorting[0], down = now.column === column ? !now.down : column > 0;  // names start from A
  sorting = [{ column, down }, ...sorting.filter(s => s.column !== column)];
  table();
  $("table").querySelectorAll("th button")[column].focus();
}

// Compares what the table shows, so 0.951 and 0.954 tie.
function sorted(regions) {
  const shown = (c, g) => { const v = c.value(g); return typeof v === "string" ? v : c.title === "People" ? count(v) : +v.toFixed(2); };
  return [...regions].sort((a, b) => {
    for (const { column, down } of sorting) {
      const x = shown(COLUMNS[column], a), y = shown(COLUMNS[column], b);
      const order = typeof x === "string" ? x.localeCompare(y) : x - y;
      if (order) return down ? -order : order;
    }
    return 0;
  });
}

function table() {
  $("sorting").textContent = "Sorted by " + sorting.slice(0, 3).map(s => COLUMNS[s.column].title.toLowerCase()).join(", then ") +
    ". Click a heading to sort by it, and again to reverse it. To sort by quiet riding and then climbing, click climbing first.";
  $("table").replaceChildren(
    make("thead", {}, make("tr", {}, ...COLUMNS.map((c, k) => {
      const first = sorting[0].column === k, b = make("button", { textContent: c.title });
      b.onclick = () => sortBy(k);
      const th = make("th", { scope: "col" }, b);
      if (first) th.setAttribute("aria-sort", sorting[0].down ? "descending" : "ascending");
      return th;
    }))),
    make("tbody", {}, ...sorted(view().regions).map(g => make("tr", {},
      ...COLUMNS.map(c => make("td", { textContent: c.text(c.value(g)) }))))));
}

function update() {
  [...$("views").children].forEach((b, k) => b.setAttribute("aria-pressed", k === state.view));
  [...$("surface").children].forEach((b, k) => b.setAttribute("aria-pressed", !!k === state.gravel));
  [...$("regions").children].forEach((li, k) => li.firstChild.setAttribute("aria-pressed", k === state.region));
  $("intro").textContent = view().about;
  $("legend").replaceChildren(...legendSteps(CELL_STEPS), "Outlined: a ranked region. Pale: rough score.");
  if (ready) {
    map.getSource("cells").setData(cellFeatures()); map.getSource("regions").setData(regionFeatures());
    map.getSource("rides").setData(rideFeatures());
  }
  detail();
}

document.title = $("heading").textContent = "The best cycling in " + (/^(pyrenees-|loire-)/.test(STATE) ? "the " : "") + STATES[STATE];
// One menu of every map. A European name ends with its country, which becomes its group.
const groups = {};
Object.entries(STATES).forEach(([id, name]) => {
  const [place, country] = name.split(/, (?=[^,]*$)/);
  const group = country ? "Europe: " + country : "USA";
  groups[group] ??= make("optgroup", { label: group });
  groups[group].append(make("option", { value: id, textContent: country ? place : name }));
});
$("place").append(...Object.values(groups));
$("place").value = STATE;
$("place").onchange = () => { location.search = "?state=" + $("place").value; };
addEventListener("pageshow", () => { $("place").value = STATE; });  // after the browser's back button
function choose(id, texts, change) {
  texts.forEach((text, k) => {
    const b = make("button", { textContent: text });
    b.onclick = () => {
      Object.assign(state, change(k), { region: null, cell: null });
      $("tip").hidden = true; lists(); update(); fit(data.box, 9);
    };
    $(id).append(b);
  });
}
choose("views", VIEW_NAMES, k => ({ view: k }));
$("old").hidden = data.views[0].regions[0]?.goodRides !== undefined;  // only older data lacks them
if (HAS_GRAVEL) choose("surface", ["Pavement only", "Gravel is fine"], k => ({ gravel: !!k }));
lists(); update();

if (window.maplibregl) {
  const style = () => "https://tiles.openfreemap.org/styles/" + (dark.matches ? "dark" : "positron");
  map = new maplibregl.Map({ container: "map", style: style(), attributionControl: { compact: true },
    bounds: data.box, fitBoundsOptions: { padding: 20 } });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
  map.on("style.load", addLayers);
  dark.addEventListener("change", () => { ready = false; map.setStyle(style()); update(); });
  map.on("mousemove", "cell-fill", e => {
    const i = e.features[0].properties.i, c = data.cells[i], tip = $("tip");
    map.getCanvas().style.cursor = "pointer";
    tip.textContent = `Near ${c.town}: ${two(score(i))}${full(i) ? "" : " (rough)"}, ${people(c.people)}`;
    tip.style.left = e.point.x + "px"; tip.style.top = e.point.y + "px"; tip.hidden = false;
    hover(full(i) ? full(i).region : null, true);
  });
  map.on("mouseleave", "cell-fill", () => {
    if (overMap) hover(null);  // this comes late, when the pointer may already be on the list
    $("tip").hidden = true; map.getCanvas().style.cursor = ""; });
  map.on("click", "cell-fill", e => pickCell(e.features[0].properties.i));
} else $("map").textContent = "The map library couldn't load. The list and table still work.";
