import telemetry from "./telemetry.json";
import { DEFAULT_ELASTICITY, evaluateSnapshot } from "./model";
import type {
  CounterSignalEntry,
  DataProvenance,
  ElasticityConfig,
  HistoricalSnapshot,
  IndicatorId,
  IndicatorSpec,
  LocalizedText,
  PillarSpec,
  ScenarioPreset,
  ScoreLogEntry,
  SourceEntry,
  TelemetryFlow,
} from "./types";

export const DASHBOARD_VERSION = "v2.1";
export const BASELINE_DATE: string = telemetry.baselineDate;
export const BASELINE_PERIOD: string = telemetry.latestSnapshotMeta.period;
export const MACRO_CONTEXT = telemetry.macroContext;

export const ELASTICITY_PRESETS: readonly ElasticityConfig[] = [
  {
    id: "arithmetic",
    label: { zh: "算术均值 M₁ (p = +1)", en: "Arithmetic M₁ (p = +1)" },
    shortLabel: { zh: "算术 M₁", en: "Linear M₁" },
    description: {
      zh: "无短板折减的线性加权均值，假设不同维度的进步可以完全互相替代。",
      en: "Linear weighted mean with zero bottleneck drag — assumes full substitutability across dimensions.",
    },
    pIntra: 1.0,
    pTrack: 1.0,
    pGlobal: 1.0,
    eps: 10.0,
  },
  {
    id: "mild",
    label: { zh: "温和互补 (0 / -0.2 / -0.5)", en: "Mild Complementarity (0 / -0.2 / -0.5)" },
    shortLabel: { zh: "温和互补", en: "Mild CES" },
    description: {
      zh: "轻度短板惩罚，假设软件代理突破能够较快绕开部分物理与制度摩擦。",
      en: "Moderate bottleneck drag — assumes cognitive breakthroughs partially route around physical friction.",
    },
    pIntra: 0.0,
    pTrack: -0.2,
    pGlobal: -0.5,
    eps: 10.0,
  },
  {
    id: "default",
    label: { zh: "基准层级互补 (0 / -0.4 / -1.0)", en: "Baseline Nested CES (0 / -0.4 / -1.0)" },
    shortLabel: { zh: "基准 CES", en: "Baseline CES" },
    description: {
      zh: "严格递减层级弹性：柱内移位几何均值（p = 0）、轨内中度互补（p = −0.4）、跨轨调和耦合（p = −1.0）。",
      en: "Strictly decreasing elasticity: geometric within-pillar (0), moderate within-track (−0.4), harmonic cross-track (−1.0).",
    },
    pIntra: 0.0,
    pTrack: -0.4,
    pGlobal: -1.0,
    eps: 10.0,
  },
  {
    id: "severe",
    label: { zh: "强短板约束 (-0.5 / -1.0 / -2.0)", en: "Hard Bottleneck (-0.5 / -1.0 / -2.0)" },
    shortLabel: { zh: "强短板约束", en: "Hard Bottleneck" },
    description: {
      zh: "强木桶短板模型：只要物理具身、开放验证或电网交付任一环节滞后，全局水位即受显著制约。",
      en: "Strict weak-link coupling: lagging robotics, open verification, or grid delivery strongly constrains overall readiness.",
    },
    pIntra: -0.5,
    pTrack: -1.0,
    pGlobal: -2.0,
    eps: 10.0,
  },
];

