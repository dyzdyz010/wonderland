import {
  area,
  axisBottom,
  axisLeft,
  bisector,
  curveMonotoneX,
  easeCubicOut,
  line,
  pointer,
  scaleBand,
  scaleLinear,
  select,
  transition as d3Transition,
} from "d3";
import type { Locale } from "../../i18n/config";
import { INDICATORS, PILLARS, SOURCES } from "./data";
import type { HistoryPoint } from "./model";
import type {
  ElasticityConfig,
  EvaluatedState,
  IndicatorId,
  QmcSummary,
  RegimeClassification,
  ScoreLogEntry,
} from "./types";

// Keep d3-transition active through Vite/Rollup tree-shaking and coordinate a single shared transition
function makeSharedTransition(animate: boolean, dur: number) {
  const canAnimate =
    animate &&
    typeof document !== "undefined" &&
    !document.hidden &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return canAnimate ? d3Transition().duration(dur).ease(easeCubicOut) : null;
}

interface ThemeColors {
  bg: string;
  cardBg: string;
  text: string;
  muted: string;
  accent: string;
  cog: string;
  phys: string;
  warn: string;
  ok: string;
  grid: string;
  isDark: boolean;
}

export function readThemeColors(root: HTMLElement): ThemeColors {
  const cs = getComputedStyle(root);
  const docCs = getComputedStyle(document.documentElement);
  const pick = (v: string, fallback: string) =>
    cs.getPropertyValue(v).trim() || docCs.getPropertyValue(v).trim() || fallback;
  const isDark = document.documentElement.classList.contains("dark");
  const isOcean = document.documentElement.dataset.colorPreset === "ocean";
  return {
    bg: pick("--color-bg", isDark ? "#1a1816" : "#eeeeee"),
    cardBg: isDark ? (isOcean ? "#161433" : "#23201d") : "#faf9f7",
    text: pick("--color-default", isDark ? "#ece2d6" : "#4E3F42"),
    muted: pick("--color-gray", isDark ? "#b3aca4" : "#645c5e"),
    accent: pick("--sd-accent", pick("--color-accent", isDark ? "#ff6b5d" : "#de4331")),
    cog: pick("--sd-cog", isDark ? "#7aa2ff" : "#3b6ef6"),
    phys: pick("--sd-phys", isDark ? "#f59e0b" : "#d97706"),
    warn: pick("--sd-warn", isDark ? "#fb923c" : "#c2410c"),
    ok: pick("--sd-ok", isDark ? "#4ade80" : "#15803d"),
    grid: isDark ? "rgba(236,226,214,0.14)" : "rgba(78,63,66,0.12)",
    isDark,
  };
}

export function formatRawShort(id: IndicatorId, val: number, locale: Locale): string {
  switch (id) {
    case "I1.1":
      return `${val.toFixed(1)} ECI`;
    case "I1.2":
    case "I2.2":
    case "I4.1":
    case "I5.2":
      return `${val.toFixed(1)}%`;
    case "I2.1":
      return val >= 100 ? `${Math.round(val)} h` : `${val.toFixed(val < 10 ? 1 : 0)} h`;
    case "I3.1":
      return val.toExponential(1).replace("e+", "×10^");
    case "I3.2":
      return val >= 1000 ? `${(val / 1000).toFixed(1)}k q/$` : `${val.toFixed(0)} q/$`;
    case "I4.2": {
      const arrB = Math.round((val / 100) * 25000);
      return `${val.toFixed(2)}% (~$${arrB}B)`;
    }
    case "I5.1":
      return `${Math.round(val).toLocaleString("en-US")}${locale === "zh" ? " 台/年" : "/yr"}`;
    case "I6.1":
      return `${val.toFixed(1)} GW/${locale === "zh" ? "年" : "yr"}`;
    case "I6.2":
      return `${val.toFixed(2)} ${locale === "zh" ? "年" : "yr"}`;
  }
}

