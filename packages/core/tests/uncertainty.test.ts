import { describe, expect, it } from "vitest";
import {
  applyMeasures,
  assess,
  chainIssues,
  checkpointAdvice,
  checkpointOverhead,
  defaultCoreModel,
  defaultRobustMargin,
  defaultSpreads,
  necessity,
  propagateUncertainty,
  robustMarginOf,
  sweetSpots,
  tenThousandCardScenario,
  topologyScenario,
  verify,
  wilson,
} from "../src/index";

describe("Wilson 区间", () => {
  it("与教科书数值一致，边界处不出界", () => {
    // 100 次里 80 次：0.7112 – 0.8667
    const [low, high] = wilson(0.8, 100);
    expect(low).toBeCloseTo(0.7112, 3);
    expect(high).toBeCloseTo(0.8667, 3);
    expect(wilson(1, 50)[1]).toBe(1);
    expect(wilson(1, 50)[0]).toBeGreaterThan(0.9);
    expect(wilson(0, 50)[0]).toBe(0);
    expect(wilson(0, 50)[1]).toBeLessThan(0.1);
    // 样本越多区间越窄
    const narrow = wilson(0.8, 10000);
    expect(narrow[1] - narrow[0]).toBeLessThan(high - low);
  });
});

describe("输入不确定性传播", () => {
  const model = defaultCoreModel(),
    result = propagateUncertainty(model, { samples: 600, seed: 7 });

  it("输入取原值时与解析评估一致，分位数有序", () => {
    const design = assess(model).system.availability,
      baseline = assess(model, applyMeasures(model, new Set())).system
        .availability;
    expect(result.design.nominal).toBeCloseTo(design, 12);
    expect(result.baseline.nominal).toBeCloseTo(baseline, 12);
    for (const band of [result.design, result.baseline]) {
      expect(band.p05).toBeLessThanOrEqual(band.p50);
      expect(band.p50).toBeLessThanOrEqual(band.p95);
      expect(band.p05).toBeLessThan(band.nominal);
      expect(band.p95).toBeGreaterThan(band.nominal);
    }
    expect(result.passInterval[0]).toBeLessThanOrEqual(result.passProbability);
    expect(result.passInterval[1]).toBeGreaterThanOrEqual(
      result.passProbability,
    );
    expect(result.inputs).toBeGreaterThan(20);
  });

  it("同一个种子结果相同，不改动传入的模型", () => {
    const before = JSON.stringify(model),
      again = propagateUncertainty(model, { samples: 600, seed: 7 });
    expect(again.design).toEqual(result.design);
    expect(again.drivers).toEqual(result.drivers);
    expect(JSON.stringify(model)).toBe(before);
    expect(
      propagateUncertainty(model, { samples: 600, seed: 8 }).design.p05,
    ).not.toBe(result.design.p05);
  });

  it("逐项影响从大到小排列，各来源类型的占比合计为 1", () => {
    const widths = result.drivers.map((d) => d.high - d.low);
    expect(widths).toEqual([...widths].sort((a, b) => b - a));
    for (const driver of result.drivers) {
      expect(driver.low).toBeLessThanOrEqual(result.design.nominal + 1e-12);
      expect(driver.high).toBeGreaterThanOrEqual(result.design.nominal - 1e-12);
      expect(driver.spread).toBe(defaultSpreads[driver.kind]);
    }
    expect(result.byKind.reduce((sum, k) => sum + k.share, 0)).toBeCloseTo(
      1,
      9,
    );
  });

  it("浮动幅度为 0 时没有波动；幅度越大区间越宽", () => {
    const zero = Object.fromEntries(
        Object.keys(defaultSpreads).map((kind) => [kind, 0]),
      ),
      fixed = propagateUncertainty(model, {
        samples: 200,
        seed: 1,
        spreads: zero,
      }),
      wide = propagateUncertainty(model, {
        samples: 600,
        seed: 7,
        spreads: Object.fromEntries(
          Object.entries(defaultSpreads).map(([kind, s]) => [kind, s * 2]),
        ),
      });
    expect(fixed.design.p05).toBeCloseTo(fixed.design.nominal, 12);
    expect(fixed.design.p95).toBeCloseTo(fixed.design.nominal, 12);
    expect(wide.design.p95 - wide.design.p05).toBeGreaterThan(
      result.design.p95 - result.design.p05,
    );
  });

  it("把来源改成实测，区间收窄", () => {
    const measured = structuredClone(model);
    for (const key of Object.keys(measured.origins ?? {}))
      measured.origins![key] = { ...measured.origins![key], kind: "measured" };
    const tight = propagateUncertainty(measured, { samples: 600, seed: 7 });
    expect(tight.design.p95 - tight.design.p05).toBeLessThan(
      (result.design.p95 - result.design.p05) / 2,
    );
  });
});