export const PILLARS: readonly PillarSpec[] = [
  {
    id: "P1",
    track: "cog",
    weightInTrack: 0.35,
    name: { zh: "P1 · 前沿推理与开放发现", en: "P1 · Frontier Reasoning & Open Discovery" },
    shortName: { zh: "前沿推理", en: "Reasoning" },
    summary: {
      zh: "对比综合能力标尺（ECI）与无标准答案开放数学发现（FrontierMath Open），衡量封闭评测与原创科研发现之间的落差。",
      en: "Pairs broad IRT capability (ECI) against open-ended unsolved math discovery (FrontierMath Open).",
    },
  },
  {
    id: "P2",
    track: "cog",
    weightInTrack: 0.4,
    name: { zh: "P2 · 长周期代理与研发底板", en: "P2 · Long-Horizon Agency & R&D Floor" },
    shortName: { zh: "自主代理", en: "Agency & R&D" },
    summary: {
      zh: "衡量代理可自主完成的任务时长（METR 50% 视界）与前沿实验室核心工程最弱环节（推理与服务栈编码成功率）。",
      en: "Tracks autonomous task horizon (METR 50%) alongside the weakest core engineering link inside frontier labs.",
    },
  },
  {
    id: "P3",
    track: "cog",
    weightInTrack: 0.25,
    name: { zh: "P3 · 前沿算力与智能通缩", en: "P3 · Frontier Compute & Cost Deflation" },
    shortName: { zh: "算力通缩", en: "Compute & Cost" },
    summary: {
      zh: "衡量单次前沿训练算力尺度（FLOP）与固定博士级推理质量档位下的每美元查询吞吐量（GPQA-75% q/$）。",
      en: "Measures peak training scale (FLOP) and fixed-capability intelligence per dollar (GPQA-75% queries/$).",
    },
  },
  {
    id: "P4",
    track: "phys",
    weightInTrack: 0.4,
    name: { zh: "P4 · 真实经济替代与商业变现", en: "P4 · Real Labor Substitution & Commercial ARR" },
    shortName: { zh: "经济替代", en: "Labor & ARR" },
    summary: {
      zh: "衡量端到端自由职业项目客户验收率（RLI Top-3 均值）与全球外部 AI 商业年化营收占数字知识劳动工资盘之比。",
      en: "Combines end-to-end client-accepted remote work (RLI Top-3) with external AI ARR share of knowledge wages.",
    },
  },
  {
    id: "P5",
    track: "phys",
    weightInTrack: 0.3,
    name: { zh: "P5 · 物理具身与工业机器人", en: "P5 · Physical Embodiment & Factory Robotics" },
    shortName: { zh: "物理具身", en: "Embodiment" },
    summary: {
      zh: "追踪年度有效工业人形部署台数与多班次无监督工厂作业平价率，度量具身智能在物理产线的实际产率。",
      en: "Tracks effective industrial humanoid deployments paired with unsupervised multi-shift factory parity.",
    },
  },
  {
    id: "P6",
    track: "phys",
    weightInTrack: 0.3,
    name: { zh: "P6 · 能源电力与电网物理基建", en: "P6 · Energy Grid & Physical Infrastructure" },
    shortName: { zh: "能源基建", en: "Power & Grid" },
    summary: {
      zh: "度量全球年度新增 AI 专用并网供电装机（GW/yr）与吉瓦级数据中心从土建、变压器到并网的实际交付周期。",
      en: "Measures net annual AI power additions (GW/yr) and GW-scale datacenter grid interconnection delivery latency.",
    },
  },
];

type IndicatorStruct = Omit<IndicatorSpec, "current" | "sourceIds" | "definition">;

