import type { Locale } from "../../i18n/config";
import type { CognitiveRegime, PhysicalRegime } from "./types";

export const REGIME_LABELS: Record<
  CognitiveRegime | PhysicalRegime,
  Record<Locale, { title: string; short: string }>
> = {
  C0: {
    zh: { title: "C0 · 静态预训练与孤立缩放", short: "静态缩放" },
    en: { title: "C0 · Pre-Agentic Scaling", short: "Pre-Agentic" },
  },
  C1: {
    zh: { title: "C1 · 推理涌现与工具辅助", short: "工具辅助" },
    en: { title: "C1 · Tool-Augmented Acceleration", short: "Tool-Aug" },
  },
  C2: {
    zh: { title: "C2 · 自主代理突破（验证受限）", short: "代理突破" },
    en: { title: "C2 · Autonomous Takeoff (Verification-Bound)", short: "Agentic" },
  },
  C3: {
    zh: { title: "C3 · 超临界递归研发", short: "递归起飞" },
    en: { title: "C3 · Supercritical Recursive R&D", short: "Supercritical" },
  },
  P0: {
    zh: { title: "P0 · 资本开支先导与试点期", short: "试点先导" },
    en: { title: "P0 · Capex-Led Pilot", short: "Pilot" },
  },
  P1: {
    zh: { title: "P1 · 早期商业楔入与电力爬坡", short: "商业楔入" },
    en: { title: "P1 · Early Commercial Wedge & Power Ramp", short: "Early Wedge" },
  },
  P2: {
    zh: { title: "P2 · 宏观知识替代与工业起量", short: "宏观替代" },
    en: { title: "P2 · Macro Substitution & Industrial Scale", short: "Macro Scale" },
  },
  P3: {
    zh: { title: "P3 · 具身物理与宏观经济奇点", short: "物理奇点" },
    en: { title: "P3 · Embodied Physical-Economic Singularity", short: "Singularity" },
  },
};

