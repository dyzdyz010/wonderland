import type {
  CognitiveRegime,
  ElasticityConfig,
  EvaluatedDynamics,
  EvaluatedState,
  HistoricalSnapshot,
  IndicatorId,
  IndicatorSpec,
  LocalizedText,
  MacroKnobs,
  PhysicalRegime,
  PillarId,
  PillarSpec,
  QmcInterval,
  QmcSummary,
  RegimeClassification,
  RegimeGateCheck,
  TelemetryFlow,
  TrackBottleneckSummary,
  TrackId,
} from "./types";

export const DEFAULT_ELASTICITY: Pick<ElasticityConfig, "pIntra" | "pTrack" | "pGlobal" | "eps"> = {
  pIntra: 0.0,
  pTrack: -0.4,
  pGlobal: -1.0,
  eps: 10.0,
};

export function clip(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

export function transformValue(val: number, mode: IndicatorSpec["transform"]): number {
  if (mode === "linear") return val;
  const safeVal = Math.max(val, 1e-12);
  if (mode === "log10") return Math.log10(safeVal);
  return -Math.log10(safeVal); // inv-log10
}

export function normalizeIndicator(
  val: number | null | undefined,
  spec: Pick<IndicatorSpec, "a0" | "a100" | "transform">,
): number | null {
  if (val === null || val === undefined || Number.isNaN(val)) return null;
  const tv = transformValue(val, spec.transform);
  const t0 = transformValue(spec.a0, spec.transform);
  const t100 = transformValue(spec.a100, spec.transform);
  if (Math.abs(t100 - t0) < 1e-12) return 0;
  return clip((100 * (tv - t0)) / (t100 - t0), 0, 100);
}

/**
 * Coverage-Adjusted Shifted CES Power Mean:
 * M_p^(eps)(y; w) = (sum_{active} w_tilde_j (y_j + eps)^p)^(1/p) - eps
 * Geometric limit at p = 0: exp(sum_{active} w_tilde_j ln(y_j + eps)) - eps
 */
export function shiftedCes(
  items: Array<{ value: number | null; weight: number }>,
  p: number,
  eps = 10.0,
): number | null {
  let wSum = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.value !== null && Number.isFinite(it.value) && it.weight > 0) {
      wSum += it.weight;
    }
  }
  if (wSum <= 0) return null;

  if (Math.abs(p) < 1e-8) {
    let acc = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.value !== null && Number.isFinite(it.value) && it.weight > 0) {
        acc += (it.weight / wSum) * Math.log(it.value + eps);
      }
    }
    return clip(Math.exp(acc) - eps, 0, 100);
  }

  let acc = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.value !== null && Number.isFinite(it.value) && it.weight > 0) {
      acc += (it.weight / wSum) * Math.pow(it.value + eps, p);
    }
  }
  return clip(Math.pow(acc, 1 / p) - eps, 0, 100);
}

interface HierarchyResult {
  pillars: Record<PillarId, number | null>;
  sCog: number;
  sPhys: number;
  sGlobal: number;
  activeTrackWeights: Record<PillarId, number>;
  activePillarWeights: Record<IndicatorId, number>;
  activeGlobalWeights: { cog: number; phys: number };
}

function aggregateFromScores(
  scores: Record<IndicatorId, number | null>,
  indicators: readonly IndicatorSpec[],
  pillarsSpec: readonly PillarSpec[],
  elast: Pick<ElasticityConfig, "pIntra" | "pTrack" | "pGlobal" | "eps">,
  backboneOnly = false,
): HierarchyResult {
  const pillars = {} as Record<PillarId, number | null>;
  const activePillarWeights = {} as Record<IndicatorId, number>;

  for (const pSpec of pillarsSpec) {
    const children = indicators.filter(
      (ind) => ind.pillar === pSpec.id && (!backboneOnly || ind.backbone),
    );
    let wSum = 0;
    const items = children.map((ind) => {
      const val = scores[ind.id];
      if (val !== null) wSum += ind.weightInPillar;
      return { id: ind.id, value: val, weight: ind.weightInPillar };
    });
    for (const it of items) {
      activePillarWeights[it.id] = it.value !== null && wSum > 0 ? it.weight / wSum : 0;
    }
    pillars[pSpec.id] = shiftedCes(items, elast.pIntra, elast.eps);
  }

  const activeTrackWeights = {} as Record<PillarId, number>;
  const computeTrack = (track: "cog" | "phys"): number | null => {
    const tPillars = pillarsSpec.filter((p) => p.track === track);
    let wSum = 0;
    const items = tPillars.map((p) => {
      const val = pillars[p.id];
      if (val !== null) wSum += p.weightInTrack;
      return { id: p.id, value: val, weight: p.weightInTrack };
    });
    for (const it of items) {
      activeTrackWeights[it.id] = it.value !== null && wSum > 0 ? it.weight / wSum : 0;
    }
    return shiftedCes(items, elast.pTrack, elast.eps);
  };

  const rawCog = computeTrack("cog");
  const rawPhys = computeTrack("phys");
  const wCog = rawCog !== null ? 0.5 : 0;
  const wPhys = rawPhys !== null ? 0.5 : 0;
  const wTot = wCog + wPhys;
  const activeGlobalWeights = {
    cog: wTot > 0 ? wCog / wTot : 0,
    phys: wTot > 0 ? wPhys / wTot : 0,
  };

  const sGlobal =
    shiftedCes(
      [
        { value: rawCog, weight: 0.5 },
        { value: rawPhys, weight: 0.5 },
      ],
      elast.pGlobal,
      elast.eps,
    ) ?? 0;

  return {
    pillars,
    sCog: rawCog ?? 0,
    sPhys: rawPhys ?? 0,
    sGlobal,
    activeTrackWeights,
    activePillarWeights,
    activeGlobalWeights,
  };
}