const INDICATOR_STRUCTS: readonly IndicatorStruct[] = [
  {
    id: "I1.1",
    pillar: "P1",
    track: "cog",
    weightInPillar: 0.5,
    backbone: true,
    role: "accelerator",
    transform: "linear",
    a0: 90,
    a100: 210,
    minBound: 90,
    maxBound: 225,
    unit: { zh: "ECI 分", en: "ECI pts" },
    name: { zh: "Epoch 综合能力指数 (ECI)", en: "Epoch Capabilities Index (ECI)" },
    shortName: { zh: "Epoch ECI", en: "Epoch ECI" },
    compactAxisLabel: { zh: "ECI 能力", en: "ECI" },
    antiGoodhart: {
      zh: "IRT 对数优势比尺度随旧题集饱和动态纳入更难前沿评测，保持跨代纵向可比性。",
      en: "IRT log-odds scale dynamically anchors new frontier evals as legacy benchmarks saturate.",
    },
  },
  {
    id: "I1.2",
    pillar: "P1",
    track: "cog",
    weightInPillar: 0.5,
    backbone: false,
    role: "bottleneck",
    transform: "linear",
    a0: 0,
    a100: 60,
    minBound: 0,
    maxBound: 100,
    unit: { zh: "%", en: "%" },
    name: { zh: "FrontierMath 开放/Erdős 问题", en: "FrontierMath Open / Erdős Problems" },
    shortName: { zh: "开放数学发现", en: "Open Math" },
    compactAxisLabel: { zh: "开放数学", en: "OpenMath" },
    antiGoodhart: {
      zh: "替代已饱和的封闭数学竞赛与 ARC-AGI-2 题库，直接检验缺乏外部验证器时的原创探索能力。",
      en: "Replaces saturated closed math/ARC-2 benchmarks to test verifier-scarce scientific originality.",
    },
  },
  {
    id: "I2.1",
    pillar: "P2",
    track: "cog",
    weightInPillar: 0.5,
    backbone: true,
    role: "accelerator",
    transform: "log10",
    a0: 0.02,
    a100: 2000,
    minBound: 0.01,
    maxBound: 10000,
    rightCensored: true,
    unit: { zh: "小时", en: "hours" },
    name: { zh: "METR 50% 自主任务视界", en: "METR 50% Autonomous Task Horizon" },
    shortName: { zh: "METR 自主视界", en: "METR Horizon" },
    compactAxisLabel: { zh: "METR 视界", en: "Horizon" },
    antiGoodhart: {
      zh: "公开上界 2645h 受长任务样本右删失影响，QMC 抽样以下半宽（σ = 0.249 dec）锚定对称对数标准差。",
      en: "Published 2645h upper CI reflects eval right-censoring; QMC anchors log10 std to the lower half-width (0.249 dec).",
    },
  },
  {
    id: "I2.2",
    pillar: "P2",
    track: "cog",
    weightInPillar: 0.5,
    backbone: false,
    role: "bottleneck",
    transform: "linear",
    a0: 0,
    a100: 85,
    minBound: 0,
    maxBound: 100,
    unit: { zh: "%", en: "%" },
    name: { zh: "锯齿前沿研发底板（推理/服务栈）", en: "Jagged Frontier R&D Floor (Serving Stack)" },
    shortName: { zh: "锯齿前沿底板", en: "Jagged R&D Floor" },
    compactAxisLabel: { zh: "研发底板", en: "R&D Floor" },
    antiGoodhart: {
      zh: "追踪前沿 AI 研发闭环中最薄弱的核心工程环节，区分常规辅助脚本与端到端系统级工程能力。",
      en: "Tracks the weakest critical-path engineering link inside real AI R&D loops rather than monitoring tasks.",
    },
  },
  {
    id: "I3.1",
    pillar: "P3",
    track: "cog",
    weightInPillar: 0.5,
    backbone: true,
    role: "accelerator",
    transform: "log10",
    a0: 1e23,
    a100: 1e29,
    minBound: 1e22,
    maxBound: 1e31,
    unit: { zh: "FLOP", en: "FLOP" },
    name: { zh: "单次前沿训练算力规模", en: "Frontier Training Compute" },
    shortName: { zh: "前沿训练算力", en: "Training FLOP" },
    compactAxisLabel: { zh: "训练算力", en: "FLOP" },
    antiGoodhart: {
      zh: "采用物理总浮点运算量尺度，不受未披露参数规模或稀疏激活架构口径差异影响。",
      en: "Physical FLOP accounting avoids undisclosed parameter counts and MoE sparsity distortions.",
    },
  },
  {
    id: "I3.2",
    pillar: "P3",
    track: "cog",
    weightInPillar: 0.5,
    backbone: true,
    role: "accelerator",
    transform: "log10",
    a0: 0.1,
    a100: 1e5,
    minBound: 0.05,
    maxBound: 1e7,
    unit: { zh: "次/美元", en: "q/$" },
    name: { zh: "智能丰裕度（GPQA-75% 每美元查询）", en: "Intelligence Abundance (GPQA-75% q/$)" },
    shortName: { zh: "智能价格通缩", en: "Price of Thought" },
    compactAxisLabel: { zh: "智能通缩", en: "Query/$" },
    antiGoodhart: {
      zh: "固定科学推理质量档位测算单位美元吞吐量，直接反映大规模测试时计算与代理集群的经济可行性。",
      en: "Fixed-quality cost inverse directly measures economic feasibility of large-scale test-time compute & agents.",
    },
  },
  {
    id: "I4.1",
    pillar: "P4",
    track: "phys",
    weightInPillar: 0.5,
    backbone: false,
    role: "bottleneck",
    transform: "linear",
    a0: 0,
    a100: 85,
    minBound: 0,
    maxBound: 100,
    unit: { zh: "%", en: "%" },
    name: { zh: "远程劳动指数 RLI（Top-3 均值）", en: "Remote Labor Index (Top-3 Mean)" },
    shortName: { zh: "RLI 远程劳动", en: "RLI Top-3" },
    compactAxisLabel: { zh: "RLI 验收", en: "RLI" },
    antiGoodhart: {
      zh: "采用跨家族 Top-3 均值平滑单一脚手架离群值，反映真实企业端到端交付的质量门槛。",
      en: "Top-3 cross-family mean dampens single-harness spikes while measuring real client delivery standards.",
    },
  },
  {
    id: "I4.2",
    pillar: "P4",
    track: "phys",
    weightInPillar: 0.5,
    backbone: false,
    role: "accelerator",
    transform: "log10",
    a0: 0.02,
    a100: 15,
    minBound: 0.01,
    maxBound: 50,
    unit: { zh: "% 工资盘", en: "% wage bill" },
    name: { zh: "外部 AI 商业 ARR 渗透率", en: "External AI Commercial ARR Penetration" },
    shortName: { zh: "AI 商业 ARR", en: "AI ARR Share" },
    compactAxisLabel: { zh: "商业 ARR", en: "ARR Share" },
    antiGoodhart: {
      zh: "以真实外部付费经常性现金流锚定商业渗透深度，并同步追踪营收对云厂资本开支的覆盖率。",
      en: "Anchors adoption in verified customer recurring revenue alongside hyperscaler Capex coverage.",
    },
  },
  {
    id: "I5.1",
    pillar: "P5",
    track: "phys",
    weightInPillar: 0.5,
    backbone: true,
    role: "accelerator",
    transform: "log10",
    a0: 50,
    a100: 5e6,
    minBound: 10,
    maxBound: 5e7,
    unit: { zh: "台/年", en: "units/yr" },
    name: { zh: "年度有效工业人形部署量", en: "Effective Industrial Humanoids" },
    shortName: { zh: "有效工业人形", en: "Ind. Humanoids" },
    compactAxisLabel: { zh: "工业人形", en: "Humanoids" },
    antiGoodhart: {
      zh: "直接使用有效工业部署绝对台数（出货量 × 工业占比），满足帕累托单调性并剔除非生产性展示出货。",
      en: "Measures effective factory deployment volume directly, ensuring strict Pareto monotonicity.",
    },
  },
  {
    id: "I5.2",
    pillar: "P5",
    track: "phys",
    weightInPillar: 0.5,
    backbone: false,
    role: "bottleneck",
    transform: "linear",
    a0: 0,
    a100: 80,
    minBound: 0,
    maxBound: 100,
    unit: { zh: "% 人工平价", en: "% parity" },
    name: { zh: "具身工厂通用自主工时平价", en: "Embodied Factory Autonomous Parity" },
    shortName: { zh: "具身工厂平价", en: "Factory Parity" },
    compactAxisLabel: { zh: "工厂平价", en: "Parity" },
    antiGoodhart: {
      zh: "区分受控单点演示与无监督多班次连续工业产率，反映莫拉维克物理灵巧性约束。",
      en: "Separates bounded teleoperated demos from unsupervised multi-shift industrial yield.",
    },
  },
  {
    id: "I6.1",
    pillar: "P6",
    track: "phys",
    weightInPillar: 0.5,
    backbone: true,
    role: "accelerator",
    transform: "log10",
    a0: 0.2,
    a100: 50,
    minBound: 0.1,
    maxBound: 200,
    unit: { zh: "GW/年", en: "GW/yr" },
    name: { zh: "年度新增 AI 专用并网供电", en: "Annual Net AI Power Additions" },
    shortName: { zh: "新增 AI 供电", en: "AI Power GW/yr" },
    compactAxisLabel: { zh: "新增供电", en: "Power GW" },
    antiGoodhart: {
      zh: "直接度量新增并网电力物理吞吐（GW/yr），与认知轨训练算力（FLOP）保持维度正交，避免硬件重复计分。",
      en: "Measures physical grid power additions directly, orthogonal to P3 training FLOP without GPU double-counting.",
    },
  },
  {
    id: "I6.2",
    pillar: "P6",
    track: "phys",
    weightInPillar: 0.5,
    backbone: false,
    role: "bottleneck",
    transform: "inv-log10",
    a0: 5.0,
    a100: 1.0,
    minBound: 1.0,
    maxBound: 8.0,
    unit: { zh: "年（越短越好）", en: "yr (lower=better)" },
    name: { zh: "吉瓦级数据中心与并网交付周期", en: "GW Datacenter & Grid Delivery Latency" },
    shortName: { zh: "GW 交付周期", en: "GW Grid Latency" },
    compactAxisLabel: { zh: "并网周期", en: "Grid Lag" },
    antiGoodhart: {
      zh: "采用反向对数尺度捕捉高压主变、变电站与并网审批约束；电网排队拉长时分值即时下调。",
      en: "Inverse-log10 scale directly reflects substation, transformer, and grid-interconnection queue bottlenecks.",
    },
  },
];