export const UI_COPY = {
  zh: {
    pageTitle: "AI 奇点仪表盘",
    pageDescription:
      "以认知研发与物理经济双轨木桶模型、递归动力学指标和公开实证数据追踪前沿 AI 迈向技术奇点的进展。",
    kicker: "定量监测 · 实证遥测",
    title: "AI 奇点仪表盘",
    subtitle:
      "以「认知研发 × 物理经济」双轨木桶模型与递归动力学指标，持续追踪前沿 AI 迈向技术奇点的结构性进展。",
    metaculusLabel: "Metaculus 社区预测 AGI 实现年份",
    globalLabel: "综合木桶水位（全局就绪度）",
    globalQmcPrefix: "90% 置信区间",
    arithmeticLabel: "算术均值 M₁",
    dragLabel: "短板折减",
    backboneLabel: "6 项纯缩放骨干",
    frictionGapLabel: "现实约束差",
    dualTrackTitle: "双轨相空间（认知 × 物理）",
    trackCog: "认知与软件研发",
    trackPhys: "物理与经济落地",
    bifurcationLabel: "双轨剪刀差",
    dynamicsTitle: "递归动力学",
    thetaRsiLabel: "内生研发占比",
    thetaRsiSub: "AI 提速占总研发增速份额",
    gAiLabel: "超临界增益",
    gAiThreshold: "临界线 1.00",
    amdahlLabel: "Amdahl 结构拆解",
    amdahlUnsup: "纯无人闭环上限",
    amdahlObserved: "实测研发提速",
    amdahlExplain: "由无人自主执行与人类在环（HITL）协同贡献。",
    kappaLabel: "商业营收 / 资本开支比",
    barrelSectionTitle: "木桶短板剖面图",
    barrelSectionDesc:
      "每根竖柱代表一项能力的归一化高度（0–100），横贯全图的实线为当前综合水位。高于水面的部分代表盈余能力，低于水面的虚线缺口即为限制整体抬升的核心短板。查看柱体可读取遥测浮窗，点击可定位至下方一手信源。",
    viewPillars: "6 大支柱",
    viewIndicators: "12 项指标",
    sortTrack: "按双轨分组",
    sortAsc: "按短板升序",
    scrollHint: "← 左右滑动查看完整图表 →",
    leverageCol: "边际杠杆",
    anchorLabel: "归一化尺度",
    methodNoteLabel: "口径说明",
    sourcesLabel: "一手信源",
    historyDesc:
      "12 指标链式全口径与 6 指标连续缩放骨干对照（2025-12 起 12 项指标全量齐备，暖色阴影区表示现实约束差；点选图例可筛选曲线，指向或点按图表可读取截面）。",
    legendChain: "12 指标链式全口径",
    legendBackboneLine: "6 指标连续缩放骨干",
    legendCogLine: "认知轨",
    legendPhysLine: "物理经济轨",
    sandboxTitle: "情景推演与敏感度沙盒",
    sandboxDesc:
      "调节 4 个正交宏观旋钮（标准差阶数 −2.0 至 +2.0）或切换互补弹性，实时重算综合水位、相空间位置与 2,048 次 Halton 准蒙特卡洛置信区间。",
    sandboxReadoutLabel: "实时推演读数",
    presetsHeading: "情景预设",
    elasticityHeading: "木桶互补弹性（Shifted CES, ε = 10）",
    resetBtn: "重置基准",
    shareBtn: "复制场景链接",
    copiedBtn: "已复制 ✓",
    gatesTitle: "二维阶段门控",
    gatesDesc: "进入下一阶段需同时满足该轨全部实证条件；连续两季度低于流量门槛则触发阶段回退。",
    counterTitle: "关键约束与现实瓶颈",
    counterDesc: "限制当前综合水位继续抬升的六项核心实证约束。",
    mathTitle: "一、核心数学模型",
    retiredTitle: "二、已饱和基准替换记录",
  },
  en: {
    pageTitle: "AI Singularity Dashboard",
    pageDescription:
      "Tracking frontier AI progress toward technological singularity with a Cognitive × Physical bottleneck barrel model, recursive dynamics, and primary empirical telemetry.",
    kicker: "QUANTITATIVE TELEMETRY · EMPIRICAL MONITOR",
    title: "AI Singularity Dashboard",
    subtitle:
      "Tracking structural progress toward technological singularity through a Cognitive × Physical bottleneck barrel model and recursive R&D dynamics.",
    metaculusLabel: "Metaculus Forecast: AGI Arrival Year",
    globalLabel: "Composite Waterline (Global Readiness)",
    globalQmcPrefix: "90% CI",
    arithmeticLabel: "Arithmetic Mean M₁",
    dragLabel: "Drag",
    backboneLabel: "6-Ind. Scaling Backbone",
    frictionGapLabel: "Gap",
    dualTrackTitle: "2D Phase Space (Cognitive × Physical)",
    trackCog: "Cognitive & AI R&D",
    trackPhys: "Physical & Economic",
    bifurcationLabel: "Track spread",
    dynamicsTitle: "Recursive Dynamics",
    thetaRsiLabel: "Endogenous R&D Share",
    thetaRsiSub: "Share of total R&D growth driven by AI uplift",
    gAiLabel: "Supercritical Gain",
    gAiThreshold: "Threshold 1.00",
    amdahlLabel: "Amdahl Decomposition",
    amdahlUnsup: "Unsupervised Ceiling",
    amdahlObserved: "Observed Speedup",
    amdahlExplain: "Observed speedup combines autonomous execution with human-in-the-loop (HITL) synergy.",
    kappaLabel: "Commercial Revenue / Capex",
    barrelSectionTitle: "Bottleneck Barrel Profile",
    barrelSectionDesc:
      "Each vertical stave shows normalized capability (0–100) against the composite waterline. Staves above hold surplus capacity; dashed gaps below mark binding bottlenecks. Inspect staves for telemetry or click to jump to primary sources.",
    viewPillars: "6 Pillars",
    viewIndicators: "12 Indicators",
    sortTrack: "Group by Track",
    sortAsc: "Sort by Bottleneck",
    scrollHint: "← Swipe horizontally for full chart →",
    leverageCol: "Leverage",
    anchorLabel: "Scale Anchors",
    methodNoteLabel: "Methodology Note",
    sourcesLabel: "Primary Sources",
    historyDesc:
      "12-indicator chain-linked index alongside the constant 6-indicator scaling backbone (full 12/12 telemetry from Dec 2025; shaded band shows the constraint gap). Toggle series above or inspect snapshots directly.",
    legendChain: "12-Indicator Chain-Linked",
    legendBackboneLine: "6-Indicator Scaling Backbone",
    legendCogLine: "Cognitive Track",
    legendPhysLine: "Physical/Econ Track",
    sandboxTitle: "Scenario & Sensitivity Sandbox",
    sandboxDesc:
      "Adjust four orthogonal macro knobs (−2.0 to +2.0 step units) or bottleneck elasticity to recompute the waterline, phase-space coordinates, and 2,048-draw Halton CI live.",
    sandboxReadoutLabel: "Live Simulation Readout",
    presetsHeading: "Scenario Presets",
    elasticityHeading: "Bottleneck Complementarity (Shifted CES, ε = 10)",
    resetBtn: "Reset Baseline",
    shareBtn: "Copy Scenario Link",
    copiedBtn: "Copied ✓",
    gatesTitle: "2D Regime Gates",
    gatesDesc: "Advancing requires all track criteria simultaneously; two consecutive quarters below flow exits demotes the regime.",
    counterTitle: "Binding Constraints & Real-World Bottlenecks",
    counterDesc: "Six empirical constraints currently governing the composite waterline.",
    mathTitle: "1. Mathematical Specification",
    retiredTitle: "2. Replaced Saturated Benchmarks",
  },
} as const;