function pickTrackBottleneck(
  track: TrackId,
  indicators: readonly IndicatorSpec[],
  scores: Record<IndicatorId, number | null>,
  leverageShares: Record<IndicatorId, number>,
  sGlobal: number,
): TrackBottleneckSummary {
  const candidates = indicators
    .filter((ind) => ind.track === track && scores[ind.id] !== null)
    .map((ind) => ({
      id: ind.id,
      score: scores[ind.id] as number,
      leverage: leverageShares[ind.id] ?? 0,
      isBelowWaterline: (scores[ind.id] as number) < sGlobal - 0.05,
    }));

  if (candidates.length === 0) {
    const fallback = indicators.find((ind) => ind.track === track)!;
    return { id: fallback.id, score: 0, leverage: 0, isBelowWaterline: true };
  }

  const below = candidates.filter((c) => c.isBelowWaterline);
  const pool = below.length > 0 ? below : candidates;
  pool.sort((a, b) => {
    if (Math.abs(b.leverage - a.leverage) > 1e-6) return b.leverage - a.leverage;
    return a.score - b.score;
  });
  return pool[0];
}

export function evaluateSnapshot(
  rawValues: Record<IndicatorId, number | null>,
  indicators: readonly IndicatorSpec[],
  pillarsSpec: readonly PillarSpec[],
  elast: Pick<ElasticityConfig, "pIntra" | "pTrack" | "pGlobal" | "eps"> = DEFAULT_ELASTICITY,
): EvaluatedState {
  const scores = {} as Record<IndicatorId, number | null>;
  let coverageCount = 0;

  for (const ind of indicators) {
    const s = normalizeIndicator(rawValues[ind.id], ind);
    scores[ind.id] = s;
    if (s !== null) coverageCount++;
  }

  const cesRes = aggregateFromScores(scores, indicators, pillarsSpec, elast, false);
  const m1Res = aggregateFromScores(
    scores,
    indicators,
    pillarsSpec,
    { pIntra: 1.0, pTrack: 1.0, pGlobal: 1.0, eps: elast.eps },
    false,
  );
  const bbRes = aggregateFromScores(scores, indicators, pillarsSpec, elast, true);

  // Exact analytical marginal leverage: d(S_global)/d(x_i)
  const gradients = {} as Record<IndicatorId, number>;
  let gradSum = 0;
  const eps = elast.eps;

  for (const ind of indicators) {
    const xi = scores[ind.id];
    const pk = cesRes.pillars[ind.pillar];
    if (xi === null || pk === null) {
      gradients[ind.id] = 0;
      continue;
    }
    const wT = ind.track === "cog" ? cesRes.activeGlobalWeights.cog : cesRes.activeGlobalWeights.phys;
    const sT = ind.track === "cog" ? cesRes.sCog : cesRes.sPhys;
    const wK = cesRes.activeTrackWeights[ind.pillar] ?? 0;
    const wI = cesRes.activePillarWeights[ind.id] ?? 0;

    const g =
      wT *
      wK *
      wI *
      Math.pow((cesRes.sGlobal + eps) / (sT + eps), 1 - elast.pGlobal) *
      Math.pow((sT + eps) / (pk + eps), 1 - elast.pTrack) *
      Math.pow((pk + eps) / (xi + eps), 1 - elast.pIntra);
    gradients[ind.id] = g;
    gradSum += g;
  }

  const leverageShares = {} as Record<IndicatorId, number>;
  let minGrad = Infinity;
  let maxGrad = 0;
  for (const ind of indicators) {
    const g = gradients[ind.id];
    leverageShares[ind.id] = gradSum > 0 ? (100 * g) / gradSum : 0;
    if (g > 0) {
      if (g < minGrad) minGrad = g;
      if (g > maxGrad) maxGrad = g;
    }
  }

  const topBottlenecks = {
    cog: pickTrackBottleneck("cog", indicators, scores, leverageShares, cesRes.sGlobal),
    phys: pickTrackBottleneck("phys", indicators, scores, leverageShares, cesRes.sGlobal),
  };

  return {
    scores,
    pillars: cesRes.pillars,
    sCog: cesRes.sCog,
    sPhys: cesRes.sPhys,
    sGlobal: cesRes.sGlobal,
    sCogM1: m1Res.sCog,
    sPhysM1: m1Res.sPhys,
    sGlobalM1: m1Res.sGlobal,
    dragGlobal: Math.max(0, m1Res.sGlobal - cesRes.sGlobal),
    dragCog: Math.max(0, m1Res.sCog - cesRes.sCog),
    dragPhys: Math.max(0, m1Res.sPhys - cesRes.sPhys),
    bifurcationGap: cesRes.sCog - cesRes.sPhys,
    backboneCog: bbRes.sCog,
    backbonePhys: bbRes.sPhys,
    backboneGlobal: bbRes.sGlobal,
    frictionPenalty: bbRes.sGlobal - cesRes.sGlobal,
    coverageCount,
    totalIndicators: indicators.length,
    gradients,
    leverageShares,
    maxMinLeverageRatio: minGrad < Infinity && minGrad > 0 ? maxGrad / minGrad : 1,
    topBottlenecks,
  };
}