export const INDICATORS: readonly IndicatorSpec[] = INDICATOR_STRUCTS.map((spec) => {
  const obs = telemetry.indicators[spec.id];
  return {
    ...spec,
    definition: obs.definition,
    current: {
      low: obs.low,
      point: obs.point,
      high: obs.high,
      provenance: obs.provenance as DataProvenance,
      displayValue: obs.displayValue,
      ciDisplay: obs.ciDisplay,
    },
    sourceIds: [...obs.sourceIds],
  };
});

export const BASELINE_RAW: Record<IndicatorId, number> = Object.fromEntries(
  INDICATORS.map((i) => [i.id, i.current.point]),
) as Record<IndicatorId, number>;

export const BASELINE_TELEMETRY: TelemetryFlow = { ...telemetry.baselineTelemetry };

export const METACULUS_REFERENCE = { ...telemetry.metaculusReference };

const BASELINE_EVAL = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
const indById = Object.fromEntries(INDICATORS.map((i) => [i.id, i])) as Record<IndicatorId, IndicatorSpec>;
const top1Rli = indById["I4.1"].current.point;

/**
 * Historical Backtest Matrix (2020-12 -> latest period from telemetry.json).
 * The final full-telemetry snapshot is derived automatically from BASELINE_RAW and BASELINE_TELEMETRY
 * so empirical values live in exactly one place.
 */
