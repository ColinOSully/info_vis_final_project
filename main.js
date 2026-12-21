/* Taipei crash rhythms: four linked views.
   A map, B small multiples, C weekday × hour heatmap, D monthly lines.
   Written with Claude (Anthropic) on 2026-12-21; see AI_USE.md.
   Page numbers refer to PDF pages of the course slides.

   The page works in four steps:
   1. Load the files.
   2. Derive rates: crashes per day, for each year, district, day type and hour.
   3. Draw each view from one shared `state` object.
   4. Any interaction changes `state`, then every view updates. That is the linking. */

const HOURS = d3.range(24);
const YEARS = [2023, 2024, 2025];
const DAYS = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];      // dow 1 to 7 in the data
const MONTHS = d3.range(1, 13).map(m => `${m}月`);
const ALL_DAY = [0, 24];                                             // hours are [start, end), so 7 to 10 means 7:00–10:00

const state = {
  year: "all",          // filter: "all" or 2023, 2024, 2025
  hours: ALL_DAY,       // filter: the hours picked in the heatmap
  mapMode: "districts", // or "hotspots"
  scale: "rhythm",      // or "volume"
  hover: null,          // district under the pointer (lightweight selection)
  selected: null,       // district that was clicked (stays selected)
  hour: null            // hour under the pointer in a small multiple or the heatmap
};

const touch = matchMedia("(pointer: coarse)").matches;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const DURATION = reduceMotion ? 0 : 500;
const percent = v => Number.isFinite(v) ? d3.format(".0%")(v) : "–";   // no workday crashes means no ratio
const one = d3.format(".1f");
const two = d3.format(".2f");
const hourLabel = (h, end = h + 1) => `${h}:00–${end}:00`;
const css = name => {                      // read a theme color as something D3 can blend
  const probe = document.body.appendChild(document.createElement("i"));
  probe.style.color = `var(${name})`;
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
};

/* ---------- 1. Load ---------- */
Promise.all([
  d3.csv("data/crashes_by_hour.csv", d3.autoType),
  d3.csv("data/calendar.csv", d3.autoType),
  d3.json("data/taipei_districts.json"),
  d3.csv("data/points.csv", d3.autoType),
  d3.csv("data/crashes_by_month.csv", d3.autoType)
]).then(start).catch(error => {
  console.error(error);
  document.querySelector("#readout").textContent =
    "無法載入資料檔。請透過本機伺服器（python3 -m http.server）開啟本頁，不要直接點兩下開啟。";
});

