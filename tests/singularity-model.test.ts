import { describe, expect, test } from "bun:test";
import telemetry from "../src/features/singularity/telemetry.json";
import {
  BASELINE_DATE,
  BASELINE_PERIOD,
  BASELINE_RAW,
  BASELINE_TELEMETRY,
  ELASTICITY_PRESETS,
  HISTORICAL_SNAPSHOTS,
  INDICATORS,
  PILLARS,
  SCENARIO_PRESETS,
  SCORE_LOG,
  SOURCES,
} from "../src/features/singularity/data";
import {
  applyMacroKnobs,
  classify2DRegime,
  computeHistorySeries,
  DEFAULT_ELASTICITY,
  evaluateDynamics,
  evaluateSnapshot,
  normalizeIndicator,
  runHaltonQMC,
  shiftedCes,
} from "../src/features/singularity/model";

describe("Singularity Telemetry Data Schema", () => {
  test("telemetry.json passes date, indicator bounds, source references, and snapshot alignment", () => {
    expect(BASELINE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(BASELINE_PERIOD).toBe(BASELINE_DATE.slice(0, 7));
    expect(INDICATORS.length).toBe(12);

    const sourceIds = new Set(SOURCES.map((s) => s.id));
    expect(sourceIds.size).toBe(SOURCES.length);

    for (const ind of INDICATORS) {
      const { low, point, high } = ind.current;
      expect(Number.isFinite(low) && Number.isFinite(point) && Number.isFinite(high)).toBe(true);
      if (ind.transform === "inv-log10") {
        // For inverse-latency metrics, low is numerically larger (worse score) than high.
        expect(low).toBeGreaterThanOrEqual(point);
        expect(point).toBeGreaterThanOrEqual(high);
      } else {
        expect(low).toBeLessThanOrEqual(point);
        expect(point).toBeLessThanOrEqual(high);
      }
      expect(ind.sourceIds.length).toBeGreaterThan(0);
      for (const sid of ind.sourceIds) {
        expect(sourceIds.has(sid)).toBe(true);
      }
    }

    const latest = HISTORICAL_SNAPSHOTS[HISTORICAL_SNAPSHOTS.length - 1];
    expect(latest.period).toBe(BASELINE_PERIOD);
    expect(latest.telemetryPhase).toBe("full");
    expect(telemetry.historicalSnapshots.length).toBeGreaterThanOrEqual(5);
  });

  test("scoreLog is chronological, bounded [0,100], and latest entry matches live baseline scores", () => {
    expect(SCORE_LOG.length).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < SCORE_LOG.length; i++) {
      const e = SCORE_LOG[i];
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.sGlobal).toBeGreaterThanOrEqual(0);
      expect(e.sGlobal).toBeLessThanOrEqual(100);
      expect(e.sCog).toBeGreaterThanOrEqual(0);
      expect(e.sCog).toBeLessThanOrEqual(100);
      expect(e.sPhys).toBeGreaterThanOrEqual(0);
      expect(e.sPhys).toBeLessThanOrEqual(100);
      if (i > 0) {
        expect(e.date > SCORE_LOG[i - 1].date).toBe(true);
      }
    }

    const last = SCORE_LOG[SCORE_LOG.length - 1];
    const base = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    expect(last.date).toBe(BASELINE_DATE);
    expect(Math.abs(last.sGlobal - base.sGlobal)).toBeLessThan(0.05);
    expect(Math.abs(last.sCog - base.sCog)).toBeLessThan(0.05);
    expect(Math.abs(last.sPhys - base.sPhys)).toBeLessThan(0.05);
  });
});