export const HISTORICAL_SNAPSHOTS: readonly HistoricalSnapshot[] = [
  ...telemetry.historicalSnapshots.map((snap) => ({
    period: snap.period,
    yearNum: snap.yearNum,
    telemetryPhase: snap.telemetryPhase as "backcast" | "full",
    milestone: snap.milestone,
    values: snap.values as Record<IndicatorId, number | null>,
    telemetry: {
      ...BASELINE_TELEMETRY,
      ...snap.telemetryOverrides,
    },
  })),
  {
    period: telemetry.latestSnapshotMeta.period,
    yearNum: telemetry.latestSnapshotMeta.yearNum,
    telemetryPhase: "full",
    milestone: telemetry.latestSnapshotMeta.milestone,
    values: { ...BASELINE_RAW },
    telemetry: { ...BASELINE_TELEMETRY },
  },
];

export const SCENARIO_PRESETS: readonly ScenarioPreset[] = [
  {
    id: "baseline",
    label: { zh: `${BASELINE_PERIOD} 实证基准`, en: `${BASELINE_PERIOD} Verified Baseline` },
    tagline: { zh: `当前真实遥测锚点（${BASELINE_DATE}）`, en: `Observed anchor (${BASELINE_DATE})` },
    knobs: { k1: 0, k2: 0, k3: 0, k4: 0 },
    narrative: {
      zh: `软件推理与单次算力已处高位，但开放数学发现（${indById["I1.2"].current.displayValue.zh}）、推理栈底板（${indById["I2.2"].current.displayValue.zh}）、RLI 验收（${top1Rli.toFixed(1)}%）与具身工业平价（${indById["I5.2"].current.displayValue.zh}）共同将全局 CES 水位约束在 ${BASELINE_EVAL.sGlobal.toFixed(1)}，较 6 项连续缩放骨干低 ${BASELINE_EVAL.frictionPenalty.toFixed(1)} 分。`,
      en: `Scaling & closed reasoning score high, while open discovery (${indById["I1.2"].current.displayValue.en}), serving-stack floor (${indById["I2.2"].current.displayValue.en}), RLI (${top1Rli.toFixed(1)}%), and factory robotics (${indById["I5.2"].current.displayValue.en}) constrain global CES to ${BASELINE_EVAL.sGlobal.toFixed(1)} — ${BASELINE_EVAL.frictionPenalty.toFixed(1)} pts below the scaling backbone.`,
    },
  },
  {
    id: "software_takeoff",
    label: { zh: "软件单极起飞 · 物理锁死", en: "Software Takeoff · Physical Wall" },
    tagline: { zh: "C3 递归点火但电网/具身滞后", en: "C3 RSI ignition hits grid/robotics wall" },
    knobs: { k1: 1.5, k2: 0.3, k3: 0.4, k4: -0.2 },
    narrative: {
      zh: "算法与开放验证突破推动研发倍增器跨越 5×（G_AI = 1.72 > 1.0），认知轨进入 C3 超临界递归研发；但具身产线与并网交付受物理周期约束停留在 P1，双轨剪刀差显著拉大，瓶颈权重集中转向物理轨。",
      en: "Algorithmic & verification breakthroughs push R&D speedup past 5× (G_AI = 1.72 > 1.0) into C3 cognitive takeoff, while robotics & grid latency hold the physical track in P1 — shifting marginal leverage heavily onto physical bottlenecks.",
    },
  },
  {
    id: "broad_singularity",
    label: { zh: "全栈协同 · 具身经济奇点", en: "Broad Co-Evolution · Singularity" },
    tagline: { zh: "C3 · P3 跨轨同步突破", en: "Synchronized C3 · P3 takeoff" },
    knobs: { k1: 1.8, k2: 1.7, k3: 1.8, k4: 1.9 },
    narrative: {
      zh: "认知研发闭环、百万台级有效工厂人形部署、35+ GW/年新增电力与自给自足的商业现金流（κ_rev > 1.0×）同步到位，短板折减收敛，系统跨入 C3 · P3 全栈奇点相态。",
      en: "Autonomous R&D closure, million-unit factory robotics, 35+ GW/yr power additions, and self-funding commercial cashflows (κ_rev > 1.0×) converge into the C3 · P3 full-stack singularity regime.",
    },
  },
  {
    id: "capex_wall",
    label: { zh: "2027 电力与 ROI 消化寒冬", en: "2027 Grid & ROI Digestion Wall" },
    tagline: { zh: "验证放缓 + 资本开支收缩", en: "Verification stall + capex pullback" },
    knobs: { k1: -0.9, k2: -0.7, k3: -0.8, k4: -0.3 },
    narrative: {
      zh: "若缺乏验证器的开放任务拖慢研发对数增速（g_M = 0.12/yr），叠加电网排队与商业营收覆盖率跌破 0.15×，流量回退门槛触发，系统从 C2 · P1 降级回 C1 · P0。",
      en: "If verifier-scarce tasks slow R&D velocity (g_M = 0.12/yr) alongside grid delays and κ_rev < 0.15×, flow demotion gates return the system from C2 · P1 to C1 · P0.",
    },
  },
];