export function evaluateDynamics(telemetry: TelemetryFlow): EvaluatedDynamics {
  const gM = Math.max(0, telemetry.gM);
  const thetaRsi = gM + telemetry.gExog > 0 ? (100 * gM) / (gM + telemetry.gExog) : 0;
  const gAi = telemetry.gDrag > 0 ? gM / telemetry.gDrag : 0;
  const gAiLow = telemetry.gDragHigh > 0 ? gM / telemetry.gDragHigh : 0;
  const gAiHigh = telemetry.gDragLow > 0 ? gM / telemetry.gDragLow : 0;
  const amdahlUnsupCeiling = 1 / Math.max(0.05, 1 - telemetry.alphaAuto);
  const hitlExcess = telemetry.mRd - amdahlUnsupCeiling;

  return {
    thetaRsi,
    gAi,
    gAiLow,
    gAiHigh,
    amdahlUnsupCeiling,
    hitlExcess,
    mRd: telemetry.mRd,
    gM,
    kappaRev: telemetry.kappaRev,
    vSwPtsYr: telemetry.vSwPtsYr,
  };
}

export function classify2DRegime(
  state: EvaluatedState,
  dynamics: EvaluatedDynamics,
  raw: Record<IndicatorId, number | null>,
): RegimeClassification {
  const fmOpen = raw["I1.2"] ?? 0;
  const fJag = raw["I2.2"] ?? 0;
  const rli = raw["I4.1"] ?? 0;
  const arr = raw["I4.2"] ?? 0;
  const nInd = raw["I5.1"] ?? 0;
  const etaEmb = raw["I5.2"] ?? 0;
  const dPow = raw["I6.1"] ?? 0;

  // Prior-free Cognitive Axis (C0 -> C3)
  let cog: CognitiveRegime = "C0";
  const c1Pass =
    state.sCog >= 22 &&
    dynamics.mRd >= 1.15 &&
    (dynamics.gM >= 0.08 || dynamics.vSwPtsYr >= 8);
  const c2Pass =
    state.sCog >= 42 &&
    dynamics.mRd >= 1.75 &&
    dynamics.gM >= 0.25 &&
    fmOpen >= 8 &&
    fJag >= 20;
  const c3Pass =
    state.sCog >= 75 &&
    dynamics.mRd >= 5.0 &&
    dynamics.gM >= 1.0 &&
    fmOpen >= 35 &&
    fJag >= 60;

  if (c3Pass) cog = "C3";
  else if (c2Pass) cog = "C2";
  else if (c1Pass) cog = "C1";

  // Prior-free Physical & Economic Axis (P0 -> P3)
  let phys: PhysicalRegime = "P0";
  const p1Pass =
    state.sPhys >= 35 &&
    rli >= 20 &&
    arr >= 0.5 &&
    nInd >= 2500 &&
    dPow >= 10 &&
    dynamics.kappaRev >= 0.15;
  const p2Pass =
    state.sPhys >= 62 &&
    rli >= 55 &&
    arr >= 3.0 &&
    dynamics.kappaRev >= 0.6 &&
    nInd >= 50000 &&
    etaEmb >= 35 &&
    dPow >= 22;
  const p3Pass =
    state.sPhys >= 82 &&
    rli >= 75 &&
    arr >= 10.0 &&
    dynamics.kappaRev >= 1.0 &&
    nInd >= 1_000_000 &&
    etaEmb >= 65 &&
    dPow >= 35;

  if (p3Pass) phys = "P3";
  else if (p2Pass) phys = "P2";
  else if (p1Pass) phys = "P1";

  // Full state-aware Cognitive Gate Checklist (C0->C1, C1->C2, C2->C3, C3 terminal)
  let cogGateTitle: LocalizedText;
  let cogGatesNext: RegimeGateCheck[];
  let cogHysteresisHtml: LocalizedText;

  if (cog === "C0") {
    cogGateTitle = {
      zh: "下一阶段门控：进入 C1 · 推理涌现与工具辅助",
      en: "Next Gate: C1 · Tool-Augmented Acceleration",
    };
    cogGatesNext = [
      {
        labelHtml: { zh: "认知轨就绪度 S<sub>cog</sub>", en: "Cognitive Readiness S<sub>cog</sub>" },
        currentText: state.sCog.toFixed(1),
        targetText: "≥ 22.0",
        passed: state.sCog >= 22,
      },
      {
        labelHtml: { zh: "AI 研发倍增器 M<sub>R&amp;D</sub>", en: "AI R&D Multiplier M<sub>R&amp;D</sub>" },
        currentText: `${dynamics.mRd.toFixed(2)}×`,
        targetText: "≥ 1.15×",
        passed: dynamics.mRd >= 1.15,
      },
      {
        labelHtml: {
          zh: "研发对数增速 g<sub>M</sub>（或轨速 V<sub>sw</sub> ≥ 8）",
          en: "R&D Slope g<sub>M</sub> (or V<sub>sw</sub> ≥ 8 pts/yr)",
        },
        currentText: `${dynamics.gM.toFixed(2)}/yr (${dynamics.vSwPtsYr.toFixed(1)} pts)`,
        targetText: "≥ 0.08/yr",
        passed: dynamics.gM >= 0.08 || dynamics.vSwPtsYr >= 8,
      },
    ];
    cogHysteresisHtml = {
      zh: "当前处于基础认知相态 C0（静态预训练与孤立缩放），无更低回退层级。",
      en: "Currently at baseline cognitive regime C0 (Pre-Agentic Scaling).",
    };
  } else if (cog === "C1") {
    cogGateTitle = {
      zh: "下一阶段门控：进入 C2 · 自主代理突破（验证受限）",
      en: "Next Gate: C2 · Autonomous Takeoff (Verification-Bound)",
    };
    cogGatesNext = [
      {
        labelHtml: { zh: "认知轨就绪度 S<sub>cog</sub>", en: "Cognitive Readiness S<sub>cog</sub>" },
        currentText: state.sCog.toFixed(1),
        targetText: "≥ 42.0",
        passed: state.sCog >= 42,
      },
      {
        labelHtml: { zh: "AI 研发倍增器 M<sub>R&amp;D</sub>", en: "AI R&D Multiplier M<sub>R&amp;D</sub>" },
        currentText: `${dynamics.mRd.toFixed(2)}×`,
        targetText: "≥ 1.75×",
        passed: dynamics.mRd >= 1.75,
      },
      {
        labelHtml: { zh: "研发对数增速 g<sub>M</sub>", en: "R&D Log-Slope g<sub>M</sub>" },
        currentText: `${dynamics.gM.toFixed(2)}/yr`,
        targetText: "≥ 0.25/yr",
        passed: dynamics.gM >= 0.25,
      },
      {
        labelHtml: { zh: "开放数学原创发现（FM Open）", en: "Open Math Discovery (FM Open)" },
        currentText: `${fmOpen.toFixed(1)}%`,
        targetText: "≥ 8.0%",
        passed: fmOpen >= 8,
      },
      {
        labelHtml: { zh: "锯齿前沿关键底板（推理栈）", en: "Jagged Frontier Floor (Serving Stack)" },
        currentText: `${fJag.toFixed(1)}%`,
        targetText: "≥ 20.0%",
        passed: fJag >= 20,
      },
    ];
    cogHysteresisHtml = {
      zh: "C1 → C0 回退条件：连续 2 季度 M<sub>R&amp;D</sub> &lt; 1.10× 且 g<sub>M</sub> &lt; 0.05/yr。",
      en: "C1 → C0 Demotion: 2 consecutive quarters with M<sub>R&amp;D</sub> &lt; 1.10× and g<sub>M</sub> &lt; 0.05/yr.",
    };
  } else {
    const isC3 = cog === "C3";
    cogGateTitle = isC3
      ? {
          zh: "已达成最高认知相态：C3 · 超临界递归研发",
          en: "Peak Cognitive Regime Achieved: C3 · Supercritical Recursive R&D",
        }
      : {
          zh: "下一阶段门控：进入 C3 · 超临界递归研发",
          en: "Next Gate: C3 · Supercritical Recursive R&D",
        };
    cogGatesNext = [
      {
        labelHtml: { zh: "认知轨就绪度 S<sub>cog</sub>", en: "Cognitive Readiness S<sub>cog</sub>" },
        currentText: state.sCog.toFixed(1),
        targetText: "≥ 75.0",
        passed: state.sCog >= 75,
      },
      {
        labelHtml: { zh: "AI 研发倍增器 M<sub>R&amp;D</sub>", en: "AI R&D Multiplier M<sub>R&amp;D</sub>" },
        currentText: `${dynamics.mRd.toFixed(2)}×`,
        targetText: "≥ 5.00×",
        passed: dynamics.mRd >= 5.0,
      },
      {
        labelHtml: {
          zh: "超临界增速 g<sub>M</sub>（G<sub>AI</sub> ≥ 1.0）",
          en: "Supercritical Slope g<sub>M</sub> (G<sub>AI</sub> ≥ 1.0)",
        },
        currentText: `${dynamics.gM.toFixed(2)}/yr`,
        targetText: "≥ 1.00/yr",
        passed: dynamics.gM >= 1.0,
      },
      {
        labelHtml: { zh: "开放数学原创发现（FM Open）", en: "Open Math Discovery (FM Open)" },
        currentText: `${fmOpen.toFixed(1)}%`,
        targetText: "≥ 35.0%",
        passed: fmOpen >= 35,
      },
      {
        labelHtml: { zh: "锯齿前沿关键底板（推理栈）", en: "Jagged Frontier Floor (Serving Stack)" },
        currentText: `${fJag.toFixed(1)}%`,
        targetText: "≥ 60.0%",
        passed: fJag >= 60,
      },
    ];
    cogHysteresisHtml = isC3
      ? {
          zh: "C3 → C2 回退条件：连续 2 季度 G<sub>AI</sub> &lt; 0.85 或推理栈核心编码底板跌破 50%。",
          en: "C3 → C2 Demotion: 2 consecutive quarters with G<sub>AI</sub> &lt; 0.85 or serving-stack floor &lt; 50%.",
        }
      : {
          zh: "C2 → C1 回退条件：连续 2 季度 g<sub>M</sub> &lt; 0.12/yr，或（V<sub>sw</sub> &lt; 5 pts/yr 且开放发现停滞）。",
          en: "C2 → C1 Demotion: 2 consecutive quarters with g<sub>M</sub> &lt; 0.12/yr OR (V<sub>sw</sub> &lt; 5 pts/yr &amp; flat open discovery).",
        };
  }

  // Full state-aware Physical & Economic Gate Checklist (P0->P1, P1->P2, P2->P3, P3 terminal)
  let physGateTitle: LocalizedText;
  let physGatesNext: RegimeGateCheck[];
  let physHysteresisHtml: LocalizedText;

  if (phys === "P0") {
    physGateTitle = {
      zh: "下一阶段门控：进入 P1 · 早期商业楔入与电力爬坡",
      en: "Next Gate: P1 · Early Commercial Wedge & Power Ramp",
    };
    physGatesNext = [
      {
        labelHtml: { zh: "物理经济轨就绪度 S<sub>phys</sub>", en: "Physical/Econ Readiness S<sub>phys</sub>" },
        currentText: state.sPhys.toFixed(1),
        targetText: "≥ 35.0",
        passed: state.sPhys >= 35,
      },
      {
        labelHtml: { zh: "远程劳动替代 RLI Top-3", en: "Remote Labor Index Top-3" },
        currentText: `${rli.toFixed(1)}%`,
        targetText: "≥ 20.0%",
        passed: rli >= 20,
      },
      {
        labelHtml: { zh: "外部 AI 商业 ARR 渗透率", en: "External AI ARR Penetration" },
        currentText: `${arr.toFixed(2)}%`,
        targetText: "≥ 0.50%",
        passed: arr >= 0.5,
      },
      {
        labelHtml: { zh: "商业营收/Capex 覆盖率 κ<sub>rev</sub>", en: "Revenue/Capex Coverage κ<sub>rev</sub>" },
        currentText: `${dynamics.kappaRev.toFixed(2)}×`,
        targetText: "≥ 0.15×",
        passed: dynamics.kappaRev >= 0.15,
      },
      {
        labelHtml: { zh: "年有效工业人形部署 N<sub>ind</sub>", en: "Effective Industrial Humanoids N<sub>ind</sub>" },
        currentText: Math.round(nInd).toLocaleString("en-US"),
        targetText: "≥ 2,500",
        passed: nInd >= 2500,
      },
      {
        labelHtml: { zh: "年新增 AI 并网供电 ΔP<sub>AI</sub>", en: "Net AI Power Additions ΔP<sub>AI</sub>" },
        currentText: `${dPow.toFixed(1)} GW/yr`,
        targetText: "≥ 10.0 GW/yr",
        passed: dPow >= 10,
      },
    ];
    physHysteresisHtml = {
      zh: "当前处于基础物理经济相态 P0（资本开支先导与试点期），无更低回退层级。",
      en: "Currently at baseline physical-economic regime P0 (Capex-Led Pilot).",
    };
  } else if (phys === "P1") {
    physGateTitle = {
      zh: "下一阶段门控：进入 P2 · 宏观替代与工业起量",
      en: "Next Gate: P2 · Macro Substitution & Industrial Scale",
    };
    physGatesNext = [
      {
        labelHtml: { zh: "物理经济轨就绪度 S<sub>phys</sub>", en: "Physical/Econ Readiness S<sub>phys</sub>" },
        currentText: state.sPhys.toFixed(1),
        targetText: "≥ 62.0",
        passed: state.sPhys >= 62,
      },
      {
        labelHtml: { zh: "远程劳动替代 RLI Top-3", en: "Remote Labor Index Top-3" },
        currentText: `${rli.toFixed(1)}%`,
        targetText: "≥ 55.0%",
        passed: rli >= 55,
      },
      {
        labelHtml: { zh: "外部 AI 商业 ARR 渗透率", en: "External AI ARR Penetration" },
        currentText: `${arr.toFixed(2)}%`,
        targetText: "≥ 3.00%",
        passed: arr >= 3.0,
      },
      {
        labelHtml: { zh: "商业营收/Capex 覆盖率 κ<sub>rev</sub>", en: "Revenue/Capex Coverage κ<sub>rev</sub>" },
        currentText: `${dynamics.kappaRev.toFixed(2)}×`,
        targetText: "≥ 0.60×",
        passed: dynamics.kappaRev >= 0.6,
      },
      {
        labelHtml: { zh: "年有效工业人形部署 N<sub>ind</sub>", en: "Effective Industrial Humanoids N<sub>ind</sub>" },
        currentText: Math.round(nInd).toLocaleString("en-US"),
        targetText: "≥ 50,000",
        passed: nInd >= 50000,
      },
      {
        labelHtml: { zh: "具身工厂通用工时平价 η<sub>emb</sub>", en: "Embodied Shift Parity η<sub>emb</sub>" },
        currentText: `${etaEmb.toFixed(1)}%`,
        targetText: "≥ 35.0%",
        passed: etaEmb >= 35,
      },
      {
        labelHtml: { zh: "年新增 AI 并网供电 ΔP<sub>AI</sub>", en: "Net AI Power Additions ΔP<sub>AI</sub>" },
        currentText: `${dPow.toFixed(1)} GW/yr`,
        targetText: "≥ 22.0 GW/yr",
        passed: dPow >= 22,
      },
    ];
    physHysteresisHtml = {
      zh: "P1 → P0 回退条件：连续 2 季度 κ<sub>rev</sub> &lt; 0.15×，或（ARR 停滞且新增电力 &lt; 7 GW/yr）。",
      en: "P1 → P0 Demotion: 2 consecutive quarters with κ<sub>rev</sub> &lt; 0.15× OR (flat ARR &amp; net power &lt; 7 GW/yr).",
    };
  } else {
    const isP3 = phys === "P3";
    physGateTitle = isP3
      ? {
          zh: "已达成最高物理经济相态：P3 · 具身物理与宏观经济奇点",
          en: "Peak Physical-Economic Regime Achieved: P3 · Embodied Singularity",
        }
      : {
          zh: "下一阶段门控：进入 P3 · 具身物理与宏观经济奇点",
          en: "Next Gate: P3 · Embodied Physical-Economic Singularity",
        };
    physGatesNext = [
      {
        labelHtml: { zh: "物理经济轨就绪度 S<sub>phys</sub>", en: "Physical/Econ Readiness S<sub>phys</sub>" },
        currentText: state.sPhys.toFixed(1),
        targetText: "≥ 82.0",
        passed: state.sPhys >= 82,
      },
      {
        labelHtml: { zh: "远程劳动替代 RLI Top-3", en: "Remote Labor Index Top-3" },
        currentText: `${rli.toFixed(1)}%`,
        targetText: "≥ 75.0%",
        passed: rli >= 75,
      },
      {
        labelHtml: { zh: "外部 AI 商业 ARR 渗透率", en: "External AI ARR Penetration" },
        currentText: `${arr.toFixed(2)}%`,
        targetText: "≥ 10.0%",
        passed: arr >= 10.0,
      },
      {
        labelHtml: { zh: "商业营收/Capex 覆盖率 κ<sub>rev</sub>", en: "Revenue/Capex Coverage κ<sub>rev</sub>" },
        currentText: `${dynamics.kappaRev.toFixed(2)}×`,
        targetText: "≥ 1.00×",
        passed: dynamics.kappaRev >= 1.0,
      },
      {
        labelHtml: { zh: "年有效工业人形部署 N<sub>ind</sub>", en: "Effective Industrial Humanoids N<sub>ind</sub>" },
        currentText: Math.round(nInd).toLocaleString("en-US"),
        targetText: "≥ 1,000,000",
        passed: nInd >= 1_000_000,
      },
      {
        labelHtml: { zh: "具身工厂通用工时平价 η<sub>emb</sub>", en: "Embodied Shift Parity η<sub>emb</sub>" },
        currentText: `${etaEmb.toFixed(1)}%`,
        targetText: "≥ 65.0%",
        passed: etaEmb >= 65,
      },
      {
        labelHtml: { zh: "年新增 AI 并网供电 ΔP<sub>AI</sub>", en: "Net AI Power Additions ΔP<sub>AI</sub>" },
        currentText: `${dPow.toFixed(1)} GW/yr`,
        targetText: "≥ 35.0 GW/yr",
        passed: dPow >= 35,
      },
    ];
    physHysteresisHtml = isP3
      ? {
          zh: "P3 → P2 回退条件：连续 2 季度 κ<sub>rev</sub> &lt; 0.85× 或工业具身通用平价跌破 55%。",
          en: "P3 → P2 Demotion: 2 consecutive quarters with κ<sub>rev</sub> &lt; 0.85× or factory parity &lt; 55%.",
        }
      : {
          zh: "P2 → P1 回退条件：连续 2 季度 κ<sub>rev</sub> &lt; 0.45× 或年度新增 AI 并网电力 &lt; 15 GW/yr。",
          en: "P2 → P1 Demotion: 2 consecutive quarters with κ<sub>rev</sub> &lt; 0.45× or net AI power &lt; 15 GW/yr.",
        };
  }

  return {
    cog,
    phys,
    code: `${cog} · ${phys}`,
    cogIsTerminal: cog === "C3",
    physIsTerminal: phys === "P3",
    cogGateTitle,
    physGateTitle,
    cogGatesNext,
    physGatesNext,
    cogHysteresisHtml,
    physHysteresisHtml,
  };
}

