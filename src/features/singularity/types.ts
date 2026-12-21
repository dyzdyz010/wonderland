import type { Locale } from "../../i18n/config";

export type LocalizedText = Record<Locale, string>;

export type TrackId = "cog" | "phys";
export type PillarId = "P1" | "P2" | "P3" | "P4" | "P5" | "P6";
export type IndicatorId =
  | "I1.1"
  | "I1.2"
  | "I2.1"
  | "I2.2"
  | "I3.1"
  | "I3.2"
  | "I4.1"
  | "I4.2"
  | "I5.1"
  | "I5.2"
  | "I6.1"
  | "I6.2";

export type TransformMode = "linear" | "log10" | "inv-log10";
export type DataProvenance = "M" | "I" | "E"; // Measured, Imputed/Interpolated, Estimated composite

export type CognitiveRegime = "C0" | "C1" | "C2" | "C3";
export type PhysicalRegime = "P0" | "P1" | "P2" | "P3";

export interface ElasticityConfig {
  id: "arithmetic" | "mild" | "default" | "severe";
  label: LocalizedText;
  shortLabel: LocalizedText;
  description: LocalizedText;
  pIntra: number;
  pTrack: number;
  pGlobal: number;
  eps: number;
}

export interface SourceEntry {
  id: number;
  title: string;
  publisher: string;
  date: string;
  url: string;
  note: LocalizedText;
}

export interface IndicatorSpec {
  id: IndicatorId;
  pillar: PillarId;
  track: TrackId;
  weightInPillar: number;
  backbone: boolean;
  role: "accelerator" | "bottleneck";
  transform: TransformMode;
  a0: number;
  a100: number;
  minBound: number;
  maxBound: number;
  rightCensored?: boolean;
  unit: LocalizedText;
  name: LocalizedText;
  shortName: LocalizedText;
  compactAxisLabel: LocalizedText;
  definition: LocalizedText;
  antiGoodhart: LocalizedText;
  current: {
    low: number; // worse-score bound (for inv-log10, numerically larger latency)
    point: number;
    high: number; // better-score bound (for inv-log10, numerically smaller latency)
    provenance: DataProvenance;
    displayValue: LocalizedText;
    ciDisplay: string;
  };
  sourceIds: number[];
}

export interface PillarSpec {
  id: PillarId;
  track: TrackId;
  weightInTrack: number;
  name: LocalizedText;
  shortName: LocalizedText;
  summary: LocalizedText;
}

export interface TelemetryFlow {
  mRd: number; // AI R&D productivity multiplier (e.g. 1.90)
  mRdLow: number;
  mRdHigh: number;
  gM: number; // d ln(M_R&D)/dt per year (e.g. 0.34)
  gExog: number; // exogenous compute+human growth rate per year (e.g. 1.04)
  gDrag: number; // idea-depletion / scaling drag per year (e.g. 1.00)
  gDragLow: number;
  gDragHigh: number;
  alphaAuto: number; // pure unsupervised R&D automatable share (e.g. 0.296)
  kappaRev: number; // AI revenue / capex coverage ratio (e.g. 0.28)
  vSwPtsYr: number; // matched-coverage cognitive velocity pts/yr
  vPhysPtsYr: number; // matched-coverage physical velocity pts/yr
}

export interface HistoricalSnapshot {
  period: string;
  yearNum: number;
  telemetryPhase: "backcast" | "full";
  milestone?: LocalizedText;
  values: Record<IndicatorId, number | null>;
  telemetry: TelemetryFlow;
}

export interface ScoreLogEntry {
  date: string; // YYYY-MM-DD
  sGlobal: number;
  sCog: number;
  sPhys: number;
  changed?: boolean;
  note: LocalizedText;
}

export interface MacroKnobs {
  k1: number; // Algorithmic & Verification Breakthrough [-2, 2]
  k2: number; // Compute & Power Infrastructure [-2, 2]
  k3: number; // Enterprise & Economic Absorption [-2, 2]
  k4: number; // Embodied Robotics & Sim-to-Real [-2, 2]
}

export interface ScenarioPreset {
  id: "baseline" | "software_takeoff" | "broad_singularity" | "capex_wall";
  label: LocalizedText;
  tagline: LocalizedText;
  knobs: MacroKnobs;
  narrative: LocalizedText;
}

export interface CounterSignalEntry {
  id: string;
  domain: TrackId | "macro";
  metricBadge: LocalizedText;
  title: LocalizedText;
  detail: LocalizedText;
  sourceIds: number[];
}

export interface RegimeGateCheck {
  labelHtml: LocalizedText;
  currentText: string;
  targetText: string;
  passed: boolean;
}

export interface TrackBottleneckSummary {
  id: IndicatorId;
  score: number;
  leverage: number;
  isBelowWaterline: boolean;
}

export interface EvaluatedState {
  scores: Record<IndicatorId, number | null>;
  pillars: Record<PillarId, number | null>;
  sCog: number;
  sPhys: number;
  sGlobal: number;
  sCogM1: number;
  sPhysM1: number;
  sGlobalM1: number;
  dragGlobal: number;
  dragCog: number;
  dragPhys: number;
  bifurcationGap: number; // sCog - sPhys
  backboneCog: number;
  backbonePhys: number;
  backboneGlobal: number;
  frictionPenalty: number; // backboneGlobal - sGlobal
  coverageCount: number;
  totalIndicators: number;
  gradients: Record<IndicatorId, number>;
  leverageShares: Record<IndicatorId, number>; // percentage 0..100 summing to 100
  maxMinLeverageRatio: number;
  topBottlenecks: {
    cog: TrackBottleneckSummary;
    phys: TrackBottleneckSummary;
  };
}

export interface EvaluatedDynamics {
  thetaRsi: number; // 0..100%
  gAi: number; // supercritical takeoff gain (crosses 1.0)
  gAiLow: number;
  gAiHigh: number;
  amdahlUnsupCeiling: number; // 1 / (1 - alphaAuto)
  hitlExcess: number; // mRd - amdahlUnsupCeiling
  mRd: number;
  gM: number;
  kappaRev: number;
  vSwPtsYr: number;
}

export interface RegimeClassification {
  cog: CognitiveRegime;
  phys: PhysicalRegime;
  code: string;
  cogIsTerminal: boolean;
  physIsTerminal: boolean;
  cogGateTitle: LocalizedText;
  physGateTitle: LocalizedText;
  cogGatesNext: RegimeGateCheck[];
  physGatesNext: RegimeGateCheck[];
  cogHysteresisHtml: LocalizedText;
  physHysteresisHtml: LocalizedText;
}

export interface QmcInterval {
  p05: number;
  median: number;
  p95: number;
}

export interface QmcSummary {
  sCog: QmcInterval;
  sPhys: QmcInterval;
  sGlobal: QmcInterval;
  dragGlobal: QmcInterval;
  pillars: Record<PillarId, QmcInterval>;
  indicators: Record<IndicatorId, QmcInterval>;
  samples: number;
}