export const MACRO_KNOB_META = [
  {
    key: "k1" as const,
    code: "K1",
    label: { zh: "算法与开放验证突破", en: "Algorithmic & Verification Breakthrough" },
    hintHtml: {
      zh: "联动 ECI、开放数学、METR 视界、研发底板、推理效率与 M<sub>R&amp;D</sub> / g<sub>M</sub>",
      en: "Couples ECI, Open Math, METR Horizon, R&D Floor, inference efficiency &amp; M<sub>R&amp;D</sub> / g<sub>M</sub>",
    },
  },
  {
    key: "k2" as const,
    code: "K2",
    label: { zh: "算力与电网基建扩张", en: "Compute & Power Infrastructure" },
    hintHtml: {
      zh: "联动训练算力、硬件性价比、新增 GW 供电、并网周期与 Capex 基数",
      en: "Couples training FLOP, HW perf/$, net GW power, grid latency &amp; Capex base",
    },
  },
  {
    key: "k3" as const,
    code: "K3",
    label: { zh: "企业工作流吸收与变现", en: "Enterprise & Economic Absorption" },
    hintHtml: {
      zh: "联动 RLI 客户验收率、外部 AI ARR 渗透率与营收覆盖率 κ<sub>rev</sub>",
      en: "Couples RLI acceptance, external AI ARR share &amp; Capex coverage κ<sub>rev</sub>",
    },
  },
  {
    key: "k4" as const,
    code: "K4",
    label: { zh: "具身机器人与工业量产", en: "Embodied Robotics & Factory Scale" },
    hintHtml: {
      zh: "纯物理轨正交旋钮：联动有效工业人形台数 N<sub>ind</sub> 与工厂工时平价 η<sub>emb</sub>",
      en: "Physical-track knob: couples industrial fleet N<sub>ind</sub> &amp; shift parity η<sub>emb</sub>",
    },
  },
];