/**
 * Apply 4 Orthogonal Macro Knobs (k1..k4 in [-2, +2]) coherently to baseline values + telemetry.
 * Guarantees strict monotonicity (dS_global / dk_m >= 0) and zero cross-ratio traps.
 */
export function applyMacroKnobs(
  baseRaw: Record<IndicatorId, number>,
  baseTelemetry: TelemetryFlow,
  indicators: readonly IndicatorSpec[],
  knobs: MacroKnobs,
): { raw: Record<IndicatorId, number>; telemetry: TelemetryFlow } {
  const k1 = clip(knobs.k1, -2, 2);
  const k2 = clip(knobs.k2, -2, 2);
  const k3 = clip(knobs.k3, -2, 2);
  const k4 = clip(knobs.k4, -2, 2);

  const byId = Object.fromEntries(indicators.map((i) => [i.id, i])) as Record<IndicatorId, IndicatorSpec>;
  const bound = (id: IndicatorId, v: number) => clip(v, byId[id].minBound, byId[id].maxBound);

  const raw: Record<IndicatorId, number> = {
    // K1: Algorithmic & Verification Breakthrough
    "I1.1": bound("I1.1", baseRaw["I1.1"] + 16 * k1),
    "I1.2": bound("I1.2", baseRaw["I1.2"] + 18 * k1),
    "I2.1": bound("I2.1", baseRaw["I2.1"] * Math.pow(10, 0.7 * k1)),
    "I2.2": bound("I2.2", baseRaw["I2.2"] + 24 * k1),
    // K2: Compute & Power Infrastructure
    "I3.1": bound("I3.1", baseRaw["I3.1"] * Math.pow(10, 0.65 * k2)),
    "I3.2": bound("I3.2", baseRaw["I3.2"] * Math.pow(10, 0.55 * k1 + 0.45 * k2)),
    // K3: Enterprise & Economic Absorption (with small K1 capability lift on RLI)
    "I4.1": bound("I4.1", baseRaw["I4.1"] + 8 * k1 + 19 * k3),
    "I4.2": bound("I4.2", baseRaw["I4.2"] * Math.pow(10, 0.62 * k3)),
    // K4: Embodied Robotics & Sim-to-Real Scale (strictly orthogonal to cognitive)
    "I5.1": bound("I5.1", baseRaw["I5.1"] * Math.pow(10, 1.25 * k4)),
    "I5.2": bound("I5.2", baseRaw["I5.2"] + 27 * k4),
    // K2 Physical Grid & Power
    "I6.1": bound("I6.1", baseRaw["I6.1"] * Math.pow(10, 0.25 * k2)),
    "I6.2": bound("I6.2", baseRaw["I6.2"] * Math.pow(10, -0.15 * k2)),
  };

  const rMult = Math.exp(1.05 * k1 + 0.15 * k2);
  const mRd = clip(1 + (baseTelemetry.mRd - 1) * rMult, 1.0, 25.0);
  const gM = clip(baseTelemetry.gM * rMult, 0.0, 4.0);
  const kappaRev = clip(baseTelemetry.kappaRev * Math.pow(10, 0.62 * k3 - 0.25 * k2), 0.05, 5.0);
  const alphaAuto = clip(baseTelemetry.alphaAuto + 0.22 * k1, 0.05, 0.92);

  const telemetry: TelemetryFlow = {
    ...baseTelemetry,
    mRd,
    gM,
    kappaRev,
    alphaAuto,
    vSwPtsYr: clip(baseTelemetry.vSwPtsYr * Math.exp(0.45 * k1 + 0.1 * k2), 0.5, 60),
    vPhysPtsYr: clip(baseTelemetry.vPhysPtsYr * Math.exp(0.3 * k3 + 0.25 * k4 + 0.15 * k2), 0.5, 60),
  };

  return { raw, telemetry };
}