export function formatMetaculusNote(locale: Locale, probBy2029: string): string {
  return locale === "zh"
    ? `50% 概率中位年份 · 2029 年前实现概率 ${probBy2029}`
    : `50% median year · ${probBy2029} probability before 2029`;
}

export function formatKappaSub(locale: Locale, arrUsdB: number, capexUsdB: number): string {
  return locale === "zh"
    ? `~$${arrUsdB}B 外部 ARR / ~$${capexUsdB}B 云厂 Capex`
    : `~$${arrUsdB}B external ARR / ~$${capexUsdB}B hyperscaler Capex`;
}

export function formatHistoryTitle(locale: Locale, startPeriod: string, endPeriod: string): string {
  const startYr = startPeriod.slice(0, 4);
  const endYr = endPeriod.slice(0, 4);
  return locale === "zh"
    ? `${startYr}–${endYr} 历史演化`
    : `${startYr}–${endYr} Historical Trajectory`;
}

export function formatScenarioActiveNotice(locale: Locale, baselinePeriod: string): string {
  return locale === "zh"
    ? `当前处于情景推演态（相对 ${baselinePeriod} 实证基准）`
    : `Scenario simulation active (delta vs. ${baselinePeriod} baseline)`;
}

export function formatMethodSummary(locale: Locale, sourceCount: number): string {
  return locale === "zh"
    ? `展开核心数学模型、饱和基准替换记录与 ${sourceCount} 条一手信源`
    : `Expand Mathematical Specification, Benchmark Transitions & ${sourceCount} Primary Sources`;
}

export function formatSourcesTitle(locale: Locale, baselineDate: string): string {
  return locale === "zh"
    ? `三、一手数据源（截至 ${baselineDate}）`
    : `3. Primary Data Sources (As of ${baselineDate})`;
}