describe("Singularity Dashboard Quantitative Engine", () => {
  test("Shifted CES satisfies idempotency, monotonicity, and geometric limit", () => {
    for (const c of [0, 25, 50, 100]) {
      for (const p of [-2, -1, -0.4, 0, 1]) {
        const res = shiftedCes(
          [
            { value: c, weight: 0.3 },
            { value: c, weight: 0.7 },
          ],
          p,
          10.0,
        );
        expect(res).not.toBeNull();
        expect(Math.abs((res as number) - c)).toBeLessThan(1e-9);
      }
    }
    const g0 = shiftedCes(
      [
        { value: 20, weight: 0.5 },
        { value: 80, weight: 0.5 },
      ],
      0,
      10,
    )!;
    const gNear = shiftedCes(
      [
        { value: 20, weight: 0.5 },
        { value: 80, weight: 0.5 },
      ],
      1e-6,
      10,
    )!;
    expect(Math.abs(g0 - gNear)).toBeLessThan(1e-4);
  });

  test("3-level strictly decreasing elasticity does NOT algebraically collapse", () => {
    const state = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    const flatHarmonic = shiftedCes(
      PILLARS.map((p) => ({
        value: state.pillars[p.id],
        weight: 0.5 * p.weightInTrack,
      })),
      -1.0,
      10.0,
    )!;
    expect(Math.abs(state.sGlobal - flatHarmonic)).toBeGreaterThan(0.1);
  });

  test("Analytical gradients match finite differences and satisfy leverage caps (<6x, max share <20%)", () => {
    const base = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    expect(base.maxMinLeverageRatio).toBeLessThan(6.0);

    let totalShare = 0;
    for (const ind of INDICATORS) {
      const grad = base.gradients[ind.id];
      expect(grad).toBeGreaterThan(0);
      expect(base.leverageShares[ind.id]).toBeLessThan(20.0);
      totalShare += base.leverageShares[ind.id];
    }
    expect(Math.abs(totalShare - 100)).toBeLessThan(1e-6);

    const epsVal = 1e-4;
    const bumped = { ...BASELINE_RAW, "I1.2": BASELINE_RAW["I1.2"] + epsVal };
    const bumpedEval = evaluateSnapshot(bumped, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    const dxScore = (100 * epsVal) / (60 - 0);
    const fdGrad = (bumpedEval.sGlobal - base.sGlobal) / dxScore;
    expect(Math.abs(fdGrad - base.gradients["I1.2"])).toBeLessThan(1e-4);
  });

  test("Pareto Monotonicity: +1,000 real factory humanoids strictly increases index", () => {
    const base = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    const moreRobots = { ...BASELINE_RAW, "I5.1": BASELINE_RAW["I5.1"] + 1000 };
    const next = evaluateSnapshot(moreRobots, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    expect(next.pillars["P5"]!).toBeGreaterThan(base.pillars["P5"]!);
    expect(next.sPhys).toBeGreaterThan(base.sPhys);
    expect(next.sGlobal).toBeGreaterThan(base.sGlobal);
  });

  test("Deadlock-free RSI Dynamics: theta_RSI, G_AI matches closed form, CI brackets point, and drops to 0 on stall", () => {
    const baseDyn = evaluateDynamics(BASELINE_TELEMETRY);
    const expectedThetaRsi =
      (100 * BASELINE_TELEMETRY.gM) / (BASELINE_TELEMETRY.gM + BASELINE_TELEMETRY.gExog);
    const expectedGAi = BASELINE_TELEMETRY.gM / BASELINE_TELEMETRY.gDrag;
    const expectedAmdahl = 1 / Math.max(0.05, 1 - BASELINE_TELEMETRY.alphaAuto);

    expect(baseDyn.thetaRsi).toBeCloseTo(expectedThetaRsi, 6);
    expect(baseDyn.gAi).toBeCloseTo(expectedGAi, 6);
    expect(baseDyn.gAiLow).toBeLessThan(baseDyn.gAi);
    expect(baseDyn.gAi).toBeLessThan(baseDyn.gAiHigh);
    expect(baseDyn.amdahlUnsupCeiling).toBeCloseTo(expectedAmdahl, 6);

    for (const preset of SCENARIO_PRESETS) {
      const { telemetry: scenTel } = applyMacroKnobs(
        BASELINE_RAW,
        BASELINE_TELEMETRY,
        INDICATORS,
        preset.knobs,
      );
      const dyn = evaluateDynamics(scenTel);
      expect(dyn.gAiLow).toBeLessThan(dyn.gAi);
      expect(dyn.gAi).toBeLessThan(dyn.gAiHigh);
    }

    const stallDyn = evaluateDynamics({ ...BASELINE_TELEMETRY, mRd: 20.0, gM: 0.0 });
    expect(stallDyn.gAi).toBe(0);
    expect(stallDyn.thetaRsi).toBe(0);
  });

  test("Right-censored Halton QMC outputs exact pillar & indicator 90% CIs responsive to intra-pillar elasticity", () => {
    const base = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    const t0 = performance.now();
    const qmcDefault = runHaltonQMC(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY, 2048);
    const elapsedMs = performance.now() - t0;

    expect(qmcDefault.sGlobal.p05).toBeLessThan(qmcDefault.sGlobal.median);
    expect(qmcDefault.sGlobal.median).toBeLessThan(qmcDefault.sGlobal.p95);
    expect(Math.abs(qmcDefault.sGlobal.median - base.sGlobal)).toBeLessThan(0.8);
    expect(elapsedMs).toBeLessThan(200);

    for (const p of PILLARS) {
      const pi = qmcDefault.pillars[p.id];
      expect(pi.p05).toBeLessThan(pi.median);
      expect(pi.median).toBeLessThan(pi.p95);
    }
    for (const ind of INDICATORS) {
      const ii = qmcDefault.indicators[ind.id];
      expect(ii.p05).toBeLessThanOrEqual(ii.median);
      expect(ii.median).toBeLessThanOrEqual(ii.p95);
    }

    const qmcSevere = runHaltonQMC(BASELINE_RAW, INDICATORS, PILLARS, ELASTICITY_PRESETS[3], 2048);
    const qmcArith = runHaltonQMC(BASELINE_RAW, INDICATORS, PILLARS, ELASTICITY_PRESETS[0], 2048);
    expect(qmcSevere.pillars.P1.median).toBeLessThan(qmcDefault.pillars.P1.median);
    expect(qmcDefault.pillars.P1.median).toBeLessThan(qmcArith.pillars.P1.median);
  });

  test("Dynamic per-track bottleneck picker selects true track argmin and shifts when resolved", () => {
    const base = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    const pickExpected = (track: "cog" | "phys") => {
      const items = INDICATORS.filter((i) => i.track === track).map((i) => ({
        id: i.id,
        score: base.scores[i.id]!,
        leverage: base.leverageShares[i.id],
        isBelow: base.scores[i.id]! < base.sGlobal,
      }));
      const below = items.filter((c) => c.isBelow);
      const pool = below.length > 0 ? below : items;
      pool.sort((a, b) => (Math.abs(b.leverage - a.leverage) > 1e-6 ? b.leverage - a.leverage : a.score - b.score));
      return pool[0];
    };

    expect(base.topBottlenecks.cog.id).toBe(pickExpected("cog").id);
    expect(base.topBottlenecks.cog.isBelowWaterline).toBe(
      base.topBottlenecks.cog.score < base.sGlobal,
    );
    expect(base.topBottlenecks.phys.id).toBe(pickExpected("phys").id);
    expect(base.topBottlenecks.phys.isBelowWaterline).toBe(
      base.topBottlenecks.phys.score < base.sGlobal,
    );

    // Software takeoff lifts all cognitive staves above global waterline
    const swPreset = SCENARIO_PRESETS.find((p) => p.id === "software_takeoff")!;
    const swRaw = applyMacroKnobs(BASELINE_RAW, BASELINE_TELEMETRY, INDICATORS, swPreset.knobs).raw;
    const swState = evaluateSnapshot(swRaw, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    expect(swState.topBottlenecks.cog.isBelowWaterline).toBe(false);
    expect(swState.topBottlenecks.phys.isBelowWaterline).toBe(true);

    // Robotics surge (K4 = +2.0) lifts embodied robotics and shifts the physical bottleneck
    const initPhysId = base.topBottlenecks.phys.id;
    const roboRaw = applyMacroKnobs(BASELINE_RAW, BASELINE_TELEMETRY, INDICATORS, {
      k1: 0,
      k2: 0,
      k3: 0,
      k4: 2.0,
    }).raw;
    const roboState = evaluateSnapshot(roboRaw, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    expect(roboState.topBottlenecks.phys.id).not.toBe(initPhysId);
  });

  test("4 Orthogonal Macro Knobs are strictly monotonic across 41-point grid [-2, +2]", () => {
    const keys = ["k1", "k2", "k3", "k4"] as const;
    for (const key of keys) {
      let prev = -Infinity;
      for (let i = 0; i <= 40; i++) {
        const val = -2 + i * 0.1;
        const knobs = { k1: 0, k2: 0, k3: 0, k4: 0, [key]: val };
        const { raw } = applyMacroKnobs(BASELINE_RAW, BASELINE_TELEMETRY, INDICATORS, knobs);
        const ev = evaluateSnapshot(raw, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
        expect(ev.sGlobal).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = ev.sGlobal;
      }
    }
  });

  test("Chain-Linked Historical Backtest uses standardized YYYY-MM intervals and stays monotonic", () => {
    const series = computeHistorySeries(HISTORICAL_SNAPSHOTS, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    expect(series.length).toBe(HISTORICAL_SNAPSHOTS.length);

    for (let i = 0; i < series.length; i++) {
      expect(series[i].period).toMatch(/^\d{4}-\d{2}$/);
      if (i > 0) {
        expect(series[i].yearNum - series[i - 1].yearNum).toBeGreaterThanOrEqual(0.95);
        expect(series[i].chainGlobal).toBeGreaterThan(series[i - 1].chainGlobal);
        expect(series[i].state.backboneGlobal).toBeGreaterThan(series[i - 1].state.backboneGlobal);
      }
    }

    // 2020-12 (C0 · P0) gates must point to C1 and P1
    expect(series[0].regime.code).toBe("C0 · P0");
    expect(series[0].regime.cogGateTitle.en).toContain("C1");
    expect(series[0].regime.physGateTitle.en).toContain("P1");

    const base = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    const baseDyn = evaluateDynamics(BASELINE_TELEMETRY);
    const baseRegime = classify2DRegime(base, baseDyn, BASELINE_RAW);
    const latest = series[series.length - 1];
    expect(latest.chainGlobal).toBeCloseTo(latest.state.sGlobal, 6);
    expect(latest.regime.code).toBe(baseRegime.code);
    expect(latest.state.frictionPenalty).toBeGreaterThan(0);
  });

  test("All 4 Scenario Presets produce expected 2D Regimes and state-accurate gate titles/hysteresis", () => {
    const base = evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
    const baseDyn = evaluateDynamics(BASELINE_TELEMETRY);
    const baseRegime = classify2DRegime(base, baseDyn, BASELINE_RAW);

    const expected: Record<
      string,
      { code: string; cogTitleKey: string; physTitleKey: string; cogTerm: boolean; physTerm: boolean }
    > = {
      baseline: {
        code: baseRegime.code,
        cogTitleKey: baseRegime.cogIsTerminal ? baseRegime.cog : `C${Number(baseRegime.cog[1]) + 1}`,
        physTitleKey: baseRegime.physIsTerminal ? baseRegime.phys : `P${Number(baseRegime.phys[1]) + 1}`,
        cogTerm: baseRegime.cogIsTerminal,
        physTerm: baseRegime.physIsTerminal,
      },
      software_takeoff: { code: "C3 · P1", cogTitleKey: "C3", physTitleKey: "P2", cogTerm: true, physTerm: false },
      broad_singularity: { code: "C3 · P3", cogTitleKey: "C3", physTitleKey: "P3", cogTerm: true, physTerm: true },
      capex_wall: { code: "C1 · P0", cogTitleKey: "C2", physTitleKey: "P1", cogTerm: false, physTerm: false },
    };

    for (const preset of SCENARIO_PRESETS) {
      const { raw, telemetry: scenTel } = applyMacroKnobs(
        BASELINE_RAW,
        BASELINE_TELEMETRY,
        INDICATORS,
        preset.knobs,
      );
      const state = evaluateSnapshot(raw, INDICATORS, PILLARS, DEFAULT_ELASTICITY);
      const dyn = evaluateDynamics(scenTel);
      const regime = classify2DRegime(state, dyn, raw);
      const spec = expected[preset.id];
      expect(regime.code).toBe(spec.code);
      expect(regime.cogIsTerminal).toBe(spec.cogTerm);
      expect(regime.physIsTerminal).toBe(spec.physTerm);
      expect(regime.cogGateTitle.zh).toContain(spec.cogTitleKey);
      expect(regime.physGateTitle.zh).toContain(spec.physTitleKey);
    }
  });

  test("Elasticity presets order monotonically: severe <= default <= mild <= arithmetic", () => {
    const scores = Object.fromEntries(
      ELASTICITY_PRESETS.map((p) => [
        p.id,
        evaluateSnapshot(BASELINE_RAW, INDICATORS, PILLARS, p).sGlobal,
      ]),
    );
    expect(scores.severe).toBeLessThan(scores.default);
    expect(scores.default).toBeLessThan(scores.mild);
    expect(scores.mild).toBeLessThan(scores.arithmetic);
  });

  test("Normalization bounds hold for inv-log10 latency (5.0->0, 1.0->100)", () => {
    const i62 = INDICATORS.find((i) => i.id === "I6.2")!;
    expect(normalizeIndicator(5.0, i62)).toBeCloseTo(0, 6);
    expect(normalizeIndicator(1.0, i62)).toBeCloseTo(100, 6);
    expect(normalizeIndicator(2.1, i62)!).toBeGreaterThan(50);
    expect(normalizeIndicator(3.6, i62)!).toBeLessThan(25);
  });
});