export const COUNTER_SIGNALS: readonly CounterSignalEntry[] = [
  {
    id: "lifecycle-cost",
    domain: "cog",
    metricBadge: { zh: "0.45× 视界折减", en: "0.45× Horizon Halving" },
    title: {
      zh: "METR 现实生命周期成本悬崖",
      en: "METR Lifecycle-Cost Horizon Cliff",
    },
    detail: {
      zh: `METR 2026-11 实证表明：任务转为 RL 训练环境的现实成本每翻一倍，代理有效时间视界近乎减半（0.41×–0.50×）；${indById["I2.1"].current.displayValue.zh} 点估计对应的 ${indById["I2.1"].current.high}h 上界源于长任务样本右删失。`,
      en: `METR (Nov 2026) finds doubling a task's realism/RL lifecycle cost roughly halves effective horizon (0.41×–0.50×); the ${indById["I2.1"].current.high}h upper CI reflects long-task right-censoring.`,
    },
    sourceIds: [1],
  },
  {
    id: "judge-gap",
    domain: "cog",
    metricBadge: {
      zh: `开放数学 ${indById["I1.2"].current.displayValue.zh}`,
      en: `Open Math ${indById["I1.2"].current.displayValue.en}`,
    },
    title: {
      zh: "不可验证判断鸿沟与开放科学落差",
      en: "Unverifiable Judgment Gap & Open-Math Drop",
    },
    detail: {
      zh: `封闭题库已高度饱和（FrontierMath T1–T4 达 95–100%，ARC-AGI-3 私有集达 72.6%），但在缺乏清晰经验反馈的开放任务上模型裁判存在同级高估，开放 Erdős 问题当前解决率为 ${indById["I1.2"].current.displayValue.zh}。`,
      en: `Closed benchmarks saturated (FrontierMath T1–T4 95–100%, ARC-AGI-3 72.6% private), yet without crisp feedback model judges overrate peer outputs and solve ${indById["I1.2"].current.displayValue.en} of open Erdős problems.`,
    },
    sourceIds: [1, 8, 9],
  },
  {
    id: "jagged-rd",
    domain: "cog",
    metricBadge: {
      zh: `79% vs ${indById["I2.2"].current.point.toFixed(0)}% 锯齿断层`,
      en: `79% vs ${indById["I2.2"].current.point.toFixed(0)}% Jagged Floor`,
    },
    title: {
      zh: "前沿实验室 R&D 仍受人类在环（HITL）约束",
      en: "Frontier AI R&D Remains Human-in-the-Loop",
    },
    detail: {
      zh: `Anthropic 研发提速 ${BASELINE_TELEMETRY.mRd.toFixed(1)}×（METR 审计）与 OpenAI 日均 $2,400/人代理开销证实了人机协同提效，但 Amdahl 纯无人闭环上限为 ${(1 / (1 - BASELINE_TELEMETRY.alphaAuto)).toFixed(2)}×，核心推理与服务栈编码自主率仅 ${indById["I2.2"].current.point.toFixed(0)}%。`,
      en: `METR measures ~${BASELINE_TELEMETRY.mRd.toFixed(1)}× R&D speedup at Anthropic and OpenAI researchers spend $2,400/day on agents, while the pure unsupervised Amdahl ceiling sits at ${(1 / (1 - BASELINE_TELEMETRY.alphaAuto)).toFixed(2)}× and serving-stack autonomy at ${indById["I2.2"].current.point.toFixed(0)}%.`,
    },
    sourceIds: [2, 3, 16],
  },
  {
    id: "rli-rejection",
    domain: "phys",
    metricBadge: { zh: "~59% 未验收 · 中位 9%", en: "~59% Rejected · Median 9%" },
    title: {
      zh: "真实客户交付鸿沟（RLI 长尾分化）",
      en: "Real-Client Delivery Gap (RLI Dispersion)",
    },
    detail: {
      zh: "RLI 榜首一年内从 0.83% 升至 41.25%（Fable 5.2），但第 2–5 名处于 20–23.3% 区间，前 20 模型中位数约 9%，端到端商业项目交付仍存在显著长尾。",
      en: "RLI #1 rose from 0.83% to 41.25% (Fable 5.2), while ranks #2–#5 sit at 20–23.3% and the top-20 median is ~9% — leaving a wide enterprise reliability tail.",
    },
    sourceIds: [10],
  },
  {
    id: "moravec-factory",
    domain: "phys",
    metricBadge: { zh: "工业实干约 10%", en: "~10% Factory Share" },
    title: {
      zh: "人形机器人出货增长与产线平价差距",
      en: "Humanoid Shipment Growth vs. Factory Parity",
    },
    detail: {
      zh: "2026 前三季全球人形出货超 3.8 万台（全年预计 >5 万台），IDC、Counterpoint 与中科院统计显示约 69–80% 流向科研、数据采集与商演，连续重复作业的工业产线占比约 10–13%。",
      en: "Shipments topped 38k through Q3 2026 (>50k FY26e), with IDC, Counterpoint, and CAS reporting 69–80% in demos, education & data rigs vs. ~10–13% in repeatable factory work.",
    },
    sourceIds: [11, 12],
  },
  {
    id: "capex-grid",
    domain: "macro",
    metricBadge: {
      zh: `$${MACRO_CONTEXT.hyperscalerCapexUsdB}B Capex vs $${MACRO_CONTEXT.externalArrUsdB}B ARR`,
      en: `$${MACRO_CONTEXT.hyperscalerCapexUsdB}B Capex vs $${MACRO_CONTEXT.externalArrUsdB}B ARR`,
    },
    title: {
      zh: "资本开支回收周期与 2027–28 电网并网约束",
      en: "Capex Coverage Gap & 2027–28 Grid Queue",
    },
    detail: {
      zh: `2026 全球 AI 投资超 1 万亿美元（北美头部云厂 Capex 约 $${MACRO_CONTEXT.hyperscalerCapexRangeUsdB}B），外部 AI ARR 约 $${MACRO_CONTEXT.externalArrUsdB}B（覆盖率 ${BASELINE_TELEMETRY.kappaRev.toFixed(2)}×）；特高压主变、变电站与 ${indById["I6.2"].current.displayValue.zh}吉瓦园区建设周期构成硬物理约束。`,
      en: `Global AI investment exceeds $1T in 2026 ($${MACRO_CONTEXT.hyperscalerCapexRangeUsdB}B US hyperscaler Capex) against ~$${MACRO_CONTEXT.externalArrUsdB}B external ARR (${BASELINE_TELEMETRY.kappaRev.toFixed(2)}× coverage), alongside transformer supply and ${indById["I6.2"].current.displayValue.en} GW grid build cycles.`,
    },
    sourceIds: [4, 13, 14, 17, 19],
  },
];