// First 12 primes for deterministic Halton quasi-Monte Carlo
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];

function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

// Acklam inverse standard normal CDF approximation (accurate to ~1e-9)
function invNorm(p: number): number {
  const clamped = clip(p, 1e-7, 1 - 1e-7);
  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.38357751867269e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239;
  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;
  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838;
  const c4 = -2.549732539343734;
  const c5 = 4.374664141464968;
  const c6 = 2.938163982698783;
  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996;
  const d4 = 3.754408661907416;
  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  let q: number;
  let r: number;
  if (clamped < pLow) {
    q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }
  if (clamped <= pHigh) {
    q = clamped - 0.5;
    r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }
  q = Math.sqrt(-2 * Math.log(1 - clamped));
  return (
    -(((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}

function quantiles(arr: Float64Array): QmcInterval {
  const sorted = Float64Array.from(arr).sort();
  const n = sorted.length;
  return {
    p05: sorted[Math.floor(n * 0.05)],
    median: sorted[Math.floor(n * 0.5)],
    p95: sorted[Math.min(n - 1, Math.floor(n * 0.95))],
  };
}

/**
 * Deterministic 12D Halton Quasi-Monte Carlo (<4ms in browser for N=2048).
 * Anchors right-censored indicators (e.g. METR I2.1) to the symmetric lower log10 half-width
 * and outputs exact elasticity-consistent 90% intervals for global, track, pillar, and indicator tiers.
 */
export function runHaltonQMC(
  pointValues: Record<IndicatorId, number>,
  indicators: readonly IndicatorSpec[],
  pillarsSpec: readonly PillarSpec[],
  elast: Pick<ElasticityConfig, "pIntra" | "pTrack" | "pGlobal" | "eps"> = DEFAULT_ELASTICITY,
  samples = 2048,
): QmcSummary {
  const cogArr = new Float64Array(samples);
  const physArr = new Float64Array(samples);
  const globArr = new Float64Array(samples);
  const dragArr = new Float64Array(samples);

  const pillarBuffers = {} as Record<PillarId, Float64Array>;
  for (const p of pillarsSpec) {
    pillarBuffers[p.id] = new Float64Array(samples);
  }
  const indBuffers = {} as Record<IndicatorId, Float64Array>;
  for (const ind of indicators) {
    indBuffers[ind.id] = new Float64Array(samples);
  }

  // Precompute transform-space center and split-normal std devs around current point
  const meta = indicators.map((ind) => {
    const tPt = transformValue(pointValues[ind.id], ind.transform);
    const tBasePt = transformValue(ind.current.point, ind.transform);
    const tBaseLow = transformValue(ind.current.low, ind.transform);
    const tBaseHigh = transformValue(ind.current.high, ind.transform);
    const t0 = transformValue(ind.a0, ind.transform);
    const t100 = transformValue(ind.a100, ind.transform);

    const sigLow = Math.abs(tBasePt - tBaseLow) / 1.96;
    const sigHigh = ind.rightCensored ? sigLow : Math.abs(tBaseHigh - tBasePt) / 1.96;

    return { ind, tPt, t0, t100, sigLow, sigHigh };
  });

  const sampleScores = {} as Record<IndicatorId, number | null>;

  for (let s = 0; s < samples; s++) {
    // Skip first 16 Halton draws for better uniformity
    const idx = s + 17;
    for (let d = 0; d < meta.length; d++) {
      const m = meta[d];
      const u = halton(idx, PRIMES[d]);
      const z = invNorm(u);
      const tDraw = m.tPt + z * (z < 0 ? m.sigLow : m.sigHigh);
      const sc = clip((100 * (tDraw - m.t0)) / (m.t100 - m.t0), 0, 100);
      sampleScores[m.ind.id] = sc;
      indBuffers[m.ind.id][s] = sc;
    }

    const ces = aggregateFromScores(sampleScores, indicators, pillarsSpec, elast, false);
    const m1 = aggregateFromScores(
      sampleScores,
      indicators,
      pillarsSpec,
      { pIntra: 1.0, pTrack: 1.0, pGlobal: 1.0, eps: elast.eps },
      false,
    );

    for (const p of pillarsSpec) {
      pillarBuffers[p.id][s] = ces.pillars[p.id] ?? 0;
    }

    cogArr[s] = ces.sCog;
    physArr[s] = ces.sPhys;
    globArr[s] = ces.sGlobal;
    dragArr[s] = Math.max(0, m1.sGlobal - ces.sGlobal);
  }

  const pillarsOut = {} as Record<PillarId, QmcInterval>;
  for (const p of pillarsSpec) {
    pillarsOut[p.id] = quantiles(pillarBuffers[p.id]);
  }
  const indsOut = {} as Record<IndicatorId, QmcInterval>;
  for (const ind of indicators) {
    indsOut[ind.id] = quantiles(indBuffers[ind.id]);
  }

  return {
    sCog: quantiles(cogArr),
    sPhys: quantiles(physArr),
    sGlobal: quantiles(globArr),
    dragGlobal: quantiles(dragArr),
    pillars: pillarsOut,
    indicators: indsOut,
    samples,
  };
}

export interface HistoryPoint {
  period: string;
  yearNum: number;
  telemetryPhase: "backcast" | "full";
  milestone?: HistoricalSnapshot["milestone"];
  state: EvaluatedState;
  chainCog: number;
  chainPhys: number;
  chainGlobal: number;
  dynamics: EvaluatedDynamics;
  regime: RegimeClassification;
}

/**
 * Econometric Backward Chain-Linking anchored at the latest full-telemetry snapshot.
 * Eliminates seam jumps when new frontier benchmarks enter the basket in 2024–2025,
 * while preserving exact 12/12 levels at full-coverage periods.
 */
export function computeHistorySeries(
  snapshots: readonly HistoricalSnapshot[],
  indicators: readonly IndicatorSpec[],
  pillarsSpec: readonly PillarSpec[],
  elast: Pick<ElasticityConfig, "pIntra" | "pTrack" | "pGlobal" | "eps"> = DEFAULT_ELASTICITY,
): HistoryPoint[] {
  const rawPoints = snapshots.map((snap) => {
    const state = evaluateSnapshot(snap.values, indicators, pillarsSpec, elast);
    const dynamics = evaluateDynamics(snap.telemetry);
    const regime = classify2DRegime(state, dynamics, snap.values);
    return {
      period: snap.period,
      yearNum: snap.yearNum,
      telemetryPhase: snap.telemetryPhase,
      milestone: snap.milestone,
      state,
      chainCog: state.sCog,
      chainPhys: state.sPhys,
      chainGlobal: state.sGlobal,
      dynamics,
      regime,
    };
  });

  if (rawPoints.length <= 1) return rawPoints;

  // Chain backward from the latest full-coverage snapshot using exact overlapping indicator subsets
  for (let i = rawPoints.length - 2; i >= 0; i--) {
    const prevSnap = snapshots[i];
    const nextSnap = snapshots[i + 1];
    const overlapPrev = {} as Record<IndicatorId, number | null>;
    const overlapNext = {} as Record<IndicatorId, number | null>;

    for (const ind of indicators) {
      const a = prevSnap.values[ind.id];
      const b = nextSnap.values[ind.id];
      if (a !== null && b !== null) {
        overlapPrev[ind.id] = a;
        overlapNext[ind.id] = b;
      } else {
        overlapPrev[ind.id] = null;
        overlapNext[ind.id] = null;
      }
    }

    const evPrev = evaluateSnapshot(overlapPrev, indicators, pillarsSpec, elast);
    const evNext = evaluateSnapshot(overlapNext, indicators, pillarsSpec, elast);

    const ratio = (pVal: number, nVal: number, nextChain: number) =>
      nVal > 1e-6 ? clip((nextChain * pVal) / nVal, 0, 100) : pVal;

    rawPoints[i].chainCog = ratio(evPrev.sCog, evNext.sCog, rawPoints[i + 1].chainCog);
    rawPoints[i].chainPhys = ratio(evPrev.sPhys, evNext.sPhys, rawPoints[i + 1].chainPhys);
    rawPoints[i].chainGlobal = ratio(evPrev.sGlobal, evNext.sGlobal, rawPoints[i + 1].chainGlobal);
  }

  return rawPoints;
}