function start([counts, calendar, geo, points, monthCounts]) {

  /* ---------- 2. Derive ("don't just draw what you're given", Why p. 14) ---------- */
  const isOff = d => d.daytype !== "workday";   // weekends and public holidays

  const names = geo.features.map(f => f.id);
  // The data uses English district names as keys; the page shows the Chinese ones.
  const zh = new Map(geo.features.map(f => [f.id, f.properties.district_zh]));
  const short = name => zh.get(name).replace("區", "");   // for tight spaces
  const place = name => name ? zh.get(name) : "全市";
  const inHours = h => h >= state.hours[0] && h < state.hours[1];
  const allDay = () => state.hours[0] === 0 && state.hours[1] === 24;

  // Views A and B. Hourly rates never depend on the hour filter; the totals and the ratio do.
  function summarize(year, [from, to]) {
    const inYear = d => year === "all" || d.year === year;
    const days = d3.rollup(calendar.filter(inYear), v => v.length, isOff);
    const sums = d3.rollup(counts.filter(inYear), v => d3.sum(v, d => d.crashes),
      d => d.district, isOff, d => d.hour);
    const total = rates => d3.sum(rates.slice(from, to));

    const districts = new Map(geo.features.map(f => {
      const name = f.id;
      const rates = off => HOURS.map(h => (sums.get(name).get(off).get(h) ?? 0) / days.get(off));
      const work = rates(false), off = rates(true);
      const workDay = total(work), offDay = total(off);
      return [name, {
        name, zh: f.properties.district_zh, work, off, workDay, offDay,
        ratio: workDay ? offDay / workDay : NaN,   // the measure views A and B share
        meanHour: d3.mean(work),                   // used by the "shapes" scale
        peak: d3.maxIndex(work),
        fewest: Math.round(Math.min(workDay * days.get(false), offDay * days.get(true)))   // crashes behind the ratio
      }];
    }));
    const all = [...districts.values()];
    const workDay = d3.sum(all, d => d.workDay), offDay = d3.sum(all, d => d.offDay);
    return { districts, days, city: { workDay, offDay, ratio: offDay / workDay } };
  }
  const cache = new Map();                          // each filter setting is worked out once
  function summary(year, hours) {
    const key = [year, ...hours].join();
    if (!cache.has(key)) cache.set(key, summarize(year, hours));
    return cache.get(key);
  }
  const current = () => summary(state.year, state.hours);

  // View C: crashes per day for one weekday and hour. `name` is a district, or null for the city.
  const byWeekday = d3.rollup(counts, v => d3.sum(v, d => d.crashes), d => d.district, d => d.year, d => d.dow, d => d.hour);
  const weekdays = d3.rollup(calendar, v => v.length, d => d.year, d => d.dow);
  const yearsOf = year => year === "all" ? YEARS : [year];
  function weekdayRate(name, year, dow, hour) {
    const crashes = d3.sum(name ? [name] : names, n => d3.sum(yearsOf(year), y => byWeekday.get(n)?.get(y)?.get(dow)?.get(hour) ?? 0));
    return crashes / d3.sum(yearsOf(year), y => weekdays.get(y).get(dow));
  }

  // View D: crashes per day in each month, for the picked hours.
  const byMonth = d3.rollup(monthCounts, v => d3.sum(v, d => d.crashes), d => d.district, d => d.year, d => d.month, d => d.hour);
  const monthDays = d3.rollup(calendar, v => v.length, d => d.year, d => d.month);
  const monthRates = (name, year) => d3.range(1, 13).map(month =>
    d3.sum(name ? [name] : names, n => d3.sum(HOURS.filter(inHours), h => byMonth.get(n).get(year).get(month)?.get(h) ?? 0))
    / monthDays.get(year).get(month));

  const value = (d, series, h) => d[series][h] / (state.scale === "rhythm" ? d.meanHour : 1);

  // Panels keep one order (three-year, all-day ratio, low to high) so they never move when a filter changes.
  const order = [...summary("all", ALL_DAY).districts.values()]
    .sort((a, b) => d3.ascending(a.ratio, b.ratio)).map(d => d.name);

  // One y-axis for every panel AND every year, so heights can always be compared.
  const yMax = { rhythm: 0, volume: 0 };
  for (const year of ["all", ...YEARS]) for (const d of summary(year, ALL_DAY).districts.values()) {
    const top = d3.max([...d.work, ...d.off]);
    yMax.volume = Math.max(yMax.volume, top);
    yMax.rhythm = Math.max(yMax.rhythm, top / d.meanHour);
  }

  /* ---------- 3A. Map ---------- */
  const mapSvg = d3.select("#map").append("svg").attr("role", "img");
  const layers = Object.fromEntries(["fill", "hex", "outline", "leader", "label"]
    .map(name => [name, mapSvg.append("g")]));

  // Districts too small for their label get it placed outside, with a leader line (lon, lat).
  const outside = { Datong: [121.474, 25.068], Wanhua: [121.468, 25.030], Zhongzheng: [121.484, 24.992] };
  const nudge = { Zhongshan: [-0.012, -0.022], Songshan: [0.012, 0.014], Shilin: [0, 0.02] };   // as a share of map width

  function drawMap(animate = false) {
    const width = document.querySelector("#map").clientWidth;
    const height = Math.min(width * 1.22, 560);
    mapSvg.attr("viewBox", `0 0 ${width} ${height}`).attr("height", height);
    const projection = d3.geoMercator().fitExtent([[2, 4], [width - 2, height - 4]], geo);
    const path = d3.geoPath(projection);
    const { districts, city } = current();
    const showHex = state.mapMode === "hotspots";

    // Diverging scale: neutral at the city value (Color p. 22). Ratios, not raw counts (Map p. 23).
    // Full color is at least 19 points from the city value, or further if a district needs it.
    const reach = Math.max(0.19, d3.max([...districts.values()].filter(d => Number.isFinite(d.ratio)), d => Math.abs(d.ratio - city.ratio)));
    const color = d3.scaleDiverging(
      [city.ratio - reach, city.ratio, city.ratio + reach],
      d3.piecewise(d3.interpolateLab, [css("--work"), css("--mid"), css("--off")])).clamp(true).unknown(css("--mid"));

    const areas = layers.fill.selectAll("path").data(geo.features, f => f.id).join("path")
      .attr("class", "district").attr("d", path)
      .on("pointerenter", (e, f) => update({ hover: f.id }))
      .on("pointerleave", () => update({ hover: null }))
      .on("click", (e, f) => { e.stopPropagation(); toggle(f.id); });
    areas.transition().duration(animate ? DURATION : 0)
      .attr("fill", f => showHex ? css("--mid") : color(districts.get(f.id).ratio));

    layers.outline.selectAll("path").data(geo.features, f => f.id).join("path").attr("class", "outline").attr("d", path);

    drawHexagons(showHex, projection);

    const at = f => {
      if (outside[f.id]) return projection(outside[f.id]);
      const [x, y] = path.centroid(f), [dx, dy] = nudge[f.id] ?? [0, 0];
      return [x + dx * width, y + dy * width];
    };
    layers.leader.selectAll("line").data(geo.features.filter(f => outside[f.id])).join("line").attr("class", "leader")
      .attr("x1", f => at(f)[0] + 18).attr("y1", f => at(f)[1])
      .attr("x2", f => path.centroid(f)[0]).attr("y2", f => path.centroid(f)[1]);
    const labels = layers.label.selectAll("text").data(geo.features, f => f.id).join("text")
      .attr("class", "mapLabel").attr("transform", f => `translate(${at(f)})`);
    labels.selectAll("tspan").data(f => showHex ? [short(f.id)] : [short(f.id), percent(districts.get(f.id).ratio)]).join("tspan")
      .attr("class", (d, i) => i ? "pct" : null).attr("x", 0).attr("dy", (d, i) => i ? "1.1em" : 0).text(d => d);

    mapSvg.attr("aria-label", showHex
      ? "臺北市地圖，以六邊形顯示每年事故件數"
      : `臺北市行政區地圖。放假日平均每日事故件數相當於上班日的百分比：${order.map(n => `${zh.get(n)} ${percent(districts.get(n).ratio)}`).join("、")}`);
    const when = allDay() ? "" : `（${hourLabel(...state.hours)}）`;
    d3.select("#mapTitle").text((showHex ? "事故集中在哪裡" : "放假日平均每日事故件數相當於上班日的百分比") + when);
    d3.select("#mapNote").text(showHex
      ? "六邊形寬約 600 公尺，不受行政區界影響，可用來檢查區界是否掩蓋了某些現象。"
      : `100% 表示放假日與上班日相同。全市：${percent(city.ratio)}。`);
    if (!showHex) drawLegend(d3.quantize(t => color(city.ratio - reach + 2 * reach * t), 9),
      [percent(Math.max(0, city.ratio - reach)), `全市 ${percent(city.ratio)}`, percent(city.ratio + reach)]);
  }

  // Hexagons have a fixed real-world size, so the pattern doesn't change with screen width.
  function drawHexagons(show, projection) {
    if (!show) { layers.hex.selectAll("path").remove(); return; }
    const [x0] = projection([121.55, 25.05]), [x1] = projection([121.56, 25.05]);
    const radius = (x1 - x0) / 1008 * 300 * 2 / Math.sqrt(3);   // 0.01° of longitude is about 1,008 m here
    const hexbin = d3.hexbin().radius(radius).x(d => d[0]).y(d => d[1]);
    const nYears = state.year === "all" ? YEARS.length : 1;
    const xy = points.filter(p => (state.year === "all" || p.year === state.year) && inHours(p.hour)).map(p => projection([p.lon, p.lat]));
    const bins = hexbin(xy);
    const perYear = b => b.length / nYears;
    const max = Math.max(1, d3.max(bins, perYear));
    // Square-root scale: a few very busy hexagons would otherwise flatten the rest.
    const ramp = d3.scaleSequentialSqrt(d3.interpolateLab(css("--mid"), css("--amount"))).domain([0, max]);
    layers.hex.selectAll("path").data(bins).join("path")
      .attr("d", hexbin.hexagon()).attr("transform", b => `translate(${b.x},${b.y})`).attr("fill", b => ramp(perYear(b)))
      .on("pointermove", (e, b) => showTip(e, `此六邊形內每年 ${d3.format(",.0f")(perYear(b))} 件`))
      .on("pointerleave", hideTip);
    // Purple, because blue already means "workday" in views A and B.
    drawLegend(d3.quantize(t => ramp(t * max), 9), ["0", `每年 ${d3.format(",.0f")(max)} 件`]);
  }

  function drawLegend(colors, labels) {
    const box = d3.select("#legend").html("");
    box.append("div").attr("class", "bar").style("background", `linear-gradient(90deg, ${colors.join(",")})`);
    box.append("div").attr("class", "ends").selectAll("span").data(labels).join("span").text(d => d);
  }

  /* ---------- 3B. Small multiples (same encoding, ordered panels: Facet pp. 13 and 34) ---------- */
  const panels = d3.select("#panels").selectAll(".panel").data(order).join("div")
    .attr("class", "panel").attr("role", "button").attr("tabindex", 0)
    .on("pointerenter", (e, name) => update({ hover: name }))
    .on("pointerleave", () => { hideTip(); update({ hover: null, hour: null }); })
    .on("click", (e, name) => { e.stopPropagation(); toggle(name); })
    .on("keydown", (e, name) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(name); }
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];   // arrow keys move the hour line
      if (step) { e.preventDefault(); update({ hover: name, hour: ((state.hour ?? 7) + step + 24) % 24 }); }
    })
    .on("blur", () => update({ hover: null, hour: null }));
  panels.append("h3").text(name => zh.get(name));
  panels.append("p");
  const panelSvg = panels.append("svg").attr("aria-hidden", "true");
  for (const c of ["band", "axes", "lines", "cursor"]) panelSvg.append("g").attr("class", c);

  const margin = { top: 6, right: 4, bottom: 18, left: 22 };
  let x, y;   // shared by all 12 panels

  function drawPanels(animate = false) {
    const { districts } = current();
    const width = panelSvg.node().clientWidth;
    const height = 112;
    x = d3.scaleLinear([0, 23], [margin.left, width - margin.right]);
    y = d3.scaleLinear([0, yMax[state.scale]], [height - margin.bottom, margin.top]);   // starts at 0 (Tables p. 20)
    const ticks = state.scale === "rhythm" ? [0, 1, 2, 3] : [0, 0.5, 1];
    const line = d3.line().x((d, h) => x(h)).y(d => y(d));
    const t = d3.transition().duration(animate ? DURATION : 0);

    panelSvg.attr("viewBox", `0 0 ${width} ${height}`).attr("height", height);
    // Shade the picked hours, so the filter is visible here too.
    panelSvg.select(".band").selectAll("rect").data(allDay() ? [] : [state.hours]).join("rect").attr("class", "picked")
      .attr("x", ([from]) => x(from)).attr("width", ([from, to]) => Math.max(3, x(to - 1) - x(from)))
      .attr("y", margin.top).attr("height", height - margin.top - margin.bottom);
    const axes = panelSvg.select(".axes");
    axes.selectAll("line").data(ticks).join("line").attr("class", "grid")
      .attr("x1", margin.left).attr("x2", width - margin.right).attr("y1", y).attr("y2", y);
    axes.selectAll(".y").data(ticks).join("text").attr("class", "y")
      .attr("x", margin.left - 4).attr("y", y).attr("dy", "0.32em").attr("text-anchor", "end").text(d => d);
    axes.selectAll(".x").data([0, 6, 12, 18]).join("text").attr("class", "x")
      .attr("x", x).attr("y", height - 4).attr("text-anchor", d => d ? "middle" : "start").text(d => d);

    panelSvg.select(".lines").selectAll("path")
      .data(name => ["work", "off"].map(series => ({ series, values: HOURS.map(h => value(districts.get(name), series, h)) })))
      .join("path").attr("class", d => `curve ${d.series}`)
      .transition(t).attr("d", d => line(d.values));

    panels.select("p").each(function (name) {
      const d = districts.get(name);
      d3.select(this).html("").append("span").text("上班日的 ");
      d3.select(this).append("b").text(percent(d.ratio));
    });
    panels.attr("aria-label", name => {
      const d = districts.get(name);
      return `${zh.get(name)}：上班日平均每日 ${one(d.workDay)} 件，放假日 ${one(d.offDay)} 件，相當於上班日的 ${percent(d.ratio)}。上班日尖峰為 ${hourLabel(d.peak)}。`;
    });
    d3.select("#scaleNote").text(state.scale === "rhythm"
      ? "高度：1＝該區上班日平均每小時件數。"
      : "高度：該時段平均每日件數。");
    const thin = [...districts.values()].filter(d => d.fewest < 30).length;
    d3.select("#noise").text(thin
      ? `注意：12 區中有 ${thin} 區的百分比是由不到 30 件事故算出，容易受偶然因素影響。`
      : state.year === "all"
        ? "百分比與地圖相同；各區依全天的百分比由小到大排列。橫軸：時（0–23）。"
        : "各區維持三年合計的排列順序。單一年度每小時的件數不多，細小起伏多屬隨機變動。");
  }

  // Pointer anywhere in a panel finds the nearest hour; the line then shows in all 12 panels (Facet p. 15).
  panelSvg.on("pointermove", function (e, name) {
    const hour = Math.max(0, Math.min(23, Math.round(x.invert(d3.pointer(e, this)[0]))));
    const d = current().districts.get(name);
    showTip(e, `${zh.get(name)}，${hourLabel(hour)}\n上班日：平均每日 ${two(d.work[hour])} 件\n放假日：平均每日 ${two(d.off[hour])} 件`);
    update({ hour });
  });

  function drawCursor() {
    const { districts } = current(), h = state.hour;
    const cursor = panelSvg.select(".cursor");
    cursor.selectAll("line").data(h === null ? [] : [h]).join("line").attr("class", "cross")
      .attr("x1", x).attr("x2", x).attr("y1", margin.top).attr("y2", y(0));
    heat.hover.selectAll("rect").data(h === null ? [] : [h]).join("rect").attr("class", "hourBox")
      .attr("x", hx).attr("width", hx(1) - hx(0)).attr("y", heatMargin.top).attr("height", 7 * ROW);
    cursor.selectAll("circle")
      .data(name => h === null ? [] : ["work", "off"].map(s => ({ s, v: value(districts.get(name), s, h) })))
      .join("circle").attr("class", d => `dot ${d.s}`).attr("r", 4).attr("cx", () => x(h)).attr("cy", d => y(d.v));
  }

  /* ---------- 3C. Heatmap: two keys, one value (Tables p. 22) ---------- */
  const heatSvg = d3.select("#heatmap").append("svg").attr("role", "img");
  const heat = Object.fromEntries(["cells", "axis", "hover", "brush"].map(c => [c, heatSvg.append("g").attr("class", c)]));
  const heatMargin = { top: 4, right: 2, bottom: 20, left: 34 }, ROW = 20;
  const heatHeight = heatMargin.top + 7 * ROW + heatMargin.bottom;
  const hx = d3.scaleLinear([0, 24], [heatMargin.left, 300]);       // left edge of each hour
  const brush = d3.brushX().touchable(false).on("brush end", brushed);   // on touch screens the Hours buttons do this job
  const shown = () => state.hover ?? state.selected;                 // C and D follow the same district as the readout

  function drawHeatmap() {
    const width = document.querySelector("#heatmap").clientWidth, name = shown();
    hx.range([heatMargin.left, width - heatMargin.right]);
    heatSvg.attr("viewBox", `0 0 ${width} ${heatHeight}`).attr("height", heatHeight);

    // The scale covers every year of this district, so switching years never changes what a color means.
    const cells = year => d3.cross(d3.range(1, 8), HOURS, (dow, hour) => ({ dow, hour, rate: weekdayRate(name, year, dow, hour) }));
    const max = heatMax(name, cells);
    const ramp = d3.scaleSequential(d3.interpolateLab(css("--mid"), css("--amount"))).domain([0, max]);

    heat.cells.selectAll("rect").data(cells(state.year)).join("rect")
      .attr("x", d => hx(d.hour) + 0.5).attr("width", hx(1) - hx(0) - 1)
      .attr("y", d => heatMargin.top + (d.dow - 1) * ROW + 0.5).attr("height", ROW - 1)
      .attr("fill", d => ramp(d.rate)).classed("dim", d => !inHours(d.hour));
    heat.axis.selectAll(".day").data(DAYS).join("text").attr("class", "day")
      .attr("x", heatMargin.left - 6).attr("y", (d, i) => heatMargin.top + (i + 0.5) * ROW).attr("dy", "0.35em").attr("text-anchor", "end").text(d => d);
    heat.axis.selectAll(".hr").data([0, 6, 12, 18, 24]).join("text").attr("class", "hr")
      .attr("x", hx).attr("y", heatHeight - 5).attr("text-anchor", d => d === 0 ? "start" : d === 24 ? "end" : "middle").text(d => d);

    d3.select("#heatTitle").text(`星期與時段：${place(name)}`);
    d3.select("#heatNote").text(allDay()
      ? touch ? "請用上方的「時段」按鈕篩選所有圖表。" : "左右拖曳選取時段，即可篩選其他圖表。"
      : `目前顯示 ${hourLabel(...state.hours)}。${touch ? "選「全天」即可清除。" : "點一下熱度圖即可清除。"}`);
    heatSvg.attr("aria-label", `${place(name)}各星期與時段平均每日事故件數熱度圖。最高值：單一時段平均每日 ${two(max)} 件。`);
    const legend = d3.select("#heatLegend").html("");
    legend.append("span").text("0");
    legend.append("i").style("background", `linear-gradient(90deg, ${d3.quantize(t => ramp(t * max), 5).join(",")})`);
    legend.append("span").text(`該時段平均每日 ${max < 2 ? two(max) : one(max)} 件`);
  }
  const heatMaxima = new Map();
  function heatMax(name, cells) {
    if (!heatMaxima.has(name)) heatMaxima.set(name, d3.max(["all", ...YEARS].flatMap(cells), d => d.rate));
    return heatMaxima.get(name);
  }

  // Dragging picks whole hours: any hour the drag touches is included.
  function brushed(e) {
    if (!e.sourceEvent) return;                       // we moved the brush ourselves, nothing to do
    if (!e.selection) { if (e.type === "end") update({ hours: ALL_DAY }); return; }
    const [from, to] = e.selection.map(hx.invert);
    const hours = [Math.max(0, Math.floor(from + 0.05)), Math.min(24, Math.ceil(to - 0.05))];
    if (hours[1] > hours[0] && hours.join() !== state.hours.join()) update({ hours });
    if (e.type === "end") placeBrush();               // snap the box to whole hours
  }
  function placeBrush() {
    brush.extent([[hx(0), heatMargin.top], [hx(24), heatMargin.top + 7 * ROW]]);
    heat.brush.call(brush).call(brush.move, allDay() ? null : state.hours.map(hx));
  }
  heatSvg.on("pointermove", e => {
    const [px, py] = d3.pointer(e, heatSvg.node());
    const hour = Math.floor(hx.invert(px)), dow = Math.floor((py - heatMargin.top) / ROW) + 1;
    if (hour < 0 || hour > 23 || dow < 1 || dow > 7) { hideTip(); return update({ hour: null }); }
    showTip(e, `${place(shown())}，${DAYS[dow - 1]} ${hourLabel(hour)}\n平均每日 ${two(weekdayRate(shown(), state.year, dow, hour))} 件`);
    if (hour !== state.hour) update({ hour });
  }).on("pointerleave", () => { hideTip(); update({ hour: null }); });

  /* ---------- 3D. Monthly lines: all three years stay visible (eyes beat memory, Rules p. 21) ---------- */
  const monthSvg = d3.select("#months").append("svg").attr("role", "img");
  const month = Object.fromEntries(["axis", "lines", "hits", "labels", "cursor"].map(c => [c, monthSvg.append("g").attr("class", c)]));
  const mm = { top: 8, right: 56, bottom: 20, left: 34 }, monthHeight = 188;
  const mx = d3.scalePoint(d3.range(12), [mm.left, 300]);
  let monthData = [], my;

  function drawMonths() {
    const width = document.querySelector("#months").clientWidth, name = shown();
    mx.range([mm.left, width - mm.right]);
    monthSvg.attr("viewBox", `0 0 ${width} ${monthHeight}`).attr("height", monthHeight);
    monthData = YEARS.map(year => ({ year, rates: monthRates(name, year) }));
    my = d3.scaleLinear([0, d3.max(monthData, d => d3.max(d.rates)) || 1], [monthHeight - mm.bottom, mm.top]).nice(4);
    const line = d3.line().x((d, i) => mx(i)).y(my);
    const chosen = d => d.year === state.year, faded = d => state.year !== "all" && !chosen(d);

    month.axis.selectAll("line").data(my.ticks(4)).join("line").attr("class", "grid")
      .attr("x1", mm.left).attr("x2", width - mm.right).attr("y1", my).attr("y2", my);
    month.axis.selectAll(".y").data(my.ticks(4)).join("text").attr("class", "y")
      .attr("x", mm.left - 6).attr("y", my).attr("dy", "0.32em").attr("text-anchor", "end").text(my.tickFormat(4));
    month.axis.selectAll(".x").data(MONTHS).join("text").attr("class", "x")
      .attr("x", (d, i) => mx(i)).attr("y", monthHeight - 5).attr("text-anchor", "middle").text((d, i) => i % 2 ? "" : d);

    month.lines.selectAll("path").data(monthData, d => d.year).join("path")
      .attr("class", d => `yearLine y${d.year}`).classed("chosen", chosen).classed("faded", faded).attr("d", d => line(d.rates));
    month.lines.selectAll("path").filter(chosen).raise();
    // Invisible thick lines make the thin ones easy to click.
    month.hits.selectAll("path").data(monthData, d => d.year).join("path").attr("d", d => line(d.rates))
      .on("click", (e, d) => pickYear(d.year));

    // Year names sit at the line ends; push them apart when the ends are close together.
    const ends = monthData.map(d => ({ ...d, y: my(d.rates[11]) })).sort((a, b) => a.y - b.y);
    ends.forEach((d, i) => { if (i) d.y = Math.max(d.y, ends[i - 1].y + 15); });
    const overflow = Math.max(0, ends[2].y - (monthHeight - mm.bottom));
    month.labels.selectAll("text").data(ends, d => d.year).join("text")
      .attr("x", width - mm.right + 24).attr("y", d => d.y - overflow).attr("dy", "0.35em").text(d => d.year)
      .classed("chosen", chosen).classed("faded", faded).on("click", (e, d) => pickYear(d.year));

    month.labels.selectAll("line").data(ends, d => d.year).join("line")      // a short piece of the line as its key
      .attr("class", d => `yearLine y${d.year}`).classed("chosen", chosen).classed("faded", faded)
      .attr("x1", width - mm.right + 7).attr("x2", width - mm.right + 20).attr("y1", d => d.y - overflow).attr("y2", d => d.y - overflow);

    d3.select("#monthTitle").text(`各月平均每日事故件數：${place(name)}`);
    d3.select("#monthNote").text((allDay() ? "" : `僅計 ${hourLabel(...state.hours)}。`) + "點選折線即可篩選該年度。");
    monthSvg.attr("aria-label", `${place(name)}各月平均每日事故件數。${monthData.map(d => `${d.year} 年：${one(d3.min(d.rates))} 至 ${one(d3.max(d.rates))} 件`).join("；")}。`);
  }
  const pickYear = year => update({ year: state.year === year ? "all" : year }, true);

  monthSvg.on("pointermove", e => {
    const i = d3.minIndex(d3.range(12), k => Math.abs(mx(k) - d3.pointer(e, monthSvg.node())[0]));
    month.cursor.selectAll("line").data([i]).join("line").attr("class", "cross").attr("x1", mx).attr("x2", mx).attr("y1", mm.top).attr("y2", my(0));
    month.cursor.selectAll("circle").data(monthData).join("circle").attr("class", d => `yearDot y${d.year}`).attr("r", 4).attr("cx", mx(i)).attr("cy", d => my(d.rates[i]));
    showTip(e, `${place(shown())}，${MONTHS[i]}\n` + monthData.map(d => `${d.year} 年：平均每日 ${one(d.rates[i])} 件`).join("\n"));
  }).on("pointerleave", () => { hideTip(); month.cursor.selectAll("*").remove(); });

  /* ---------- 4. Linking: every view reads the same state ---------- */
  function update(change, animate = false) {
    const before = { ...state }, shownBefore = shown();
    Object.assign(state, change);
    const changed = (...keys) => keys.some(k => String(state[k]) !== String(before[k]));
    const newDistrict = shown() !== shownBefore;

    if (changed("year", "hours", "mapMode")) drawMap(animate);
    if (changed("year", "hours", "scale")) { drawPanels(animate); drawTable(); }
    if (changed("year", "hours") || newDistrict) { drawHeatmap(); drawMonths(); }
    if (changed("hours") && !brushing()) placeBrush();
    if (changed("year", "hours")) syncControls();
    drawCursor();
    highlight();
  }
  const brushing = () => d3.brushSelection(heat.brush.node()) && heat.brush.node().matches(":active");
  const toggle = name => update({ selected: state.selected === name ? null : name });

  function syncControls() {      // the filters can also change from inside the charts
    d3.selectAll("#year input").property("checked", d => d[0] === state.year);
    d3.selectAll("#hours input").property("checked", d => String(d[0]) === String(state.hours));
  }

  function highlight() {
    const on = name => name === state.selected || name === state.hover;
    panels.classed("on", on).attr("aria-pressed", name => name === state.selected);
    // An outline, not a new fill, so the color coding stays readable (Manipulate p. 23).
    layers.outline.selectAll("path").classed("on", f => on(f.id)).filter(f => on(f.id)).raise();

    const { districts, city } = current(), d = districts.get(state.hover ?? state.selected);
    const when = allDay() ? "" : `（${hourLabel(...state.hours)}）`;
    const { workDay, offDay, ratio } = d ?? city;
    const text = `${place(d?.name)}${when}：上班日平均每日 ${one(workDay)} 件，放假日 ${one(offDay)} 件，相當於上班日的 ${percent(ratio)}。`
      + (!d ? "點選行政區，即可在所有圖表中追蹤該區。" : allDay() ? `上班日尖峰為 ${hourLabel(d.peak)}。` : "");
    const readout = document.querySelector("#readout");
    if (readout.textContent !== text) readout.textContent = text;
  }

  document.addEventListener("click", e => { if (!e.target.closest("form, details, a, .detail")) update({ selected: null }); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") update({ selected: null, hover: null, hour: null, hours: ALL_DAY }); });

  const tip = d3.select("#tip");
  function showTip(e, text) {
    tip.attr("hidden", null).text(text);
    const w = tip.node().offsetWidth;
    tip.style("left", `${Math.max(8, Math.min(e.pageX + 14, document.documentElement.clientWidth - w - 8))}px`).style("top", `${e.pageY + 16}px`);
  }
  function hideTip() { tip.attr("hidden", true); }

  function drawTable() {
    const { districts } = current();
    const rows = order.map(name => { const d = districts.get(name);
      return [d.zh, one(d.workDay), one(d.offDay), percent(d.ratio), hourLabel(d.peak)]; });
    d3.select("#tableWhat").text(`${state.year === "all" ? "2023–2025" : state.year} 年，${allDay() ? "全天" : hourLabel(...state.hours)}`);
    const table = d3.select("#table").html("");
    table.append("thead").append("tr").selectAll("th")
      .data(["行政區", "上班日平均每日件數", "放假日平均每日件數", "放假日相當於上班日", "上班日尖峰時段"]).join("th").text(d => d);
    table.append("tbody").selectAll("tr").data(rows).join("tr").selectAll("td").data(d => d).join("td").text(d => d);
  }

  /* ---------- Controls ---------- */
  function radios(key, options) {
    const labels = d3.select(`#${key}`).selectAll("label").data(options).join("label");
    labels.append("input").attr("type", "radio").attr("name", key).attr("id", d => `${key}-${String(d[0]).replace(",", "-")}`)
      .property("checked", d => String(d[0]) === String(state[key])).on("change", (e, d) => update({ [key]: d[0] }, true));
    labels.append("span").text(d => d[1]);
  }
  radios("year", [["all", "全部"], ...YEARS.map(y => [y, String(y)])]);
  radios("hours", [[ALL_DAY, "全天"], [[0, 6], "凌晨 0–6 時"], [[7, 10], "早上 7–10 時"], [[17, 19], "傍晚 17–19 時"]]);
  radios("mapMode", [["districts", "行政區"], ["hotspots", "熱區"]]);
  radios("scale", [["rhythm", "比型態"], ["volume", "比件數"]]);

  /* ---------- First draw, and redraw when size or theme changes ---------- */
  const redraw = () => { drawMap(); drawPanels(); drawHeatmap(); placeBrush(); drawMonths(); drawCursor(); highlight(); };
  redraw();
  drawTable();
  let lastWidth = innerWidth;
  addEventListener("resize", () => { if (innerWidth !== lastWidth) { lastWidth = innerWidth; redraw(); } });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
  new MutationObserver(redraw).observe(document.documentElement, { attributeFilter: ["data-theme"] });
}