export const RETIRED_BENCHMARKS: ReadonlyArray<{
  name: string;
  peak2026: string;
  replacement: LocalizedText;
}> = [
  {
    name: "SWE-bench Verified",
    peak2026: "95.0–96.0%",
    replacement: {
      zh: `替换为 OpenAI 核心推理/服务栈编码底板（I2.2: ${indById["I2.2"].current.displayValue.zh}）+ METR 50% 自主任务视界（I2.1: ${indById["I2.1"].current.displayValue.zh}）`,
      en: `Replaced by OpenAI Serving-Stack R&D Floor (I2.2: ${indById["I2.2"].current.displayValue.en}) + METR 50% Task Horizon (I2.1: ${indById["I2.1"].current.displayValue.en})`,
    },
  },
  {
    name: "FrontierMath Tiers 1–4",
    peak2026: "95.1% (T1–3) / 98–100% (T4)",
    replacement: {
      zh: `替换为无标准答案的 FrontierMath Open / Erdős 开放数学问题（I1.2: ${indById["I1.2"].current.displayValue.zh}）`,
      en: `Replaced by unsolved FrontierMath Open / Erdős Problems (I1.2: ${indById["I1.2"].current.displayValue.en})`,
    },
  },
  {
    name: "ARC-AGI-1 & ARC-AGI-2",
    peak2026: "98.5% / 91.3% (Private)",
    replacement: {
      zh: `纳入 Epoch 跨 40+ 基准综合能力标尺 ECI（I1.1: ${indById["I1.1"].current.point.toFixed(1)}），并以 ARC-AGI-3（私有集 72.6%）作交互参考`,
      en: `Folded into Epoch Capabilities Index ECI (I1.1: ${indById["I1.1"].current.point.toFixed(1)}) with ARC-AGI-3 (72.6% private) as context`,
    },
  },
];

export const SOURCES: readonly SourceEntry[] = telemetry.sources.map((s) => ({
  ...s,
}));

export const SCORE_LOG: readonly ScoreLogEntry[] = telemetry.scoreLog.map((entry) => ({
  ...entry,
}));