function positionTooltip(tip: HTMLElement, host: HTMLElement, clientX: number, clientY: number) {
  const rect = host.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const tipW = tip.offsetWidth || 240;
  const tipH = tip.offsetHeight || 100;
  const left = x + 16 + tipW > rect.width ? Math.max(8, x - tipW - 14) : Math.max(8, x + 16);
  const top = y + tipH + 12 > rect.height ? Math.max(8, y - tipH - 12) : Math.max(8, y - 18);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

// ============================================================================
// 1. D3.js Interactive Bottleneck Barrel Waterline Chart
// ============================================================================
export type BarrelViewMode = "pillars" | "indicators";
export type BarrelSortMode = "track" | "ascending";

interface BarrelDatum {
  key: string;
  code: string;
  label: string;
  subLabel: string;
  fullName: string;
  track: "cog" | "phys";
  score: number;
  low: number;
  high: number;
  leverage: number;
  rightCensored: boolean;
  rawText: string;
  anchorText: string;
  sourceLabel: string;
}

export function createBarrelChart(
  root: HTMLElement,
  container: HTMLElement,
  tooltip: HTMLElement,
  locale: Locale,
  onSelectKey?: (key: string, mode: BarrelViewMode) => void,
) {
  const sourceMap = Object.fromEntries(SOURCES.map((s) => [s.id, s]));
  const W = 980;
  const H = 414;
  const margin = { top: 48, right: 112, bottom: 94, left: 46 };
  const innerW = W - margin.left - margin.right;
  const innerH = H - margin.top - margin.bottom;

  container.innerHTML = "";
  const svg = select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${W} ${H}`)
    .attr("class", "sd-d3-svg sd-barrel-svg")
    .attr("role", "img")
    .attr("aria-label", locale === "zh" ? "木桶短板水位剖面图" : "Bottleneck Barrel Waterline Chart");

  const defs = svg.append("defs");
  const waterGrad = defs
    .append("linearGradient")
    .attr("id", "sd-water-grad")
    .attr("x1", "0%")
    .attr("y1", "0%")
    .attr("x2", "0%")
    .attr("y2", "100%");
  waterGrad.append("stop").attr("offset", "0%").attr("class", "sd-wg-top");
  waterGrad.append("stop").attr("offset", "100%").attr("class", "sd-wg-bot");

  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);
  const gGrid = g.append("g").attr("class", "sd-grid");
  const gWater = g.append("g").attr("class", "sd-water-layer");
  const gStaves = g.append("g").attr("class", "sd-staves-layer");
  const gWaterline = g.append("g").attr("class", "sd-waterline-layer");
  const gXAxis = g.append("g").attr("class", "sd-xaxis").attr("transform", `translate(0,${innerH})`);
  const gYAxis = g.append("g").attr("class", "sd-yaxis");

  const y = scaleLinear().domain([0, 100]).range([innerH, 0]);

  const waterRect = gWater
    .append("rect")
    .attr("x", 0)
    .attr("width", innerW)
    .attr("fill", "url(#sd-water-grad)");

  const trackDivider = gWater
    .append("line")
    .attr("y1", -6)
    .attr("y2", innerH)
    .attr("stroke-dasharray", "3 4")
    .attr("stroke-width", 1.2);

  const trackHeaderCog = gWater
    .append("text")
    .attr("y", -32)
    .attr("text-anchor", "middle")
    .attr("font-size", "10.5px")
    .attr("font-weight", 700);

  const trackHeaderPhys = gWater
    .append("text")
    .attr("y", -32)
    .attr("text-anchor", "middle")
    .attr("font-size", "10.5px")
    .attr("font-weight", 700);

  const m1Line = gWaterline
    .append("line")
    .attr("x1", 0)
    .attr("x2", innerW)
    .attr("stroke-dasharray", "5 4")
    .attr("stroke-width", 1.4);

  const m1Tag = gWaterline
    .append("text")
    .attr("x", innerW + 8)
    .attr("dy", "0.32em")
    .attr("class", "sd-d3-ref-label");

  const cesLine = gWaterline
    .append("line")
    .attr("x1", -4)
    .attr("x2", innerW + 4)
    .attr("stroke-width", 2.4);

  const cesBadge = gWaterline.append("g").attr("class", "sd-ces-pill");
  cesBadge
    .append("rect")
    .attr("x", innerW + 6)
    .attr("y", -11)
    .attr("width", 88)
    .attr("height", 22)
    .attr("rx", 11);
  const cesBadgeText = cesBadge
    .append("text")
    .attr("x", innerW + 50)
    .attr("y", 0.5)
    .attr("text-anchor", "middle")
    .attr("dy", "0.32em")
    .attr("class", "sd-d3-pill-text");

  let activeTouchKey: string | null = null;
  svg.on("click", (ev: MouseEvent) => {
    const target = ev.target as Element | null;
    if (!target?.closest(".sd-stave")) {
      activeTouchKey = null;
      tooltip.hidden = true;
    }
  });

  let lastArgs: {
    state: EvaluatedState;
    qmc: QmcSummary;
    raw: Record<IndicatorId, number>;
    elast: ElasticityConfig;
    mode: BarrelViewMode;
    sort: BarrelSortMode;
  } | null = null;

  function buildData(
    state: EvaluatedState,
    qmc: QmcSummary,
    raw: Record<IndicatorId, number>,
    mode: BarrelViewMode,
    sort: BarrelSortMode,
  ): BarrelDatum[] {
    let list: BarrelDatum[];
    if (mode === "pillars") {
      list = PILLARS.map((p) => {
        const children = INDICATORS.filter((i) => i.pillar === p.id);
        const score = state.pillars[p.id] ?? 0;
        const lev = children.reduce((acc, ch) => acc + (state.leverageShares[ch.id] ?? 0), 0);
        const qmcInt = qmc.pillars[p.id];
        const low = Math.min(score, qmcInt ? qmcInt.p05 : score);
        const high = Math.max(score, qmcInt ? qmcInt.p95 : score);
        const rc = children.some((ch) => ch.rightCensored);
        const childSummary = children
          .map((ch) => `${ch.shortName[locale]}: ${formatRawShort(ch.id, raw[ch.id], locale)}`)
          .join(" · ");
        return {
          key: p.id,
          code: p.id,
          label: p.shortName[locale],
          subLabel: "",
          fullName: p.name[locale],
          track: p.track,
          score,
          low,
          high,
          leverage: lev,
          rightCensored: rc,
          rawText: childSummary,
          anchorText:
            locale === "zh"
              ? `轨内权重 ${(p.weightInTrack * 100).toFixed(0)}%`
              : `Track weight ${(p.weightInTrack * 100).toFixed(0)}%`,
          sourceLabel: children.map((c) => c.id).join(" + "),
        };
      });
    } else {
      list = INDICATORS.map((ind) => {
        const score = state.scores[ind.id] ?? 0;
        const qmcInt = qmc.indicators[ind.id];
        const low = Math.min(score, qmcInt ? qmcInt.p05 : score);
        const high = Math.max(score, qmcInt ? qmcInt.p95 : score);
        const srcText = ind.sourceIds.map((id) => `[${id}] ${sourceMap[id]?.publisher ?? ""}`).join(", ");
        return {
          key: ind.id,
          code: ind.id,
          label: ind.id,
          subLabel: ind.compactAxisLabel[locale],
          fullName: ind.name[locale],
          track: ind.track,
          score,
          low,
          high,
          leverage: state.leverageShares[ind.id] ?? 0,
          rightCensored: Boolean(ind.rightCensored),
          rawText: formatRawShort(ind.id, raw[ind.id], locale),
          anchorText: `0 = ${ind.a0} → 100 = ${ind.a100} (${ind.transform})`,
          sourceLabel: srcText,
        };
      });
    }

    if (sort === "ascending") {
      list = [...list].sort((a, b) => a.score - b.score);
    }
    return list;
  }

  function showStaveTooltip(
    d: BarrelDatum,
    state: EvaluatedState,
    th: ThemeColors,
    clientX: number,
    clientY: number,
    touchHint: boolean,
  ) {
    const gap = d.score - state.sGlobal;
    const gapStr =
      gap < -0.05
        ? `<span style="color:${th.warn};font-weight:700">${locale === "zh" ? "低于水位" : "Below waterline"} ${gap.toFixed(1)}</span>`
        : `<span style="color:${th.muted}">${locale === "zh" ? "高于水位" : "Above waterline"} +${gap.toFixed(1)}</span>`;
    const tapMore = touchHint
      ? `<div class="sd-tt-tap">${locale === "zh" ? "再次点按展开底层口径与一手信源 →" : "Tap again to inspect primary sources →"}</div>`
      : "";
    tooltip.innerHTML = `
      <div class="sd-tt-head">
        <span class="sd-tt-dot" style="background:${d.track === "cog" ? th.cog : th.phys}"></span>
        <strong>${d.code !== d.label ? `${d.code} · ` : ""}${d.fullName}</strong>
      </div>
      <div class="sd-tt-grid">
        <span>${locale === "zh" ? "得分 / 90% CI" : "Score / 90% CI"}</span>
        <strong class="sd-num">${d.score.toFixed(1)} (${d.low.toFixed(1)}–${d.high.toFixed(1)}${d.rightCensored ? "↑" : ""})</strong>
        <span>${locale === "zh" ? "当前值" : "Value"}</span>
        <strong class="sd-num">${d.rawText}</strong>
        <span>${locale === "zh" ? "归一化边际杠杆" : "Marginal Leverage"}</span>
        <strong class="sd-num">${d.leverage.toFixed(1)}%</strong>
        <span>${locale === "zh" ? "相对水位" : "vs. Waterline"}</span>
        <span>${gapStr}</span>
      </div>
      <div class="sd-tt-foot">${d.anchorText} · ${d.sourceLabel}</div>
      ${tapMore}
    `;
    tooltip.hidden = false;
    positionTooltip(tooltip, root.querySelector(".sd-barrel-host") ?? container, clientX, clientY);
  }

  function update(
    state: EvaluatedState,
    qmc: QmcSummary,
    raw: Record<IndicatorId, number>,
    elast: ElasticityConfig,
    mode: BarrelViewMode,
    sort: BarrelSortMode,
    animate = true,
  ) {
    lastArgs = { state, qmc, raw, elast, mode, sort };
    svg.selectAll("*").interrupt();
    const th = readThemeColors(root);
    const data = buildData(state, qmc, raw, mode, sort);
    const sharedT = makeSharedTransition(animate, 260);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr = (sel: any) => (sharedT ? sel.transition(sharedT) : sel);

    waterGrad.select(".sd-wg-top").attr("stop-color", th.accent).attr("stop-opacity", th.isDark ? 0.14 : 0.12);
    waterGrad.select(".sd-wg-bot").attr("stop-color", th.accent).attr("stop-opacity", 0.02);

    // Grid & Y-axis
    gGrid.selectAll("*").remove();
    [0, 20, 40, 60, 80, 100].forEach((tk) => {
      gGrid
        .append("line")
        .attr("x1", 0)
        .attr("x2", innerW)
        .attr("y1", y(tk))
        .attr("y2", y(tk))
        .attr("stroke", th.grid)
        .attr("stroke-width", tk === 0 ? 1.5 : 1);
    });

    gYAxis
      .call(axisLeft(y).tickValues([0, 20, 40, 60, 80, 100]).tickSize(0).tickPadding(10))
      .call((sel) => sel.select(".domain").remove())
      .selectAll("text")
      .attr("fill", th.muted)
      .attr("font-size", "11px")
      .attr("font-family", "var(--vp-font-family-mono)");

    gGrid
      .append("text")
      .attr("x", -10)
      .attr("y", -12)
      .attr("text-anchor", "end")
      .attr("fill", th.muted)
      .attr("font-size", "10px")
      .attr("font-family", "var(--vp-font-family-mono)")
      .text(locale === "zh" ? "分值" : "Score");

    const x = scaleBand<string>()
      .domain(data.map((d) => d.key))
      .range([0, innerW])
      .padding(mode === "pillars" ? 0.28 : 0.24);

    const bw = x.bandwidth();
    const wlY = y(state.sGlobal);
    const m1Y = y(state.sGlobalM1);

    // Track divider & top track headers (in track-grouped mode)
    if (sort === "track") {
      const midIdx = data.length / 2;
      const leftEnd = (x(data[midIdx - 1].key) ?? 0) + bw;
      const rightStart = x(data[midIdx].key) ?? leftEnd;
      const divX = (leftEnd + rightStart) / 2;
      trackDivider.attr("opacity", 1).attr("x1", divX).attr("x2", divX).attr("stroke", th.grid);
      trackHeaderCog
        .attr("opacity", 0.9)
        .attr("x", divX / 2)
        .attr("fill", th.cog)
        .text(locale === "zh" ? "认知与软件研发轨" : "Cognitive & AI R&D Track");
      trackHeaderPhys
        .attr("opacity", 0.9)
        .attr("x", divX + (innerW - divX) / 2)
        .attr("fill", th.phys)
        .text(locale === "zh" ? "物理与经济落地轨" : "Physical & Economic Track");
    } else {
      trackDivider.attr("opacity", 0);
      trackHeaderCog.attr("opacity", 0);
      trackHeaderPhys.attr("opacity", 0);
    }

    tr(waterRect)
      .attr("y", wlY)
      .attr("height", Math.max(0, innerH - wlY));

    const staveGroups = gStaves
      .selectAll<SVGGElement, BarrelDatum>("g.sd-stave")
      .data(data, (d) => d.key);

    staveGroups.exit().remove();

    const enter = staveGroups
      .enter()
      .append("g")
      .attr("class", "sd-stave")
      .attr("tabindex", "0")
      .attr("role", "button")
      .style("cursor", "pointer")
      .style("outline", "none")
      .attr("transform", (d) => `translate(${x(d.key) ?? 0}, 0)`);

    enter.append("rect").attr("class", "sd-leak-gap");
    enter.append("rect").attr("class", "sd-bar-sub");
    enter.append("rect").attr("class", "sd-bar-surplus");
    enter.append("line").attr("class", "sd-bar-topcap").attr("stroke-width", 2.4);
    enter.append("line").attr("class", "sd-ci-halo").attr("stroke-width", 4).attr("stroke-linecap", "round");
    enter.append("line").attr("class", "sd-ci-stem").attr("stroke-width", 1.7);
    enter.append("line").attr("class", "sd-ci-lo").attr("stroke-width", 1.7);
    enter.append("line").attr("class", "sd-ci-hi").attr("stroke-width", 1.7);
    enter.append("text").attr("class", "sd-stave-val").attr("text-anchor", "middle");
    enter.append("text").attr("class", "sd-stave-name").attr("text-anchor", "middle");
    enter.append("text").attr("class", "sd-stave-subname").attr("text-anchor", "middle");
    enter.append("rect").attr("class", "sd-lev-bg").attr("rx", 8.5);
    enter.append("text").attr("class", "sd-lev-txt").attr("text-anchor", "middle");
    enter.append("rect").attr("class", "sd-hit").attr("fill", "transparent");

    const merged = enter.merge(staveGroups);

    merged
      .attr("aria-label", (d) => `${d.fullName}: ${d.score.toFixed(1)}/100`)
      .on("mouseenter", function (ev: MouseEvent, d) {
        if (window.matchMedia("(hover: none)").matches) return;
        select(this).select(".sd-bar-sub").attr("opacity", 1);
        showStaveTooltip(d, state, th, ev.clientX, ev.clientY, false);
      })
      .on("mousemove", (ev: MouseEvent) => {
        if (window.matchMedia("(hover: none)").matches) return;
        positionTooltip(tooltip, root.querySelector(".sd-barrel-host") ?? container, ev.clientX, ev.clientY);
      })
      .on("mouseleave", function () {
        if (window.matchMedia("(hover: none)").matches) return;
        select(this).select(".sd-bar-sub").attr("opacity", 0.9);
        tooltip.hidden = true;
      })
      .on("focus", function (_ev, d) {
        const box = (this as SVGGElement).getBoundingClientRect();
        showStaveTooltip(d, state, th, box.left + box.width / 2, box.top + 30, false);
      })
      .on("blur", () => {
        tooltip.hidden = true;
      })
      .on("keydown", (ev: KeyboardEvent, d) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          tooltip.hidden = true;
          if (onSelectKey) onSelectKey(d.key, mode);
        }
      })
      .on("click", function (ev: MouseEvent, d) {
        ev.stopPropagation();
        const isTouchOnly = window.matchMedia("(hover: none)").matches;
        if (isTouchOnly && activeTouchKey !== d.key) {
          activeTouchKey = d.key;
          showStaveTooltip(d, state, th, ev.clientX, ev.clientY, true);
          return;
        }
        activeTouchKey = null;
        tooltip.hidden = true;
        if (onSelectKey) onSelectKey(d.key, mode);
      });

    tr(merged).attr("transform", (d: BarrelDatum) => `translate(${x(d.key) ?? 0}, 0)`);

    tr(merged.select(".sd-leak-gap"))
      .attr("x", 1)
      .attr("width", Math.max(4, bw - 2))
      .attr("y", (d: BarrelDatum) => (d.score < state.sGlobal ? wlY : y(d.score)))
      .attr("height", (d: BarrelDatum) => (d.score < state.sGlobal ? Math.max(0, y(d.score) - wlY) : 0))
      .attr("fill", th.warn)
      .attr("fill-opacity", th.isDark ? 0.18 : 0.14)
      .attr("stroke", th.warn)
      .attr("stroke-opacity", 0.72)
      .attr("stroke-dasharray", "3 3")
      .attr("stroke-width", 1.25);

    tr(merged.select(".sd-bar-sub"))
      .attr("x", 0)
      .attr("width", bw)
      .attr("y", (d: BarrelDatum) => y(Math.min(d.score, state.sGlobal)))
      .attr("height", (d: BarrelDatum) => Math.max(0, innerH - y(Math.min(d.score, state.sGlobal))))
      .attr("fill", (d: BarrelDatum) => (d.track === "cog" ? th.cog : th.phys))
      .attr("opacity", 0.9);

    tr(merged.select(".sd-bar-surplus"))
      .attr("x", 0)
      .attr("width", bw)
      .attr("y", (d: BarrelDatum) => (d.score > state.sGlobal ? y(d.score) : wlY))
      .attr("height", (d: BarrelDatum) => (d.score > state.sGlobal ? Math.max(0, wlY - y(d.score)) : 0))
      .attr("fill", (d: BarrelDatum) => (d.track === "cog" ? th.cog : th.phys))
      .attr("opacity", th.isDark ? 0.34 : 0.32);

    tr(merged.select(".sd-bar-topcap"))
      .attr("x1", 0)
      .attr("x2", bw)
      .attr("y1", (d: BarrelDatum) => y(d.score))
      .attr("y2", (d: BarrelDatum) => y(d.score))
      .attr("stroke", (d: BarrelDatum) => (d.track === "cog" ? th.cog : th.phys));

    const cx = bw / 2;
    const capW = Math.min(7, bw * 0.22);
    const whiskerColor = th.isDark ? "#f2ece4" : "#3a3133";

    tr(merged.select(".sd-ci-halo"))
      .attr("x1", cx)
      .attr("x2", cx)
      .attr("y1", (d: BarrelDatum) => y(d.high))
      .attr("y2", (d: BarrelDatum) => y(d.low))
      .attr("stroke", th.cardBg)
      .attr("stroke-opacity", 0.55);

    tr(merged.select(".sd-ci-stem"))
      .attr("x1", cx)
      .attr("x2", cx)
      .attr("y1", (d: BarrelDatum) => y(d.high))
      .attr("y2", (d: BarrelDatum) => y(d.low))
      .attr("stroke", whiskerColor)
      .attr("stroke-opacity", 0.82);

    tr(merged.select(".sd-ci-lo"))
      .attr("x1", cx - capW)
      .attr("x2", cx + capW)
      .attr("y1", (d: BarrelDatum) => y(d.low))
      .attr("y2", (d: BarrelDatum) => y(d.low))
      .attr("stroke", whiskerColor)
      .attr("stroke-opacity", 0.82);

    tr(merged.select(".sd-ci-hi"))
      .attr("x1", cx - capW)
      .attr("x2", cx + capW)
      .attr("y1", (d: BarrelDatum) => y(d.high))
      .attr("y2", (d: BarrelDatum) => y(d.high))
      .attr("stroke", whiskerColor)
      .attr("stroke-opacity", 0.82);

    merged
      .select(".sd-stave-val")
      .attr("x", cx)
      .attr("y", -12)
      .attr("fill", (d) => (d.score < state.sGlobal ? th.warn : th.text))
      .attr("font-size", mode === "pillars" ? "12.5px" : "11px")
      .attr("font-weight", 800)
      .attr("font-family", "var(--vp-font-family-mono)")
      .each(function (d) {
        const el = select(this);
        el.text(null);
        el.append("tspan").text(d.score.toFixed(1));
        if (d.rightCensored) {
          el.append("tspan").attr("fill", th.warn).text("↑");
        }
      });

    // Primary X-axis label (Pillar shortName or Indicator code)
    merged
      .select(".sd-stave-name")
      .attr("x", cx)
      .attr("y", mode === "pillars" ? innerH + 19 : innerH + 15)
      .attr("fill", mode === "pillars" ? th.text : th.muted)
      .attr("font-size", mode === "pillars" ? "12px" : "9.8px")
      .attr("font-weight", mode === "pillars" ? 600 : 700)
      .attr("font-family", mode === "pillars" ? null : "var(--vp-font-family-mono)")
      .text((d) => d.label);

    // Secondary X-axis readable short name in 12-indicator mode
    merged
      .select(".sd-stave-subname")
      .attr("x", cx)
      .attr("y", innerH + 28.5)
      .attr("fill", th.text)
      .attr("font-size", locale === "zh" ? "10px" : "9.2px")
      .attr("font-weight", 600)
      .attr("opacity", mode === "indicators" ? 0.92 : 0)
      .text((d) => d.subLabel);

    const pillW = Math.min(48, bw + 6);
    const pillTop = mode === "pillars" ? innerH + 28 : innerH + 36;
    merged
      .select(".sd-lev-bg")
      .attr("x", cx - pillW / 2)
      .attr("y", pillTop)
      .attr("width", pillW)
      .attr("height", 18)
      .attr("fill", (d) => (d.score < state.sGlobal ? th.warn : th.grid))
      .attr("fill-opacity", (d) => (d.score < state.sGlobal ? (th.isDark ? 0.22 : 0.16) : 0.85));

    merged
      .select(".sd-lev-txt")
      .attr("x", cx)
      .attr("y", pillTop + 12.5)
      .attr("fill", (d) => (d.score < state.sGlobal ? th.warn : th.text))
      .attr("opacity", (d) => (d.score < state.sGlobal ? 1 : 0.72))
      .attr("font-size", "10px")
      .attr("font-weight", 700)
      .attr("font-family", "var(--vp-font-family-mono)")
      .text((d) => `${d.leverage.toFixed(0)}%`);

    merged
      .select(".sd-hit")
      .attr("x", -4)
      .attr("y", -24)
      .attr("width", bw + 8)
      .attr("height", innerH + 84);

    const m1LabelY = Math.abs(m1Y - wlY) < 22 ? (m1Y <= wlY ? wlY - 22 : wlY + 22) : m1Y;

    tr(m1Line)
      .attr("y1", m1Y)
      .attr("y2", m1Y)
      .attr("stroke", th.muted)
      .attr("stroke-opacity", 0.75);

    tr(m1Tag)
      .attr("y", m1LabelY)
      .attr("fill", th.muted)
      .attr("font-size", "10.5px")
      .attr("font-weight", 600)
      .attr("font-family", "var(--vp-font-family-mono)")
      .text(`M₁(12) ${state.sGlobalM1.toFixed(1)}`);

    tr(cesLine)
      .attr("y1", wlY)
      .attr("y2", wlY)
      .attr("stroke", th.accent);

    tr(cesBadge).attr("transform", `translate(0, ${wlY})`);
    cesBadge.select("rect").attr("fill", th.accent);
    cesBadgeText
      .attr("fill", "#fff")
      .attr("font-size", "11px")
      .attr("font-weight", 800)
      .attr("font-family", "var(--vp-font-family-mono)")
      .text(`CES ${state.sGlobal.toFixed(1)}`);

    gXAxis.selectAll("*").remove();
    gXAxis
      .append("text")
      .attr("x", innerW / 2)
      .attr("y", mode === "pillars" ? 68 : 76)
      .attr("text-anchor", "middle")
      .attr("fill", th.muted)
      .attr("font-size", "10.6px")
      .text(
        locale === "zh"
          ? "底部胶囊为归一化边际杠杆份额（(∂S/∂xᵢ) / Σ(∂S/∂xⱼ)）；暖色高亮项即为低于当前水位的短板"
          : "Bottom pills show normalized marginal leverage ((∂S/∂xᵢ) / Σ(∂S/∂xⱼ)); highlighted pills sit below the waterline",
      );
  }

  return {
    update,
    refreshTheme() {
      if (lastArgs) {
        update(
          lastArgs.state,
          lastArgs.qmc,
          lastArgs.raw,
          lastArgs.elast,
          lastArgs.mode,
          lastArgs.sort,
          false,
        );
      }
    },
  };
}

// ============================================================================
// 2. D3.js 2D Phase-Space Trajectory (S_cog × S_phys) with Live QMC Ellipse
// ============================================================================
export function createPhaseSpaceChart(
  root: HTMLElement,
  container: HTMLElement,
  tooltip: HTMLElement,
  locale: Locale,
) {
  const W = 320;
  const H = 268;
  const m = { top: 16, right: 18, bottom: 36, left: 38 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;

  container.innerHTML = "";
  const svg = select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${W} ${H}`)
    .attr("class", "sd-d3-svg sd-phase-svg")
    .attr("role", "img")
    .attr("aria-label", locale === "zh" ? "认知与物理二维相空间轨迹图" : "Cognitive vs Physical 2D Phase Space");

  const g = svg.append("g").attr("transform", `translate(${m.left},${m.top})`);
  const x = scaleLinear().domain([0, 100]).range([0, iw]);
  const y = scaleLinear().domain([0, 100]).range([ih, 0]);

  const gZones = g.append("g");
  const gAxes = g.append("g");
  const gTrail = g.append("g");
  const gLive = g.append("g");

  const simVector = gLive.append("line").attr("stroke-dasharray", "3 3").attr("stroke-width", 1.5);
  const qmcEllipse = gLive.append("ellipse").attr("stroke-width", 1.2);
  const liveDot = gLive
    .append("circle")
    .attr("r", 5.5)
    .attr("stroke-width", 2)
    .attr("tabindex", "0")
    .style("outline", "none");

  let lastArgs: {
    history: HistoryPoint[];
    state: EvaluatedState;
    qmc: QmcSummary;
    regime: RegimeClassification;
    isModified: boolean;
  } | null = null;

  function update(
    history: HistoryPoint[],
    state: EvaluatedState,
    qmc: QmcSummary,
    regime: RegimeClassification,
    isModified: boolean,
    animate = true,
  ) {
    lastArgs = { history, state, qmc, regime, isModified };
    gLive.selectAll("*").interrupt();
    const th = readThemeColors(root);
    const sharedT = makeSharedTransition(animate, 240);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tr = (sel: any) => (sharedT ? sel.transition(sharedT) : sel);

    gZones.selectAll("*").remove();

    const inScoreBox = state.sCog >= 75 && state.sPhys >= 82;
    const isFullSingularity = regime.cog === "C3" && regime.phys === "P3";

    // Target C3×P3 score projection zone (S_cog ≥ 75, S_phys ≥ 82)
    gZones
      .append("rect")
      .attr("x", x(75))
      .attr("y", y(100))
      .attr("width", x(100) - x(75))
      .attr("height", y(82) - y(100))
      .attr("fill", th.ok)
      .attr("fill-opacity", isFullSingularity ? (th.isDark ? 0.24 : 0.18) : th.isDark ? 0.12 : 0.08)
      .attr("stroke", th.ok)
      .attr("stroke-opacity", isFullSingularity ? 0.7 : 0.4)
      .attr("stroke-dasharray", isFullSingularity ? null : "3 2")
      .attr("stroke-width", 1.1)
      .attr("rx", 3);
    gZones
      .append("text")
      .attr("x", x(87.5))
      .attr("y", y(91) + 3)
      .attr("text-anchor", "middle")
      .attr("fill", th.ok)
      .attr("font-size", "8.6px")
      .attr("font-family", "var(--vp-font-family-mono)")
      .attr("font-weight", 700)
      .text(inScoreBox && !isFullSingularity ? "C3·P3*" : "C3·P3");

    [42, 75].forEach((cx) => {
      gZones
        .append("line")
        .attr("x1", x(cx))
        .attr("x2", x(cx))
        .attr("y1", 0)
        .attr("y2", ih)
        .attr("stroke", th.grid)
        .attr("stroke-dasharray", "2 3");
    });
    [35, 62, 82].forEach((py) => {
      gZones
        .append("line")
        .attr("x1", 0)
        .attr("x2", iw)
        .attr("y1", y(py))
        .attr("y2", y(py))
        .attr("stroke", th.grid)
        .attr("stroke-dasharray", "2 3");
    });

    gZones
      .append("line")
      .attr("x1", x(0))
      .attr("y1", y(0))
      .attr("x2", x(100))
      .attr("y2", y(100))
      .attr("stroke", th.grid)
      .attr("stroke-width", 1.1);

    gAxes.selectAll("*").remove();
    gAxes
      .append("g")
      .attr("transform", `translate(0,${ih})`)
      .call(axisBottom(x).tickValues([25, 50, 75, 100]).tickSize(3))
      .call((s) => s.select(".domain").attr("stroke", th.grid))
      .call((s) => s.selectAll("line").attr("stroke", th.grid))
      .selectAll("text")
      .attr("fill", th.muted)
      .attr("font-size", "9.5px")
      .attr("font-family", "var(--vp-font-family-mono)");

    gAxes
      .append("g")
      .call(axisLeft(y).tickValues([0, 25, 50, 75, 100]).tickSize(3))
      .call((s) => s.select(".domain").attr("stroke", th.grid))
      .call((s) => s.selectAll("line").attr("stroke", th.grid))
      .selectAll("text")
      .attr("fill", th.muted)
      .attr("font-size", "9.5px")
      .attr("font-family", "var(--vp-font-family-mono)");

    const xLabel = gAxes
      .append("text")
      .attr("x", iw / 2)
      .attr("y", ih + 28)
      .attr("text-anchor", "middle")
      .attr("fill", th.cog)
      .attr("font-size", "9.8px")
      .attr("font-weight", 700);
    xLabel.append("tspan").text(locale === "zh" ? "认知与研发 S" : "Cognitive S");
    xLabel.append("tspan").attr("dy", "2.5").attr("font-size", "7.5px").text("cog");
    xLabel.append("tspan").attr("dy", "-2.5").text(" →");

    const yLabel = gAxes
      .append("text")
      .attr("transform", "rotate(-90)")
      .attr("x", -ih / 2)
      .attr("y", -27)
      .attr("text-anchor", "middle")
      .attr("fill", th.phys)
      .attr("font-size", "9.8px")
      .attr("font-weight", 700);
    yLabel.append("tspan").text(locale === "zh" ? "物理与经济 S" : "Physical S");
    yLabel.append("tspan").attr("dy", "2.5").attr("font-size", "7.5px").text("phys");
    yLabel.append("tspan").attr("dy", "-2.5").text(" →");

    gTrail.selectAll("*").remove();
    const trailGen = line<HistoryPoint>()
      .x((d) => x(d.chainCog))
      .y((d) => y(d.chainPhys))
      .curve(curveMonotoneX);

    gTrail
      .append("path")
      .datum(history)
      .attr("d", trailGen)
      .attr("fill", "none")
      .attr("stroke", th.muted)
      .attr("stroke-opacity", 0.55)
      .attr("stroke-width", 1.7);

    history.forEach((pt, idx) => {
      const isLast = idx === history.length - 1;
      gTrail
        .append("circle")
        .attr("cx", x(pt.chainCog))
        .attr("cy", y(pt.chainPhys))
        .attr("r", isLast ? 3.5 : 2.5)
        .attr("fill", isLast ? th.text : th.muted)
        .attr("opacity", isLast ? 0.85 : 0.65);

      if (idx === 0) {
        gTrail
          .append("text")
          .attr("x", x(pt.chainCog) + 12)
          .attr("y", y(pt.chainPhys) - 2)
          .attr("fill", th.muted)
          .attr("font-size", "8.5px")
          .attr("font-family", "var(--vp-font-family-mono)")
          .text("'20");
      } else if (pt.period.startsWith("2024")) {
        gTrail
          .append("text")
          .attr("x", x(pt.chainCog) + 6)
          .attr("y", y(pt.chainPhys) + 2)
          .attr("fill", th.muted)
          .attr("font-size", "8.5px")
          .attr("font-family", "var(--vp-font-family-mono)")
          .text("'24");
      } else if (isLast) {
        gTrail
          .append("text")
          .attr("x", x(pt.chainCog) + 8)
          .attr("y", y(pt.chainPhys) + 12)
          .attr("fill", th.text)
          .attr("font-size", "8.5px")
          .attr("font-weight", 700)
          .attr("font-family", "var(--vp-font-family-mono)")
          .text("'26");
      }
    });

    const basePt = history[history.length - 1];
    const rx = Math.max(4, Math.abs(x(qmc.sCog.p95) - x(qmc.sCog.p05)) / 2);
    const ry = Math.max(4, Math.abs(y(qmc.sPhys.p05) - y(qmc.sPhys.p95)) / 2);

    tr(simVector)
      .attr("x1", x(basePt.chainCog))
      .attr("y1", y(basePt.chainPhys))
      .attr("x2", x(state.sCog))
      .attr("y2", y(state.sPhys))
      .attr("stroke", th.accent)
      .attr("opacity", isModified ? 0.78 : 0);

    tr(qmcEllipse)
      .attr("cx", x(state.sCog))
      .attr("cy", y(state.sPhys))
      .attr("rx", rx)
      .attr("ry", ry)
      .attr("fill", th.accent)
      .attr("fill-opacity", 0.16)
      .attr("stroke", th.accent)
      .attr("stroke-opacity", 0.55);

    tr(liveDot)
      .attr("cx", x(state.sCog))
      .attr("cy", y(state.sPhys))
      .attr("fill", th.accent)
      .attr("stroke", th.isDark ? "#ffffff" : th.bg);

    const showTip = (clientX: number, clientY: number) => {
      const boxNote =
        inScoreBox && !isFullSingularity
          ? `<div class="sd-tt-foot">${
              locale === "zh"
                ? "* 已进入 C3·P3 分数投影区，但部分底层流量/子门控尚未达标"
                : "* Inside C3·P3 score projection box; some sub-gates remain unmet"
            }</div>`
          : "";
      tooltip.innerHTML = `
        <div class="sd-tt-head"><strong>${regime.code}</strong></div>
        <div class="sd-tt-grid">
          <span>S<sub>cog</sub></span><strong class="sd-num">${state.sCog.toFixed(1)} [${qmc.sCog.p05.toFixed(1)}, ${qmc.sCog.p95.toFixed(1)}]</strong>
          <span>S<sub>phys</sub></span><strong class="sd-num">${state.sPhys.toFixed(1)} [${qmc.sPhys.p05.toFixed(1)}, ${qmc.sPhys.p95.toFixed(1)}]</strong>
        </div>
        ${boxNote}`;
      tooltip.hidden = false;
      positionTooltip(tooltip, root.querySelector(".sd-phase-host") ?? container, clientX, clientY);
    };

    liveDot
      .style("cursor", "pointer")
      .on("mouseenter", (ev: MouseEvent) => showTip(ev.clientX, ev.clientY))
      .on("click", (ev: MouseEvent) => {
        ev.stopPropagation();
        showTip(ev.clientX, ev.clientY);
      })
      .on("focus", function () {
        const box = (this as SVGCircleElement).getBoundingClientRect();
        showTip(box.left + box.width / 2, box.top);
      })
      .on("mouseleave", () => {
        tooltip.hidden = true;
      })
      .on("blur", () => {
        tooltip.hidden = true;
      });
  }

  return {
    update,
    refreshTheme() {
      if (lastArgs) {
        update(lastArgs.history, lastArgs.state, lastArgs.qmc, lastArgs.regime, lastArgs.isModified, false);
      }
    },
  };
}