describe("稳健余量", () => {
  it("默认值是允许损失的 20%，不超过 1 个百分点", () => {
    expect(defaultRobustMargin(0.95)).toBeCloseTo(0.01, 12);
    expect(defaultRobustMargin(0.9)).toBeCloseTo(0.01, 12);
    expect(defaultRobustMargin(0.985)).toBeCloseTo(0.003, 12);
    expect(defaultRobustMargin(0.999)).toBeCloseTo(0.0002, 12);
  });

  it("手动设定优先；否则取默认值、窗口波动、输入不确定性三者中最大的", () => {
    const model = defaultCoreModel();
    expect(robustMarginOf(model, null)).toMatchObject({
      margin: 0.01,
      source: "default",
    });
    const verification = {
      design: { robustMargin: 0.02 },
      uncertainty: { design: { nominal: 0.96, p05: 0.955 } },
    };
    expect(robustMarginOf(model, verification)).toMatchObject({
      margin: 0.02,
      source: "window",
      window: 0.02,
    });
    expect(
      robustMarginOf(model, {
        design: { robustMargin: 0.001 },
        uncertainty: { design: { nominal: 0.96, p05: 0.93 } },
      }),
    ).toMatchObject({ source: "inputs" });
    model.scenario.robustMargin = 0.004;
    expect(robustMarginOf(model, verification)).toMatchObject({
      margin: 0.004,
      source: "custom",
    });
  });

  it("“哪些必须做”和“设计甜点”用同一个余量时结论一致", () => {
    const model = tenThousandCardScenario(),
      margin = robustMarginOf(model, null).margin,
      ids = model.measures.filter((m) => m.enabled).map((m) => m.id),
      need = new Map(necessity(model, ids, margin).map((n) => [n.id, n])),
      spots = sweetSpots(model, margin);
    // 单独去掉仍留有稳健余量的措施，甜点也应当在“不改”的位置
    for (const spot of spots)
      if (need.get(spot.id)!.reason === "margin")
        expect(spot.sweetDegree, spot.id).toBe(0);
  });

  it("参数推到极限反而略降时，不说成“做到极限也不够”", () => {
    const model = defaultCoreModel(),
      spot = sweetSpots(model, 0.01).find((s) => s.id === "fast-recover")!;
    expect(spot.position).not.toBe("unreachable");
    expect(spot.floorDegree).toBe(0);
  });
});

describe("检查点间隔对照", () => {
  it("反推出的间隔和保存耗时与公共开销、回滚重算对得上", () => {
    const model = tenThousandCardScenario(),
      parameters = applyMeasures(model, new Set()),
      advice = checkpointAdvice(model, parameters)!;
    // 万卡场景给定：10 分钟保存一次，每次 4 秒
    expect(advice.intervalHours * 3600).toBeCloseTo(600, 0);
    expect(advice.saveHours * 3600).toBeCloseTo(4, 1);
    expect(
      advice.saveHours / (advice.intervalHours + advice.saveHours),
    ).toBeCloseTo(checkpointOverhead(parameters), 9);
    // Young/Daly：最优间隔 = √(2 × 保存耗时 ÷ 回滚事件率)
    expect(advice.optimumHours).toBeCloseTo(
      Math.sqrt((2 * advice.saveHours) / advice.rollbackRate),
      9,
    );
    expect(advice.optimumCost).toBeLessThanOrEqual(advice.currentCost + 1e-12);
  });
});

describe("恢复链兜底检查", () => {
  it("三套场景的恢复链都有兜底", () => {
    for (const model of [
      defaultCoreModel(),
      tenThousandCardScenario(),
      topologyScenario(),
    ])
      for (const parameters of [
        applyMeasures(model),
        applyMeasures(model, new Set()),
      ])
        expect(chainIssues(parameters.modes)).toEqual([]);
  });

  it("最后一级成功率不到 100% 时指出来，并进入验证的判定", () => {
    const model = defaultCoreModel(),
      mode = model.modes.find((m) => m.fit > 0 && m.ladder.manual)!;
    mode.ladder.manual!.success = 0.9;
    const issues = chainIssues(applyMeasures(model).modes);
    expect(issues).toContainEqual(
      expect.objectContaining({ modeId: mode.id, kind: "forced" }),
    );
    const check = verify(model, { trials: 200, seed: 3 }).checks.find(
      (c) => c.id === "recovery-chain",
    );
    expect(check?.state).toBe("warn");
  });
});

describe("仿真与解析的一致性", () => {
  it.each([
    ["默认 50 万卡", defaultCoreModel],
    ["1 万卡", tenThousandCardScenario],
    ["组网口径", () => topologyScenario()],
  ] as const)(
    "%s：现状和改进后的仿真均值都在 3 个标准误之内",
    (_name, build) => {
      const model = build(),
        result = verify(model, { trials: 3000, seed: 20261126 }),
        check = result.checks.find((c) => c.id === "consistency")!;
      expect(check.state).toBe("pass");
      for (const [sim, analytic] of [
        [result.baseline, result.analytic.baseline],
        [result.design, result.analytic.design],
      ] as const)
        expect(Math.abs(sim.mean - analytic)).toBeLessThanOrEqual(
          3 * Math.max(sim.standardError, 1e-6 / 3),
        );
      // 窗口达标比例带 Wilson 区间
      expect(result.design.passInterval![0]).toBeLessThanOrEqual(
        result.design.passRatio,
      );
      expect(result.design.passInterval![1]).toBeGreaterThanOrEqual(
        result.design.passRatio,
      );
      // 直方图左侧那根长尾柱里只有没达标的窗口
      const failed = Math.round((1 - result.design.passRatio) * 3000);
      expect(result.design.histogramTail).toBeLessThanOrEqual(failed);
      // 验证结果带输入不确定性
      expect(result.uncertainty!.design.nominal).toBeCloseTo(
        result.analytic.design,
        12,
      );
    },
  );

  it("组网口径：仿真的单次损失只算打断任务的部分，与解析同一口径", () => {
    const model = topologyScenario(),
      analytic = assess(model).system.mttrHours;
    let total = 0;
    const seeds = [1, 2, 3, 4];
    for (const seed of seeds)
      total += verify(model, { trials: 3000, seed }).design.mttrHours;
    expect(total / seeds.length / analytic).toBeGreaterThan(0.8);
    expect(total / seeds.length / analytic).toBeLessThan(1.25);
  });
});