// ============================================================================
// 3. D3.js Interactive Dual-Curve Historical Evolution Chart (2020-12 – 2026-12)
// ============================================================================
export interface HistoryVisibility {
  chain: boolean;
  backbone: boolean;
  cog: boolean;
  phys: boolean;
}

export function createHistoryChart(
  root: HTMLElement,
  container: HTMLElement,
  tooltip: HTMLElement,
  locale: Locale,
) {
  const W = 980;
  const H = 320;
  const m = { top: 24, right: 64, bottom: 50, left: 44 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;

  container.innerHTML = "";
  const svg = select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${W} ${H}`)
    .attr("class", "sd-d3-svg sd-history-d3")
    .attr("role", "img")
    .attr("aria-label", locale === "zh" ? "2020至2026历史演化曲线" : "2020 to 2026 Historical Trajectory");

  const g = svg.append("g").attr("transform", `translate(${m.left},${m.top})`);
  const gGrid = g.append("g");
  const gBand = g.append("g");
  const gLines = g.append("g");
  const gPoints = g.append("g");
  const gCross = g.append("g").style("display", "none");
  const overlay = g
    .append("rect")
    .attr("width", iw)
    .attr("height", ih)
    .attr("fill", "transparent")
    .style("cursor", "crosshair");

  const y = scaleLinear().domain([0, 100]).range([ih, 0]);

  const crossLine = gCross
    .append("line")
    .attr("y1", 0)
    .attr("y2", ih)
    .attr("stroke-dasharray", "3 3")
    .attr("stroke-width", 1.3);
  const crossDotChain = gCross.append("circle").attr("r", 5.5).attr("stroke-width", 2);
  const crossDotBb = gCross.append("circle").attr("r", 4.5).attr("stroke-width", 1.8);

  let lastArgs: { history: HistoryPoint[]; vis: HistoryVisibility } | null = null;

  function update(history: HistoryPoint[], vis: HistoryVisibility) {
    lastArgs = { history, vis };
    const th = readThemeColors(root);
    const minYr = history[0].yearNum;
    const maxYr = history[history.length - 1].yearNum;
    const x = scaleLinear().domain([minYr - 0.12, maxYr + 0.05]).range([0, iw]);
    const xStart = x(minYr);
    const xEnd = x(maxYr);
    const fullAnchor = history.find((h) => h.telemetryPhase === "full") ?? history[history.length - 2];
    const xFull = x(fullAnchor.yearNum);

    gGrid.selectAll("*").remove();

    // Neutral backdrop for the 12/12 full-telemetry period (2025-12 -> 2026-12)
    gGrid
      .append("rect")
      .attr("x", xFull)
      .attr("y", 0)
      .attr("width", Math.max(0, xEnd - xFull))
      .attr("height", ih)
      .attr("fill", th.text)
      .attr("fill-opacity", th.isDark ? 0.05 : 0.038);

    [0, 20, 40, 60, 80, 100].forEach((tk) => {
      gGrid
        .append("line")
        .attr("x1", 0)
        .attr("x2", xEnd)
        .attr("y1", y(tk))
        .attr("y2", y(tk))
        .attr("stroke", th.grid);
      gGrid
        .append("text")
        .attr("x", -10)
        .attr("y", y(tk) + 4)
        .attr("text-anchor", "end")
        .attr("fill", th.muted)
        .attr("font-size", "11px")
        .attr("font-family", "var(--vp-font-family-mono)")
        .text(tk);
    });

    gGrid
      .append("line")
      .attr("x1", xFull)
      .attr("x2", xFull)
      .attr("y1", 0)
      .attr("y2", ih)
      .attr("stroke", th.accent)
      .attr("stroke-opacity", 0.45)
      .attr("stroke-dasharray", "4 4");

    gGrid
      .append("text")
      .attr("x", (xFull + xEnd) / 2)
      .attr("y", y(91))
      .attr("text-anchor", "middle")
      .attr("fill", th.accent)
      .attr("font-size", "10.2px")
      .attr("font-weight", 700)
      .text(locale === "zh" ? "12/12 全量实测区" : "12/12 Full Telemetry");

    // Friction shaded area strictly between Backbone and Chain-Linked Full curve
    gBand.selectAll("*").remove();
    if (vis.chain && vis.backbone) {
      const bandGen = area<HistoryPoint>()
        .x((d) => x(d.yearNum))
        .y0((d) => y(d.chainGlobal))
        .y1((d) => y(d.state.backboneGlobal))
        .curve(curveMonotoneX);
      gBand
        .append("path")
        .datum(history)
        .attr("d", bandGen)
        .attr("fill", th.warn)
        .attr("fill-opacity", th.isDark ? 0.16 : 0.12);

      const last = history[history.length - 1];
      const gapVal = last.state.backboneGlobal - last.chainGlobal;
      if (Math.abs(gapVal) >= 1.5) {
        const midY = (y(last.state.backboneGlobal) + y(last.chainGlobal)) / 2;
        gBand
          .append("text")
          .attr("x", xEnd - 10)
          .attr("y", midY + 4)
          .attr("text-anchor", "end")
          .attr("fill", th.warn)
          .attr("font-size", "10.5px")
          .attr("font-weight", 700)
          .attr("font-family", "var(--vp-font-family-mono)")
          .text(`${gapVal > 0 ? "−" : "+"}${Math.abs(gapVal).toFixed(1)}`);
      }
    }

    gLines.selectAll("*").remove();
    const mkLine = (acc: (d: HistoryPoint) => number) =>
      line<HistoryPoint>()
        .x((d) => x(d.yearNum))
        .y((d) => y(acc(d)))
        .curve(curveMonotoneX);

    if (vis.cog) {
      gLines
        .append("path")
        .datum(history)
        .attr("d", mkLine((d) => d.chainCog))
        .attr("fill", "none")
        .attr("stroke", th.cog)
        .attr("stroke-width", 1.7)
        .attr("stroke-opacity", 0.82);
    }
    if (vis.phys) {
      gLines
        .append("path")
        .datum(history)
        .attr("d", mkLine((d) => d.chainPhys))
        .attr("fill", "none")
        .attr("stroke", th.phys)
        .attr("stroke-width", 1.7)
        .attr("stroke-opacity", 0.82);
    }
    if (vis.backbone) {
      gLines
        .append("path")
        .datum(history)
        .attr("d", mkLine((d) => d.state.backboneGlobal))
        .attr("fill", "none")
        .attr("stroke", th.text)
        .attr("stroke-opacity", 0.58)
        .attr("stroke-width", 2)
        .attr("stroke-dasharray", "5 4");
    }
    if (vis.chain) {
      const fullIdx = Math.max(1, history.findIndex((h) => h.telemetryPhase === "full"));
      const backcast = history.slice(0, fullIdx + 1);
      const full = history.slice(fullIdx);
      gLines
        .append("path")
        .datum(backcast)
        .attr("d", mkLine((d) => d.chainGlobal))
        .attr("fill", "none")
        .attr("stroke", th.accent)
        .attr("stroke-width", 2.4)
        .attr("stroke-dasharray", "6 4");
      gLines
        .append("path")
        .datum(full)
        .attr("d", mkLine((d) => d.chainGlobal))
        .attr("fill", "none")
        .attr("stroke", th.accent)
        .attr("stroke-width", 3.2);
    }

    gPoints.selectAll("*").remove();
    history.forEach((pt, idx) => {
      const cx = Math.max(xStart, x(pt.yearNum));
      const isLast = idx === history.length - 1;

      if (vis.backbone) {
        gPoints
          .append("circle")
          .attr("cx", cx)
          .attr("cy", y(pt.state.backboneGlobal))
          .attr("r", isLast ? 4 : 3)
          .attr("fill", th.text)
          .attr("opacity", 0.72);
        if (isLast) {
          gPoints
            .append("text")
            .attr("x", cx + 10)
            .attr("y", y(pt.state.backboneGlobal) + 4)
            .attr("fill", th.text)
            .attr("font-size", "11.5px")
            .attr("font-weight", 700)
            .attr("font-family", "var(--vp-font-family-mono)")
            .text(pt.state.backboneGlobal.toFixed(1));
        }
      }

      if (vis.chain) {
        gPoints
          .append("circle")
          .attr("cx", cx)
          .attr("cy", y(pt.chainGlobal))
          .attr("r", isLast ? 5.2 : 3.8)
          .attr("fill", th.accent)
          .attr("stroke", th.bg)
          .attr("stroke-width", 1.8);
        if (isLast) {
          const bbY = y(pt.state.backboneGlobal);
          const chY = y(pt.chainGlobal);
          const labelY = vis.backbone && Math.abs(chY - bbY) < 14 ? chY + 13 : chY + 4;
          gPoints
            .append("text")
            .attr("x", cx + 10)
            .attr("y", labelY)
            .attr("fill", th.accent)
            .attr("font-size", "12px")
            .attr("font-weight", 800)
            .attr("font-family", "var(--vp-font-family-mono)")
            .text(pt.chainGlobal.toFixed(1));
        }
      }

      gPoints
        .append("text")
        .attr("x", cx)
        .attr("y", ih + 19)
        .attr("text-anchor", "middle")
        .attr("fill", th.text)
        .attr("opacity", 0.85)
        .attr("font-size", "10.8px")
        .attr("font-family", "var(--vp-font-family-mono)")
        .text(pt.period);

      gPoints
        .append("text")
        .attr("x", cx)
        .attr("y", ih + 34)
        .attr("text-anchor", "middle")
        .attr("fill", th.muted)
        .attr("font-size", "9.6px")
        .attr("font-family", "var(--vp-font-family-mono)")
        .text(`${pt.state.coverageCount}/12 · ${pt.regime.code}`);
    });

    const bisect = bisector<HistoryPoint, number>((d) => d.yearNum).center;
    crossLine.attr("stroke", th.muted);
    crossDotChain.attr("fill", th.accent).attr("stroke", th.bg);
    crossDotBb.attr("fill", th.text).attr("stroke", th.bg);

    const inspectAt = (ev: MouseEvent) => {
      const [mx] = pointer(ev, overlay.node());
      const yr = x.invert(mx);
      const idx = bisect(history, yr);
      const pt = history[Math.max(0, Math.min(history.length - 1, idx))];
      const cx = x(pt.yearNum);

      gCross.style("display", null);
      crossLine.attr("x1", cx).attr("x2", cx);
      crossDotChain.attr("cx", cx).attr("cy", y(pt.chainGlobal)).attr("opacity", vis.chain ? 1 : 0);
      crossDotBb
        .attr("cx", cx)
        .attr("cy", y(pt.state.backboneGlobal))
        .attr("opacity", vis.backbone ? 1 : 0);

      tooltip.innerHTML = `
        <div class="sd-tt-head">
          <strong>${pt.period}</strong>
          <span class="sd-tt-badge">${pt.regime.code}</span>
        </div>
        ${pt.milestone ? `<div class="sd-tt-mile">${pt.milestone[locale]}</div>` : ""}
        <div class="sd-tt-grid">
          <span>${locale === "zh" ? "12 指标链式水位" : "12-Ind. Waterline"}</span>
          <strong class="sd-num" style="color:${th.accent}">${pt.chainGlobal.toFixed(1)}</strong>
          <span>${locale === "zh" ? "6 指标缩放骨干" : "6-Ind. Backbone"}</span>
          <strong class="sd-num">${pt.state.backboneGlobal.toFixed(1)}</strong>
          <span>S<sub>cog</sub> / S<sub>phys</sub></span>
          <strong class="sd-num">${pt.chainCog.toFixed(1)} / ${pt.chainPhys.toFixed(1)}</strong>
          <span>M<sub>R&amp;D</sub> · ${locale === "zh" ? "覆盖率" : "Coverage"}</span>
          <strong class="sd-num">${pt.dynamics.mRd.toFixed(2)}× · ${pt.state.coverageCount}/12</strong>
        </div>
      `;
      tooltip.hidden = false;
      positionTooltip(tooltip, container.parentElement ?? container, ev.clientX, ev.clientY);
    };

    overlay
      .on("mouseenter", () => {
        gCross.style("display", null);
        tooltip.hidden = false;
      })
      .on("mouseleave", () => {
        gCross.style("display", "none");
        tooltip.hidden = true;
      })
      .on("mousemove", (ev: MouseEvent) => inspectAt(ev))
      .on("click", (ev: MouseEvent) => inspectAt(ev));
  }

  return {
    update,
    refreshTheme() {
      if (lastArgs) update(lastArgs.history, lastArgs.vis);
    },
  };
}

export function createScoreLogChart(
  root: HTMLElement,
  container: HTMLElement,
  tooltip: HTMLElement,
  locale: Locale,
) {
  let lastLog: readonly ScoreLogEntry[] | null = null;
  const svg = select(container).append("svg").attr("class", "sd-svg").attr("role", "img");
  const g = svg.append("g");
  const gGrid = g.append("g");
  const gArea = g.append("g");
  const gLines = g.append("g");
  const gPoints = g.append("g");
  const gCross = g.append("g").style("display", "none");
  const crossLine = gCross.append("line").attr("stroke-width", 1).attr("stroke-dasharray", "3 3");
  const crossDotG = gCross.append("circle").attr("r", 5.5).attr("stroke-width", 2);
  const crossDotC = gCross.append("circle").attr("r", 4).attr("stroke-width", 1.5);
  const crossDotP = gCross.append("circle").attr("r", 4).attr("stroke-width", 1.5);
  const overlay = g.append("rect").attr("fill", "transparent").style("cursor", "crosshair");

  const pad = { top: 24, right: 34, bottom: 42, left: 48 };
  const height = 248;

  function update(entries: readonly ScoreLogEntry[]) {
    lastLog = entries;
    if (entries.length === 0) return;

    const th = readThemeColors(root);
    const parentW = container.clientWidth || 720;
    const width = Math.max(parentW, Math.max(540, entries.length * 64 + pad.left + pad.right > 960 ? 960 : 540));
    const iw = width - pad.left - pad.right;
    const ih = height - pad.top - pad.bottom;

    svg
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", width)
      .attr("height", height)
      .style("width", `${width}px`)
      .style("height", `${height}px`)
      .attr(
        "aria-label",
        locale === "zh" ? "每日更新历史评分变化折线图" : "Daily telemetry score changelog chart",
      );
    g.attr("transform", `translate(${pad.left},${pad.top})`);
    overlay.attr("width", iw).attr("height", ih);

    // Build evenly spaced index scale so sparse initial updates look crisp & dense daily logs stay legible
    const n = entries.length;
    const x = scaleLinear()
      .domain(n === 1 ? [-0.5, 0.5] : [-0.2, n - 0.8])
      .range([0, iw]);

    const vals = entries.flatMap((d) => [d.sGlobal, d.sCog, d.sPhys]);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(6, maxV - minV);
    const yMin = Math.max(0, Math.floor((minV - span * 0.22) / 5) * 5);
    const yMax = Math.min(100, Math.ceil((maxV + span * 0.24) / 5) * 5);
    const y = scaleLinear().domain([yMin, Math.max(yMin + 10, yMax)]).range([ih, 0]);

    const tickCount = 4;
    const yTicks = y.ticks(tickCount);

    gGrid.selectAll("*").remove();
    yTicks.forEach((tk) => {
      gGrid
        .append("line")
        .attr("x1", 0)
        .attr("x2", iw)
        .attr("y1", y(tk))
        .attr("y2", y(tk))
        .attr("stroke", th.grid)
        .attr("stroke-width", 1);
      gGrid
        .append("text")
        .attr("x", -10)
        .attr("y", y(tk) + 4)
        .attr("text-anchor", "end")
        .attr("fill", th.muted)
        .attr("font-size", "10.8px")
        .attr("font-family", "var(--vp-font-family-mono)")
        .text(tk);
    });

    // Subtle baseline area under S_global
    gArea.selectAll("*").remove();
    const areaGen = area<ScoreLogEntry>()
      .x((_, i) => x(i))
      .y0(ih)
      .y1((d) => y(d.sGlobal))
      .curve(curveMonotoneX);
    gArea
      .append("path")
      .datum(entries as ScoreLogEntry[])
      .attr("d", areaGen)
      .attr("fill", th.accent)
      .attr("fill-opacity", th.isDark ? 0.14 : 0.08);

    gLines.selectAll("*").remove();
    const drawSeries = (
      getter: (d: ScoreLogEntry) => number,
      color: string,
      strokeWidth: number,
      dash: string | null,
    ) => {
      const l = line<ScoreLogEntry>()
        .x((_, i) => x(i))
        .y((d) => y(getter(d)))
        .curve(curveMonotoneX);
      const path = gLines
        .append("path")
        .datum(entries as ScoreLogEntry[])
        .attr("fill", "none")
        .attr("stroke", color)
        .attr("stroke-width", strokeWidth)
        .attr("stroke-linecap", "round")
        .attr("d", l);
      if (dash) path.attr("stroke-dasharray", dash);
    };

    drawSeries((d) => d.sCog, th.cog, 1.8, "4 3");
    drawSeries((d) => d.sPhys, th.phys, 1.8, "4 3");
    drawSeries((d) => d.sGlobal, th.accent, 2.7, null);

    gPoints.selectAll("*").remove();
    const labelStep = Math.max(1, Math.ceil(n / 8));

    entries.forEach((pt, i) => {
      const cx = x(i);
      const isLast = i === n - 1;
      const isChanged = pt.changed !== false;

      if (isChanged || isLast) {
        gPoints
          .append("circle")
          .attr("cx", cx)
          .attr("cy", y(pt.sGlobal))
          .attr("r", isLast ? 5.2 : 4.2)
          .attr("fill", isLast ? th.accent : th.cardBg)
          .attr("stroke", th.accent)
          .attr("stroke-width", 2.2);

        gPoints
          .append("circle")
          .attr("cx", cx)
          .attr("cy", y(pt.sCog))
          .attr("r", 3)
          .attr("fill", th.cog);

        gPoints
          .append("circle")
          .attr("cx", cx)
          .attr("cy", y(pt.sPhys))
          .attr("r", 3)
          .attr("fill", th.phys);
      }

      if (n <= 10 || i === 0 || isLast || i % labelStep === 0) {
        gPoints
          .append("text")
          .attr("x", cx)
          .attr("y", Math.max(11, y(pt.sGlobal) - 10))
          .attr("text-anchor", "middle")
          .attr("fill", th.accent)
          .attr("font-size", "11px")
          .attr("font-weight", 700)
          .attr("font-family", "var(--vp-font-family-mono)")
          .text(pt.sGlobal.toFixed(1));

        gPoints
          .append("text")
          .attr("x", cx)
          .attr("y", ih + 19)
          .attr("text-anchor", "middle")
          .attr("fill", th.text)
          .attr("opacity", 0.85)
          .attr("font-size", "10.4px")
          .attr("font-family", "var(--vp-font-family-mono)")
          .text(pt.date.slice(5)); // MM-DD
      }
      if (i === 0 || isLast) {
        gPoints
          .append("text")
          .attr("x", cx)
          .attr("y", ih + 33)
          .attr("text-anchor", "middle")
          .attr("fill", th.muted)
          .attr("font-size", "9.5px")
          .attr("font-family", "var(--vp-font-family-mono)")
          .text(pt.date.slice(0, 4));
      }
    });

    crossLine.attr("stroke", th.muted).attr("y1", 0).attr("y2", ih);
    crossDotG.attr("fill", th.accent).attr("stroke", th.bg);
    crossDotC.attr("fill", th.cog).attr("stroke", th.bg);
    crossDotP.attr("fill", th.phys).attr("stroke", th.bg);

    const inspectAt = (ev: MouseEvent) => {
      const [mx] = pointer(ev, overlay.node());
      const rawIdx = Math.round(x.invert(mx));
      const idx = Math.max(0, Math.min(n - 1, rawIdx));
      const pt = entries[idx];
      const prev = idx > 0 ? entries[idx - 1] : null;
      const cx = x(idx);
      const delta = prev ? pt.sGlobal - prev.sGlobal : 0;
      const deltaStr =
        prev === null
          ? locale === "zh"
            ? "基准"
            : "Baseline"
          : `${delta >= 0 ? "+" : ""}${delta.toFixed(2)}`;

      gCross.style("display", null);
      crossLine.attr("x1", cx).attr("x2", cx);
      crossDotG.attr("cx", cx).attr("cy", y(pt.sGlobal));
      crossDotC.attr("cx", cx).attr("cy", y(pt.sCog));
      crossDotP.attr("cx", cx).attr("cy", y(pt.sPhys));

      tooltip.innerHTML = `
        <div class="sd-tt-head">
          <strong>${pt.date}</strong>
          <span class="sd-tt-badge">${deltaStr}</span>
        </div>
        <div class="sd-tt-mile">${pt.note[locale]}</div>
        <div class="sd-tt-grid">
          <span>${locale === "zh" ? "综合水位" : "Global"}</span>
          <strong class="sd-num" style="color:${th.accent}">${pt.sGlobal.toFixed(2)}</strong>
          <span>S<sub>cog</sub> / S<sub>phys</sub></span>
          <strong class="sd-num">${pt.sCog.toFixed(2)} / ${pt.sPhys.toFixed(2)}</strong>
        </div>
      `;
      tooltip.hidden = false;
      positionTooltip(tooltip, container.parentElement ?? container, ev.clientX, ev.clientY);
    };

    overlay
      .on("mouseenter", () => {
        gCross.style("display", null);
        tooltip.hidden = false;
      })
      .on("mouseleave", () => {
        gCross.style("display", "none");
        tooltip.hidden = true;
      })
      .on("mousemove", (ev: MouseEvent) => inspectAt(ev))
      .on("click", (ev: MouseEvent) => inspectAt(ev));
  }

  return {
    update,
    refreshTheme() {
      if (lastLog) update(lastLog);
    },
  };
}
