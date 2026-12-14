import { describe, expect, it } from "vitest";
import {
  allocate,
  analyze,
  applyMeasures,
  assess,
  budgetOverhead,
  consequences,
  coreModelSchema,
  coreModelVersion,
  createEvaluator,
  defaultCoreModel,
  diagramSlots,
  doseResponse,
  effectSweep,
  eventPaths,
  gaps,
  ladderOutcomes,
  layerOf,
  layerPotential,
  loadByStage,
  loadPerTenThousand,
  lossPerEvent,
  recoveryTime,
  makeLadder,
  measureLayers,
  minimumDegrees,
  modelHash,
  necessity,
  robustTarget,
  ROBUST_MARGIN,
  parseCoreModel,
  priorityPath,
  recommend,
  recoveryRoute,
  jointSweet,
  shapley,
  shapleyInteractions,
  sweetRoute,
  sweetSpots,
  simulate,
  solveEffect,
  stageLoss,
  targetFromCurve,
  verify,
  type CoreModel,
  type Measure,
} from "../src/index";

const seconds = (value: number) => value / 3600;
const measure = (
  id: string,
  category: Measure["category"],
  modeIds: string[],
  effects: Measure["effects"],
  rest: Partial<Measure> = {},
): Measure => ({
  id,
  name: id,
  category,
  modeIds,
  effects,
  applicability: 1,
  enabled: true,
  hold: false,
  evidence: "assumed",
  rationale: "",
  source: "",
  ...rest,
});

/**
 * 达标的参考方案就是默认场景：漏检后的定期校验已并入“静默故障在线检测”（用户 2026-12-14 确认）。
 */
function metModel() {
  return defaultCoreModel();
}
/** “静默故障在线检测”只做检出率、不含漏检后的定期校验（48 小时 → 12 小时）：方案到不了目标。 */
function withoutLateAudit(): CoreModel {
  const model = defaultCoreModel(),
    detection = model.measures.find((m) => m.id === "sdc-detection")!;
  detection.effects = detection.effects.filter(
    (e) => e.param !== "lateDetectHours",
  );
  return model;
}
/** 默认方案里把静默检出率退回更保守的计划值（80%）：不达标，用来检验“先调参数”的推荐。 */
function underplanned(): CoreModel {
  const model = metModel(),
    plan = (id: string, value: number) =>
      (model.measures.find((m) => m.id === id)!.effects[0].value = value);
  plan("sdc-detection", 0.8);
  return model;
}
/** 两个模块、数值可手算的小模型。 */
function tiny(): CoreModel {
  return coreModelSchema.parse({
    schemaVersion: coreModelVersion,
    name: "手算样例",
    scenario: {
      cards: 1000,
      hours: 100,
      target: 0.9,
      overhead: 0,
      passRatio: 0.9,
    },
    groups: [{ id: "g", name: "组" }],
    modules: [
      {
        id: "a",
        groupId: "g",
        name: "A",
        unitsPerCard: 2,
        importance: 1,
        complexity: null,
        note: "",
      },
      {
        id: "b",
        groupId: "g",
        name: "B",
        unitsPerCard: 1,
        importance: 0.5,
        complexity: null,
        note: "",
      },
    ],
    modes: [
      // 率 = 50000 FIT × 2 × 1000 / 1e9 = 0.1 次/h；单次损失 0.2 + 0.5 + 0.3 = 1 h → ρ = 0.1
      {
        id: "a1",
        moduleId: "a",
        name: "A1",
        kind: "hard",
        fit: 50000,
        coverage: 1,
        detectHours: 0.2,
        lateDetectHours: 9,
        reworkHours: 0.3,
        ladder: makeLadder({ restart: { success: 1, hours: 0.5 } }),
        impact: 1,
        evidence: "",
      },
      // 率 = 0.05 次/h；单次损失 0.8×0 + 0.2×10 + 1 = 3 h → ρ = 0.15
      {
        id: "b1",
        moduleId: "b",
        name: "B1",
        kind: "sdc",
        fit: 50000,
        coverage: 0.8,
        detectHours: 0,
        lateDetectHours: 10,
        reworkHours: 0,
        ladder: makeLadder({ restart: { success: 1, hours: 1 } }),
        impact: 1,
        evidence: "",
      },
    ],
    measures: [
      measure(
        "m-fit",
        "prevent",
        ["a1"],
        [{ param: "fit", op: "reduce", value: 0.5 }],
      ),
      measure(
        "m-cov",
        "detect",
        ["b1"],
        [{ param: "coverage", op: "set", value: 0.95 }],
        { enabled: false },
      ),
    ],
    allocation: { method: "agree", complexityBasis: "fit", customWeights: {} },
    source: "",
  });
}

describe("评估：串联可修系统的更新报酬模型", () => {
  it("按 A = (1−开销)/(1+ρ) 计算，损失小时合计等于窗口损失", () => {
    const model = tiny(),
      result = assess(model, applyMeasures(model, new Set()));
    expect(result.modules[0].load).toBeCloseTo(0.1, 12);
    expect(result.modules[1].load).toBeCloseTo(0.15, 12);
    expect(result.system.availability).toBeCloseTo(1 / 1.25, 12);
    expect(result.modules[0].availability).toBeCloseTo(1 / 1.1, 12);
    expect(result.modules[0].mtbfHours).toBeCloseTo(10, 12);
    expect(result.modules[1].mttrHours).toBeCloseTo(3, 12);
    expect(result.modules[0].lossHours).toBeCloseTo(8, 12);
    expect(result.modules[1].lossHours).toBeCloseTo(12, 12);
    expect(result.modules[0].events).toBeCloseTo(8, 12);
    // 按周（168 小时）折算的频次和损失
    expect(result.modules[0].eventsPerWeek).toBeCloseTo(8 * 1.68, 12);
    // 故障频次按连续运行一周计，不随停机多少变化
    expect(result.modules[0].ratePerWeek).toBeCloseTo(
      result.modules[0].rate * 168,
      12,
    );
    expect(result.system.runShare).toBeCloseTo(
      1 / (1 + result.system.load),
      12,
    );
    expect(result.modules[1].lossHoursPerWeek).toBeCloseTo(12 * 1.68, 12);
    expect(
      result.modules.reduce((sum, m) => sum + m.lossHours, 0) +
        result.system.overheadLossHours,
    ).toBeCloseTo(result.system.lossHours, 12);
  });
  it("公共开销只在运行时间内计入，仍与总损失闭合", () => {
    const model = tiny();
    model.scenario.overhead = 0.1;
    const result = assess(model, applyMeasures(model, new Set()));
    expect(result.system.availability).toBeCloseTo(0.9 / 1.25, 12);
    expect(result.system.overheadLossHours).toBeCloseTo(8, 12);
    expect(
      result.system.failureLossHours + result.system.overheadLossHours,
    ).toBeCloseTo(100 * (1 - 0.72), 12);
  });
  it("固定数量的部件事件率不随规模变化", () => {
    const model = tiny();
    model.modules[0].scaling = "fixed";
    model.modules[0].unitsPerCard = 2000; // 与 2 件/卡 × 1000 卡相同
    const base = assess(model, applyMeasures(model, new Set()));
    expect(base.modules[0].rate).toBeCloseTo(0.1, 12);
    expect(base.modules[0].fitPerCard).toBeCloseTo(100000, 6);
    model.scenario.cards = 5000;
    const larger = assess(model, applyMeasures(model, new Set()));
    expect(larger.modules[0].rate).toBeCloseTo(0.1, 12);
    expect(larger.modules[1].rate).toBeCloseTo(0.25, 12);
  });
});

describe("恢复阶梯：从小到大逐级尝试", () => {
  const mode = () => ({
    coverage: 0.95,
    detectHours: seconds(10),
    lateDetectHours: seconds(60),
    reworkHours: seconds(150),
    impact: 1,
    ladder: makeLadder({
      replay: { success: 0.8, hours: seconds(5), failHours: seconds(10) },
      process: { success: 0.95, hours: seconds(60), failHours: seconds(120) },
      restart: { success: 0.99, hours: seconds(180), failHours: seconds(180) },
      manual: { success: 1, hours: 2 },
    }),
  });
  it("到达概率逐级衰减，各级期望相加得到单次等效损失", () => {
    const stages = stageLoss(mode()),
      s = (hours: number) => hours * 3600;
    // 检测：0.95×10 + 0.05×60
    expect(s(stages.detect + stages.late)).toBeCloseTo(12.5, 9);
    // 重执行：0.8×5 + 0.2×10；不回滚
    expect(s(stages.levels.replay)).toBeCloseTo(6, 9);
    // 进程重调度：到达 0.2 × (0.95×60 + 0.05×120)
    expect(s(stages.levels.process)).toBeCloseTo(12.6, 9);
    // 检查点全局恢复：到达 0.01 × (0.99×180 + 0.01×180)
    expect(s(stages.levels.restart)).toBeCloseTo(1.8, 9);
    // 人工：到达 0.0001 × 7200
    expect(s(stages.levels.manual)).toBeCloseTo(0.72, 9);
    // 回滚只在需要回滚的级别成功后计：0.2×0.95 + 0.01×0.99 + 0.0001
    expect(s(stages.rework)).toBeCloseTo(150 * (0.19 + 0.0099 + 0.0001), 9);
    expect(s(lossPerEvent(mode()))).toBeCloseTo(63.62, 9);
    expect(ladderOutcomes(mode()).map((o) => o.reach)).toEqual([
      1,
      expect.closeTo(0.2, 12),
      expect.closeTo(0.01, 12),
      expect.closeTo(0.0001, 12),
    ]);
  });
  it("不使用的级别被跳过，最后一级视为必定成功", () => {
    const only = {
      ...mode(),
      ladder: makeLadder({ restart: { success: 0.9, hours: 1, failHours: 5 } }),
    };
    // 只有一级时它就是最后一级：成功率按 1 计，不产生失败耗时
    expect(lossPerEvent(only)).toBeCloseTo(
      seconds(12.5) + 1 + seconds(150),
      12,
    );
    const none = { ...mode(), ladder: makeLadder() };
    expect(lossPerEvent(none)).toBeCloseTo(seconds(12.5), 12);
  });
  it("影响范围只作用在对应级别的耗时上", () => {
    const elastic = {
      ...mode(),
      ladder: makeLadder({
        elastic: {
          success: 0.98,
          hours: seconds(180),
          failHours: seconds(120),
          impact: 0.02,
        },
        restart: { success: 1, hours: seconds(180) },
      }),
    };
    const stages = stageLoss(elastic);
    expect(stages.levels.elastic * 3600).toBeCloseTo(
      0.02 * (0.98 * 180 + 0.02 * 120),
      9,
    );
    expect(stages.levels.restart * 3600).toBeCloseTo(0.02 * 180, 9);
    // 弹性恢复不回滚，只有退回全局恢复的 2% 才回滚
    expect(stages.rework * 3600).toBeCloseTo(0.02 * 150, 9);
  });
  it("恢复链的走向：成功后可以继续下一级，失败后可以直接转人工", () => {
    // 进程重调度成功即恢复，失败走弹性恢复；弹性恢复成功再走 CKPT 回滚，失败转人工；
    // CKPT 回滚失败也转人工。
    const chain = (elastic: number) => ({
      coverage: 0.99,
      detectHours: seconds(10),
      lateDetectHours: seconds(60),
      reworkHours: seconds(60),
      impact: 1,
      ladder: makeLadder({
        process: {
          success: 0.3,
          hours: seconds(240),
          failHours: seconds(240),
          rollback: false,
        },
        elastic: {
          success: elastic,
          hours: seconds(60),
          failHours: seconds(60),
          gate: true,
          then: "next",
          onFail: "manual",
        },
        restart: {
          success: 0.99,
          hours: seconds(300),
          failHours: seconds(300),
        },
        manual: { success: 1, hours: 1 },
      }),
    });
    const outcomes = ladderOutcomes(chain(0.99));
    expect(outcomes.map((o) => [o.level, o.successTo, o.failTo])).toEqual([
      ["process", null, "elastic"],
      ["elastic", "restart", "manual"],
      ["restart", null, "manual"],
      ["manual", null, null],
    ]);
    expect(outcomes.map((o) => o.reach)).toEqual([
      1,
      expect.closeTo(0.7, 12),
      expect.closeTo(0.693, 12),
      // 人工：弹性恢复失败 0.7×0.01，加上 CKPT 回滚失败 0.693×0.01
      expect.closeTo(0.01393, 12),
    ]);
    // 弹性恢复成功后还没恢复完，不在这一级结束
    expect(outcomes[1].resolved).toBe(0);
    expect(outcomes[1].passed).toBeCloseTo(0.693, 12);
    // 10.5 + 240 + 0.7×60 + 0.693×300 + 0.68607×60 + 0.01393×(3600 + 60)
    expect(lossPerEvent(chain(0.99)) * 3600).toBeCloseTo(592.548, 9);
    const stages = stageLoss(chain(0.99));
    expect(stages.levelRework.restart * 3600).toBeCloseTo(0.68607 * 60, 9);
    expect(stages.levelRework.elastic).toBe(0);
    // 弹性恢复不可用但又是必经环节：进程重调度失败后只能转人工，CKPT 回滚走不到
    const without = ladderOutcomes(chain(0));
    expect(without.map((o) => o.reach)).toEqual([
      1,
      expect.closeTo(0.7, 12),
      0,
      expect.closeTo(0.7, 12),
    ]);
    expect(lossPerEvent(chain(0)) * 3600).toBeCloseTo(
      10.5 + 240 + 0.7 * (60 + 3600 + 60),
      9,
    );
    // 不标为必经时，不可用的级别被跳过：进程重调度失败后直接走 CKPT 回滚
    const skipped = chain(0);
    skipped.ladder.elastic.gate = false;
    expect(ladderOutcomes(skipped).map((o) => o.level)).toEqual([
      "process",
      "restart",
      "manual",
    ]);
    expect(lossPerEvent(skipped) * 3600).toBeCloseTo(
      10.5 + 240 + 0.7 * (300 + 0.99 * 60 + 0.01 * 3660),
      9,
    );
    // 路径：各段时间相加是这条路径的损失，概率合计为 1
    const paths = eventPaths(chain(0.99)),
      main = paths.find(
        (p) =>
          p.detected &&
          p.level === "restart" &&
          p.segments.some((x) => x.stage === "process" && !x.ok),
      )!;
    expect(main.probability).toBeCloseTo(0.99 * 0.7 * 0.99 * 0.99, 12);
    expect(main.segments.map((x) => [x.stage, x.ok])).toEqual([
      ["detect", true],
      ["process", false],
      ["elastic", true],
      ["restart", true],
      ["rework", true],
    ]);
    expect(main.lossHours * 3600).toBeCloseTo(10 + 240 + 60 + 300 + 60, 9);
  });
  it("单次恢复时间不乘影响范围：光模块光链路失效现状 13.5 分钟，设计后 2.1 分钟", () => {
    const model = metModel(),
      before = model.modes.find((m) => m.id === "optical-fault")!,
      after = applyMeasures(model).modes.find((m) => m.id === "optical-fault")!;
    // 检测 10 秒 + 进程重调度 30% × 240 秒 + 70% × [CKPT 99% ×（10 + 5 分钟）+ 1% 人工 4 小时]
    expect(recoveryTime(before) * 60).toBeCloseTo(13.48, 2);
    expect(recoveryTime(after) * 60).toBeCloseTo(2.11, 2);
    // 乘影响范围 29.8% 才是折成整集群的等效损失
    expect(lossPerEvent(before)).toBeCloseTo(0.298 * recoveryTime(before), 12);
    expect(lossPerEvent(before) * 60).toBeCloseTo(4.02, 2);
    // 各级另有影响范围时也一并去掉
    const scoped = structuredClone(before);
    scoped.ladder.restart.impact = 0.5;
    expect(recoveryTime(scoped)).toBeCloseTo(recoveryTime(before), 12);
    expect(lossPerEvent(scoped)).toBeLessThan(lossPerEvent(before));
  });
  it("事件路径的概率合计为 1，按概率加权的损失等于单次等效损失", () => {
    for (const m of [mode(), ...metModel().modes]) {
      const paths = eventPaths(m);
      expect(paths.reduce((sum, p) => sum + p.probability, 0)).toBeCloseTo(
        1,
        12,
      );
      expect(
        paths.reduce((sum, p) => sum + p.probability * p.lossHours, 0),
      ).toBeCloseTo(lossPerEvent(m), 12);
    }
  });
});

describe("措施生效规则", () => {
  it("措施按参数生效且与顺序无关；检出率的降低作用在漏检率上", () => {
    const model = tiny();
    model.measures.push(
      measure(
        "x",
        "detect",
        ["b1"],
        [{ param: "coverage", op: "reduce", value: 0.5 }],
      ),
      measure(
        "y",
        "prevent",
        ["a1"],
        [{ param: "fit", op: "set", value: 20000 }],
      ),
    );
    const forward = applyMeasures(model),
      reversed = applyMeasures({
        ...model,
        measures: [...model.measures].reverse(),
      });
    // fit：设为 20000 后再降低 50%；检出率：漏检率 0.2 减半
    expect(forward.modes[0].fit).toBeCloseTo(10000, 9);
    expect(forward.modes[1].coverage).toBeCloseTo(0.9, 12);
    expect(reversed.modes[0].fit).toBeCloseTo(forward.modes[0].fit, 9);
    expect(lossPerEvent(forward.modes[1])).toBeCloseTo(0.1 * 10 + 1, 12);
  });
  it("措施可以启用恢复阶梯里的一级，并不改动原模型", () => {
    const model = tiny();
    model.measures = [
      measure(
        "replay",
        "recover",
        ["a1"],
        [
          { param: "replay.success", op: "set", value: 0.8 },
          { param: "replay.hours", op: "set", value: 0.1 },
          { param: "replay.failHours", op: "set", value: 0.2 },
        ],
      ),
    ];
    const mode = applyMeasures(model).modes[0];
    expect(mode.ladder.replay).toMatchObject({
      success: 0.8,
      hours: 0.1,
      failHours: 0.2,
      rollback: false,
    });
    // 检测 0.2 + 重执行 (0.8×0.1 + 0.2×0.2) + 余下 20% 走全局恢复 0.5 并回滚 0.3
    expect(lossPerEvent(mode)).toBeCloseTo(0.2 + 0.12 + 0.2 * 0.8, 12);
    expect(model.modes[0].ladder.replay.success).toBe(0);
  });
  it("适用比例在现值与目标值之间折算", () => {
    const model = tiny();
    model.measures = [
      measure(
        "half",
        "recover",
        ["a1"],
        [
          { param: "restart.hours", op: "set", value: 0.1 },
          { param: "fit", op: "reduce", value: 0.4 },
          { param: "coverage", op: "set", value: 0.5 },
        ],
        { applicability: 0.5 },
      ),
    ];
    const mode = applyMeasures(model).modes[0];
    expect(mode.ladder.restart.hours).toBeCloseTo(0.5 * 0.5 + 0.5 * 0.1, 12);
    expect(mode.fit).toBeCloseTo(50000 * (1 - 0.5 * 0.4), 9);
    // 目标值比现值差时也照常折算，不会被忽略
    expect(mode.coverage).toBeCloseTo(0.75, 12);
    model.measures[0].applicability = 0;
    expect(applyMeasures(model).modes[0]).toEqual(model.modes[0]);
  });
  it("多项“设为”取最好的一项，“增加”逐项累加并受上下限约束", () => {
    const model = tiny();
    model.measures = [
      measure(
        "s1",
        "recover",
        ["b1"],
        [{ param: "restart.hours", op: "set", value: 0.6 }],
      ),
      measure(
        "s2",
        "recover",
        ["b1"],
        [{ param: "restart.hours", op: "set", value: 0.4 }],
      ),
      measure(
        "a1",
        "checkpoint",
        ["b1"],
        [
          { param: "restart.hours", op: "add", value: 0.05 },
          { param: "overhead", op: "add", value: 0.01 },
        ],
      ),
      measure(
        "a2",
        "detect",
        ["b1"],
        [
          { param: "overhead", op: "add", value: 0.02 },
          { param: "coverage", op: "add", value: 0.9 },
        ],
      ),
    ];
    const resolved = applyMeasures(model);
    expect(resolved.modes[1].ladder.restart.hours).toBeCloseTo(0.45, 12);
    expect(resolved.overhead).toBeCloseTo(0.03, 12);
    expect(resolved.modes[1].coverage).toBe(1);
  });
  it("快速求值与完整评估给出相同的系统可用度", () => {
    const model = metModel(),
      evaluate = createEvaluator(model),
      ids = model.measures.map((m) => m.id);
    for (const pick of [
      [],
      ids,
      ids.filter((_, i) => i % 2),
      ids.slice(5, 20),
      ids.slice(0, 7),
    ]) {
      const enabled = new Set(pick);
      expect(evaluate(enabled)).toBeCloseTo(
        assess(model, applyMeasures(model, enabled)).system.availability,
        14,
      );
    }
  });
});

describe("分配：各方法都与系统目标闭合", () => {
  it("AGREE 权重与复杂度成正比、与重要度成反比", () => {
    const model = tiny(),
      result = allocate(model, "agree");
    // n_A = 100000 FIT/卡，ω=1；n_B = 50000，ω=0.5 → 权重各 0.5
    expect(result.modules.map((m) => m.weight)).toEqual([0.5, 0.5]);
    expect(result.load).toBeCloseTo(1 / 0.9 - 1, 12);
    model.allocation.complexityBasis = "units";
    const byUnits = allocate(model, "agree");
    // n_A = 2，ω=1；n_B = 1，ω=0.5 → 仍各 0.5
    expect(byUnits.modules[0].weight).toBeCloseTo(0.5, 12);
    model.modules[1].importance = 1;
    expect(allocate(model, "agree").modules[0].weight).toBeCloseTo(2 / 3, 12);
  });
  it("所有方法的模块预算与开销预算合计等于 T·(1−A*)", () => {
    const model = metModel();
    for (const method of [
      "achievable",
      "agree",
      "arinc",
      "equal",
      "min-effort",
      "custom",
    ] as const) {
      model.allocation.customWeights = { hbm: 3, optical: 1 };
      const result = allocate(model, method);
      const sum =
        result.modules.reduce((total, m) => total + m.lossHours, 0) +
        result.overheadLossHours;
      expect(sum, method).toBeCloseTo(result.lossHours, 9);
      expect(
        result.modules.reduce((total, m) => total + m.weight, 0),
        method,
      ).toBeCloseTo(1, 12);
      // 各模块目标可用度合成后回到系统目标
      const load = result.modules.reduce(
        (total, m) => total + (1 / m.availability - 1),
        0,
      );
      // 与故障无关的固定损耗：方案做到的公共开销和备卡冗余
      expect((1 - budgetOverhead(model)) / (1 + load), method).toBeCloseTo(
        model.scenario.target,
        12,
      );
      // 直接指定目标的模块不受分配方法影响
      const site = result.modules.find((m) => m.id === "site-power")!;
      expect(site.pinned, method).toBe(true);
      expect(site.availability, method).toBeCloseTo(0.99999, 12);
    }
  });
  it("按可达水平分配：权重取方案做到的损失负荷占比，各模块占用预算的比例相同", () => {
    const model = metModel(),
      design = assess(model).modules,
      result = allocate(model);
    expect(model.allocation.method).toBe("achievable");
    expect(result.method).toBe("achievable");
    // 固定损耗按方案做到的算：备卡冗余 1.8% 加 CKPT 开销
    expect(budgetOverhead(model)).toBeCloseTo(
      applyMeasures(model).overhead,
      12,
    );
    expect(budgetOverhead(model)).toBeCloseTo(0.0188, 4);
    const free = result.modules.filter((m) => !m.pinned),
      loadOf = (id: string) => design.find((m) => m.id === id)!.load,
      total = free.reduce((sum, m) => sum + loadOf(m.id), 0);
    for (const m of free)
      expect(m.load, m.id).toBeCloseTo(
        (loadOf(m.id) / total) * result.freeLoad,
        12,
      );
    // 方案整体达标时，每个模块都在预算内，而且余量按同一比例留（都用掉预算的约 68%）
    const done = gaps(assess(model), result),
      usage = done.filter((m) => free.some((f) => f.id === m.id));
    for (const m of usage) expect(m.usage, m.id).toBeCloseTo(0.68, 2);
    expect(done.filter((m) => m.status !== "met")).toEqual([]);
    // 现状对着同一份预算：光模块超得最多
    const now = gaps(assess(model, applyMeasures(model, new Set())), result);
    expect([...now].sort((a, b) => b.usage - a.usage)[0].id).toBe("optical");
    // 方案不达标时各模块等比例超出，不会出现“系统不达标、模块全在预算内”
    const short = underplanned(),
      over = gaps(assess(short), allocate(short)).filter(
        (m) => m.id !== "site-power",
      );
    for (const m of over) expect(m.usage, m.id).toBeGreaterThan(1);
  });
  it("指定目标的模块先扣除预算，其余模块分剩下的部分", () => {
    const model = tiny(),
      budget = 1 / 0.9 - 1;
    model.modules[1].fixedTarget = 0.95;
    const result = allocate(model, "agree");
    expect(result.pinnedLoad).toBeCloseTo(1 / 0.95 - 1, 12);
    expect(result.freeLoad).toBeCloseTo(budget - (1 / 0.95 - 1), 12);
    expect(result.modules[1]).toMatchObject({ pinned: true });
    expect(result.modules[1].availability).toBeCloseTo(0.95, 12);
    expect(result.modules[0].load).toBeCloseTo(result.freeLoad, 12);
    expect(result.feasible).toBe(true);
    // 指定的目标比系统总预算还宽松时，其余模块无预算可分，目标不可达
    model.modules[1].fixedTarget = 0.85;
    const over = allocate(model, "agree");
    expect(over.feasible).toBe(false);
    expect(over.modules[0].load).toBe(0);
  });
  it("ARINC 保持现状占比，最小改进量只压低高于水位的模块", () => {
    const model = tiny(),
      budget = 1 / 0.9 - 1;
    const arinc = allocate(model, "arinc");
    expect(arinc.modules[0].weight).toBeCloseTo(0.4, 12);
    const effort = allocate(model, "min-effort");
    // ρ = 0.1、0.15，预算 0.111：水位 0.0556，两模块都被压到水位
    expect(effort.waterline).toBeCloseTo(budget / 2, 12);
    model.modes[0].fit = 5000; // ρ_A = 0.01，低于水位，保持现状
    const focused = allocate(model, "min-effort");
    expect(focused.modules[0].load).toBeCloseTo(0.01, 12);
    expect(focused.modules[1].load).toBeCloseTo(budget - 0.01, 12);
  });
  it("给出频次与单次损失两个方向的等价要求，并按损失负荷判定差距", () => {
    const model = tiny(),
      baseline = assess(model, applyMeasures(model, new Set())),
      result = allocate(model, "agree", baseline),
      a = result.modules[0],
      rows = gaps(baseline, result);
    // 模块 A：ρ* = 0.0556；MTTR 不变（1 h）时 MTBF ≥ 18 h；故障率不变时 MTTR ≤ 0.556 h
    expect(a.minMtbfHours).toBeCloseTo(1 / a.load, 9);
    expect(a.maxMttrHours).toBeCloseTo(a.load / 0.1, 9);
    expect(a.maxFitPerCard).toBeCloseTo(((a.load / 1) * 1e9) / 1000, 6);
    // 允许频次（次/周）= 允许事件率 × 目标状态下每周的运行小时
    expect(a.maxEventsPerWeek).toBeCloseTo(
      (a.load / 1) * (168 / (1 + result.load)),
      9,
    );
    expect(a.lossHoursPerWeek).toBeCloseTo(a.lossHours * 1.68, 12);
    expect(rows[0].usage).toBeCloseTo(0.1 / a.load, 9);
    expect(rows[0].status).toBe("over");
    expect(rows[1].suggestion).toBe("mttr");
    expect(rows[0].suggestion).toBe("mtbf");
  });
  it("公共开销已吃完全部预算时标记为不可达", () => {
    const model = tiny();
    model.scenario.overhead = 0.2;
    expect(allocate(model).feasible).toBe(false);
  });
});

describe("规模与目标、高后果事件", () => {
  const curve = [
    { cards: 100000, target: 0.99 },
    { cards: 500000, target: 0.95 },
  ];
  it("目标按“损失负荷正比于规模”换算，不是线性插值", () => {
    expect(targetFromCurve(curve, 100000)).toBeCloseTo(0.99, 12);
    expect(targetFromCurve(curve, 500000)).toBeCloseTo(0.95, 12);
    // 两个目标对应的每万卡损失负荷几乎相同：1.010‰ 与 1.053‰
    expect(loadPerTenThousand(curve[0]) * 1000).toBeCloseTo(1.0101, 3);
    expect(loadPerTenThousand(curve[1]) * 1000).toBeCloseTo(1.0526, 3);
    // 范围之外沿用端点的每卡损失负荷：A = 1/(1 + k·N)
    expect(targetFromCurve(curve, 1000000)).toBeCloseTo(
      1 / (1 + 2 * (1 / 0.95 - 1)),
      12,
    );
    expect(targetFromCurve(curve, 10000)).toBeCloseTo(
      1 / (1 + 0.1 * (1 / 0.99 - 1)),
      12,
    );
    // 中间规模：高于两点连线的线性插值（97%）
    const middle = targetFromCurve(curve, 300000)!;
    expect(middle).toBeLessThan(0.97);
    expect(middle).toBeGreaterThan(0.9695);
    expect(targetFromCurve([], 1000)).toBeNull();
  });
  it("单次损失占窗口预算三分之一以上的事件单独列出，并给出窗口风险", () => {
    const model = tiny(),
      rows = consequences(model, applyMeasures(model, new Set()));
    // B 的漏检路径：单次 10 + 1 = 11 h，窗口预算 10 h；每窗口 0.05×0.2×100 = 1 次
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "b" });
    expect(rows[0].worstLossHours).toBeCloseTo(11, 12);
    expect(rows[0].budgetShare).toBeCloseTo(1.1, 12);
    expect(rows[0].eventsPerWindow).toBeCloseTo(1, 12);
    expect(rows[0].windowRisk).toBeCloseTo(1 - Math.exp(-1), 12);
    // 建议目标：允许 (1 − 0.9)/2 = 5% 的窗口被这类事件打断
    const rate = -Math.log(0.95) / 100;
    expect(rows[0].suggestedTarget).toBeCloseTo(1 / (1 + rate * 11), 12);
    // 每个窗口发生很多次的事件不算：窗口损失接近平均值，按平均分预算即可
    const frequent = tiny();
    frequent.modes[1].fit *= 5;
    expect(consequences(frequent, applyMeasures(frequent, new Set()))).toEqual(
      [],
    );
    // 默认场景（恢复能力按当前设计计）：静默故障的漏检分支和机房供电
    expect(
      consequences(metModel())
        .map((row) => row.id)
        .sort(),
    ).toEqual(["aicore", "site-power", "software"]);
  });
});

describe("设计：贡献分摊、推荐与参数反推", () => {
  it("Shapley 分摊之和等于设计后与现状之差", () => {
    const model = metModel();
    model.measures.forEach((m, index) => (m.enabled = index < 12));
    const result = analyze(model),
      sum = result.contributions.items.reduce(
        (total, c) => total + c.shapley,
        0,
      );
    expect(result.contributions.exact).toBe(true);
    expect(sum).toBeCloseTo(
      result.design.system.availability - result.baseline.system.availability,
      10,
    );
    // 换一个排列顺序，分摊结果不变
    const shuffled = shapley({
      ...model,
      measures: [...model.measures].reverse(),
    });
    for (const item of result.contributions.items.filter((c) => c.enabled))
      expect(shuffled.values.get(item.id)).toBeCloseTo(item.shapley, 10);
  });
  it("措施很多时改用抽样，分摊之和仍然闭合且可复现", () => {
    const model = metModel();
    for (const m of model.measures) m.enabled = true;
    const first = analyze(model),
      again = analyze(model),
      sum = first.contributions.items.reduce(
        (total, c) => total + c.shapley,
        0,
      );
    expect(first.contributions.exact).toBe(false);
    expect(sum).toBeCloseTo(
      first.design.system.availability - first.baseline.system.availability,
      10,
    );
    expect(again.contributions.items).toEqual(first.contributions.items);
  });
  it("达标参考方案：现状略低于 60%，组件级 +15.9（MTBF 17 → 51 分钟）、系统级（含备卡冗余）+20.2，到 96.0%", () => {
    const model = metModel(),
      result = analyze(model);
    expect(model.measures.length).toBeGreaterThanOrEqual(29);
    // 默认方案：组件级 5 项、系统级 7 项（备卡冗余归在系统级）。
    // 漏检后的定期校验（48 小时 → 12 小时）并入“静默故障在线检测”，不再单列（用户 2026-12-14 确认）。
    // 只有“机房双路市电与后备电源”不在用户方案里（机房供配电现状达不到 99.999%）
    expect(model.measures.map((m) => m.id)).not.toContain("sdc-audit");
    expect(
      model.measures.find((m) => m.id === "sdc-detection")!.effects,
    ).toEqual([
      { param: "coverage", op: "set", value: 0.95, cap: 0.95 },
      { param: "lateDetectHours", op: "set", value: 12 },
    ]);
    expect(model.measures.filter((m) => m.enabled).map((m) => m.id)).toEqual([
      "aicore-screening",
      "hbm-ecc",
      "optical-reliability",
      "online-screen",
      "site-power-backup",
      "sdc-detection",
      "slow-detect",
      "fast-recover",
      "elastic-recover",
      "fault-agent",
      "fast-checkpoint",
      "tolerant-fabric",
    ]);
    expect(
      model.measures.filter((m) => m.enabled).map((m) => layerOf(m.category)),
    ).toEqual([...Array(5).fill("component"), ...Array(7).fill("system")]);
    expect(measureLayers).toEqual(["component", "system"]);
    // 给定的输入：现状 MTBF 17 分钟，只数打断任务的故障（中断类 + 静默，约 593 次/周）。
    // 给定占比的那份全部故障里：中断类的光模块光链路故障占 51%，NPU 其余部分占 14%，
    // 亚健康占 2%，静默占 1.4%；HBM 直接给定每卡 850 FIT（71 次/周，约 11.8%），其余中断类约 19.8%
    const perWeek = (fit: number) => (fit * 500000 * 168) / 1e9,
      fitOf = (id: string, state = result.baseline) =>
        state.modules.find((m) => m.id === id)!.fitPerCard;
    const modes = result.baseline.modules.flatMap((m) => m.modes),
      modeRate = (id: string) => modes.find((m) => m.id === id)!.ratePerWeek,
      // 机房级供电中断几年一次，不计入占比；光链路亚健康是用户 2026-12-14 另给的（合计 460 次/周含亚健康），
      // 不在给定占比的那份“全部故障”里
      counted = modes.filter(
        (m) => m.id !== "site-power-outage" && m.id !== "optical-slow",
      ),
      all = counted.reduce((sum, m) => sum + m.ratePerWeek, 0),
      kindShare = (kind: string) =>
        counted
          .filter((m) => m.kind === kind)
          .reduce((sum, m) => sum + m.ratePerWeek, 0) / all;
    expect(result.baseline.system.mtbfHours * 60).toBeCloseTo(17.0, 2);
    expect(result.baseline.system.ratePerWeek).toBeCloseTo(592.9, 1);
    expect(all).toBeCloseTo(605.0, 1);
    expect(modeRate("optical-fault") / all).toBeCloseTo(0.51, 9);
    expect(modeRate("hbm-uce") / all).toBeCloseTo(0.118, 3);
    // NPU 其余部分占 14%，拆成与 AICore 相关（压测能筛掉，68%）和其余两部分
    expect(
      (modeRate("npu-core-fault") + modeRate("npu-fault")) / all,
    ).toBeCloseTo(0.14, 9);
    expect(
      modeRate("npu-core-fault") /
        (modeRate("npu-core-fault") + modeRate("npu-fault")),
    ).toBeCloseTo(0.68, 9);
    expect(kindShare("slow")).toBeCloseTo(0.02, 9);
    expect(kindShare("sdc")).toBeCloseTo(0.014, 9);
    expect(kindShare("hard")).toBeCloseTo(0.966, 9);
    expect(modeRate("optical-fault")).toBeCloseTo(308.6, 1);
    // 光模块光链路合计 460 次/周（每卡 5476 FIT）：打断任务的约 309 次，亚健康约 151 次
    expect(modeRate("optical-fault") + modeRate("optical-slow")).toBeCloseTo(
      460,
      9,
    );
    expect(modeRate("optical-slow")).toBeCloseTo(151.4, 1);
    expect(fitOf("optical")).toBeCloseTo(5476.2, 1);
    // HBM 每卡 850 FIT，71 次/周（用户 2026-12-14 给定）
    expect(modeRate("hbm-uce")).toBeCloseTo(71.4, 9);
    expect(fitOf("hbm")).toBeCloseTo(850, 9);
    expect(fitOf("npu")).toBeCloseTo(1008.4, 1);
    expect(model.modes.some((m) => m.id === "link-slow")).toBe(false);
    expect(result.baseline.system.fitPerCard).toBeCloseTo(7059, 0);
    // 亚健康不打断任务，不进 MTBF：光链路亚健康约 151 次/周，其余合计约 12 次/周（性能异常 60%、网络异常 35%、散热异常 5%）
    const otherSlow =
      result.baseline.system.slowRatePerWeek - modeRate("optical-slow");
    expect(result.baseline.system.slowRatePerWeek).toBeCloseTo(163.5, 1);
    expect(otherSlow).toBeCloseTo(12.1, 1);
    expect(modeRate("node-slow") / otherSlow).toBeCloseTo(0.6, 9);
    // 亚健康走亚健康检测，处置完成之前按性能损耗系数 0.1 折算成损失
    for (const mode of model.modes.filter((m) => m.kind === "slow")) {
      expect(mode.coverage).toBe(0.8);
      expect(mode.impact).toBe(0.1);
      expect(modes.find((m) => m.id === mode.id)!.load).toBeGreaterThan(0);
    }
    expect(
      result.baseline.system.mttrHours / result.baseline.system.mtbfHours,
    ).toBeCloseTo(result.baseline.system.load, 12);
    // 静默故障里 AICore 占 85%（约 7.2 次/周）
    expect(
      modeRate("aicore-sdc") / (modeRate("aicore-sdc") + modeRate("other-sdc")),
    ).toBeCloseTo(0.85, 12);
    expect(perWeek(fitOf("aicore"))).toBeCloseTo(7.2, 1);
    // 机房供配电：现状约 5 年一遇（99.991%），补上双路市电与后备电源后约 50 年一遇（99.999%）
    const site = (state = result.baseline) =>
      state.modules.find((m) => m.id === "site-power")!.availability;
    expect(site()).toBeCloseTo(0.99991, 5);
    expect(site()).toBeLessThan(0.99999);
    expect(site(result.design)).toBeGreaterThan(0.99999);
    // 只改进光模块（新组网每卡 1.5 个、每个 50 FIT，即每卡 75 FIT，6.3 次/周）：MTBF 34.9 分钟；
    // 再加 HBM 纠错（降低 60%，850 → 340 FIT）：41.0 分钟
    const only = (ids: string[]) => {
      const copy = structuredClone(model);
      for (const m of copy.measures) m.enabled = ids.includes(m.id);
      return analyze(copy).design;
    };
    expect(only(["optical-reliability"]).system.mtbfHours * 60).toBeCloseTo(
      34.93,
      1,
    );
    const two = only(["optical-reliability", "hbm-ecc"]);
    expect(fitOf("hbm", two)).toBeCloseTo(340, 9);
    expect(two.system.mtbfHours * 60).toBeCloseTo(41.02, 1);
    // 组件级措施都做：在线压测只做到 10%，作用于节点、NPU 其余部分和 AICore，不含 HBM（HBM 71 → 29 次/周正好是纠错的 60%）；
    // AICore 压测除了静默故障，也筛掉 NPU 其余部分里与 AICore 相关的运行中断（消减 60%），NPU 其余部分 1008 → 537 FIT；
    // 光模块光链路含亚健康做到每卡 75 FIT（460 → 6.3 次/周）；MTBF 17 → 51 分钟（用户 2026-12-14 给定，由模型算出）
    expect(
      model.measures.find((m) => m.id === "aicore-screening")!.modeIds,
    ).toEqual(["aicore-sdc", "npu-core-fault"]);
    const online = model.measures.find((m) => m.id === "online-screen")!;
    expect(online.effects).toEqual([
      { param: "fit", op: "reduce", value: 0.1, cap: 0.1 },
    ]);
    expect(online.modeIds).not.toContain("hbm-uce");
    expect(fitOf("hbm", result.design)).toBeCloseTo(340, 9);
    expect(perWeek(fitOf("hbm", result.design))).toBeCloseTo(28.56, 9);
    expect(fitOf("npu", result.design)).toBeCloseTo(537.3, 1);
    expect(fitOf("optical", result.design)).toBeCloseTo(75, 9);
    expect(perWeek(fitOf("optical", result.design))).toBeCloseTo(6.3, 9);
    expect(result.design.system.fitPerCard).toBeCloseTo(2351, 0);
    expect(result.design.system.mtbfHours * 60).toBeCloseTo(51.04, 1);
    expect(result.design.system.ratePerWeek).toBeCloseTo(197.5, 1);
    // AICore 静默故障：压测消减 60%（做到 60% 为止），再经在线压测 10%，7.2 → 2.6 次/周；每运行一周的损失
    // 从约 15.2 小时降到约 5.5 小时（组件级做完）；检出率 90% → 95% 漏检分支减半，
    // 漏检后的发现时间 48 小时 → 12 小时再降到四分之一，到约 0.67 小时。
    // 按日历周计（乘运行时间占比）是 10.5 小时 → 0.65 小时，与用户 2026-12-14 给的口径一致；
    // 现状的 10.5 小时用来反推静默故障的影响范围（41.5%），改进后的 0.65 小时是算出来的
    const aicoreWeekly = (state = result.baseline) =>
      state.modules.find((m) => m.id === "aicore")!.lossHoursPerWeek;
    expect(aicoreWeekly()).toBeCloseTo(10.5, 1);
    expect(aicoreWeekly(result.design)).toBeCloseTo(0.65, 2);
    expect(model.modes.find((m) => m.id === "aicore-sdc")!.impact).toBe(0.415);
    expect(model.modes.find((m) => m.id === "hbm-uce")!.impact).toBe(0.298);
    expect(
      model.measures.find((m) => m.id === "aicore-screening")!.effects,
    ).toEqual([{ param: "fit", op: "reduce", value: 0.6, cap: 0.6 }]);
    const sdcHours = (ids: string[] | null) =>
      assess(
        model,
        ids ? applyMeasures(model, new Set(ids)) : applyMeasures(model),
      ).modules.find((m) => m.id === "aicore")!.load * 168;
    expect(perWeek(fitOf("aicore", result.design))).toBeCloseTo(2.59, 2);
    expect(sdcHours([])).toBeCloseTo(15.21, 1);
    expect(
      sdcHours(
        model.measures
          .filter((m) => m.enabled && layerOf(m.category) === "component")
          .map((m) => m.id),
      ),
    ).toBeCloseTo(5.48, 1);
    expect(sdcHours(null)).toBeCloseTo(0.67, 2);
    // “静默故障在线检测”不含漏检后的定期校验时：AICore 静默故障每运行一周还剩约 2.6 小时，方案只到约 94.4%
    const userPlan = withoutLateAudit(),
      userResult = analyze(userPlan);
    expect(
      assess(userPlan, applyMeasures(userPlan)).modules.find(
        (m) => m.id === "aicore",
      )!.load * 168,
    ).toBeCloseTo(2.6, 1);
    expect(userResult.design.system.availability).toBeCloseTo(0.9439, 3);
    expect(userResult.recommendation.kind).toBe("add");
    // 两段累计：组件级 → 系统级，各段的提升由模型算出
    const upTo = (layers: string[]) => {
        const ids = model.measures
          .filter((m) => m.enabled && layers.includes(layerOf(m.category)))
          .map((m) => m.id);
        return assess(model, applyMeasures(model, new Set(ids))).system;
      },
      base = result.baseline.system,
      component = upTo(["component"]),
      final = result.design.system,
      pp = (value: number) => Math.round(value * 1000) / 10;
    expect(base.availability).toBeCloseTo(0.5983, 3);
    expect(component.availability).toBeCloseTo(0.7577, 3);
    expect(final.availability).toBeCloseTo(0.9598, 3);
    expect(upTo(["component", "system"]).availability).toBe(final.availability);
    expect([
      pp(base.availability),
      pp(component.availability - base.availability),
      pp(final.availability - component.availability),
      pp(final.availability),
    ]).toEqual([59.8, 15.9, 20.2, 96]);
    // 组件级改的是 MTBF；系统级改的是单次等效损失和备卡冗余（约 13% → 约 1.8%）
    expect(component.mtbfHours).toBeCloseTo(final.mtbfHours, 12);
    expect(component.reserve).toBe(base.reserve);
    expect(base.reserve).toBe(0.13);
    expect(final.reserve).toBeCloseTo(0.018, 12);
    // A = (1 − 备卡冗余)(1 − 公共开销) / (1 + ρ)
    expect(
      ((1 - final.reserve) *
        (1 - (final.overhead - final.reserve) / (1 - final.reserve))) /
        (1 + final.load),
    ).toBeCloseTo(final.availability, 12);
    // 静默故障检测做到 95%，漏检后 12 小时内由定期校验发现，不带额外开销；亚健康自感知整体算一项：
    // 性能异常诊断 2 小时 → 3.6 分钟，网络异常（含光链路异常）诊断 10 分钟 → 18 秒
    expect(
      model.measures.find((m) => m.id === "sdc-detection")!.effects,
    ).toEqual([
      { param: "coverage", op: "set", value: 0.95, cap: 0.95 },
      { param: "lateDetectHours", op: "set", value: 12 },
    ]);
    const slowBefore = (id: string) => model.modes.find((m) => m.id === id)!,
      slowAfter = (id: string) =>
        applyMeasures(model).modes.find((m) => m.id === id)!;
    expect(slowBefore("node-slow").detectHours).toBeCloseTo(2, 12);
    expect(slowAfter("node-slow").detectHours * 60).toBeCloseTo(3.6, 9);
    expect(slowBefore("net-slow").detectHours * 60).toBeCloseTo(10, 9);
    expect(slowAfter("net-slow").detectHours * 3600).toBeCloseTo(18, 9);
    expect(slowAfter("node-slow").coverage).toBeCloseTo(0.9, 12);
    // 中断类故障的检出率按 100% 计，不再有“故障检测”措施
    for (const mode of model.modes.filter((m) => m.kind === "hard"))
      expect(mode.coverage, mode.id).toBe(1);
    expect(model.measures.map((m) => m.id)).not.toContain("fast-detect");
    // 现状没有弹性恢复：进程重调度失败后直接走 CKPT 回滚，不是全部转人工
    expect(
      recoveryRoute(model.modes.find((m) => m.id === "hbm-uce")!.ladder).map(
        (step) => step.level,
      ),
    ).toEqual(["process", "restart", "manual"]);
    // 设计后：弹性恢复插在进程重调度和 CKPT 回滚之间；成功即恢复（不回滚、不重算），失败才走 CKPT 回滚
    const designed = applyMeasures(model).modes.find(
      (m) => m.id === "hbm-uce",
    )!.ladder;
    expect(recoveryRoute(designed).map((step) => step.level)).toEqual([
      "process",
      "elastic",
      "restart",
      "manual",
    ]);
    expect(designed.elastic).toMatchObject({
      success: 0.99,
      hours: seconds(60),
      failHours: 0,
      rollback: false,
      then: "done",
      onFail: "next",
    });
    // 进程重调度、CKPT 回滚失败时不消耗时间，只有成功才花掉这一级的耗时
    const chain = model.modes.find((m) => m.id === "hbm-uce")!.ladder;
    expect(chain.process.failHours).toBe(0);
    expect(chain.restart.failHours).toBe(0);
    expect(
      model.measures.flatMap((m) => m.effects.map((e) => e.param)),
    ).not.toEqual(
      expect.arrayContaining(["process.failHours", "elastic.failHours"]),
    );
    // 影响范围 32.7%：折成整任务、摊到每次中断上的单次等效损失 7.6 分钟 → 1.1 分钟
    expect(result.baseline.system.mttrHours * 60).toBeCloseTo(7.56, 1);
    expect(result.design.system.mttrHours * 60).toBeCloseTo(1.14, 1);
    // 到 95% 允许的单次等效损失：(（1 − 备卡冗余与开销）/ 0.95 − 1) × MTBF ≈ 1.68 分钟
    expect(
      ((1 - result.design.system.overhead) / 0.95 - 1) *
        result.design.system.mtbfHours *
        60,
    ).toBeCloseTo(1.675, 2);
    // 进程重调度一直有、参数不改进：在方案里，取值和现状相同（0.3 / 240 秒），推荐不动它
    const process = model.measures.find((m) => m.id === "fast-recover")!;
    expect(model.measures.filter((m) => m.hold)).toEqual([process]);
    expect(process.enabled).toBe(true);
    expect(process.effects.map((e) => e.value)).toEqual([0.3, seconds(240)]);
    const withoutProcess = structuredClone(model);
    withoutProcess.measures.find((m) => m.id === "fast-recover")!.enabled =
      false;
    expect(analyze(withoutProcess).design.system.availability).toBeCloseTo(
      result.design.system.availability,
      12,
    );
    // 智能故障管理只把人工恢复从 4 小时缩到 1 小时；静默故障漏检后的发现时间由“静默故障在线检测”里的定期校验从 48 小时缩到 12 小时
    expect(model.measures.find((m) => m.id === "fault-agent")!.effects).toEqual(
      [{ param: "manual.hours", op: "set", value: 1 }],
    );
    expect(
      model.modes.find((m) => m.id === "aicore-sdc")!.lateDetectHours,
    ).toBe(48);
    expect(
      applyMeasures(model).modes.find((m) => m.id === "aicore-sdc")!
        .lateDetectHours,
    ).toBe(12);
    // 默认方案已达标，不再给调整建议
    expect(result.recommendation.kind).toBe("met");
    // 设计后剩余损失最大的是漏检后的发现时间（静默故障、亚健康），其次是进程重调度
    const stages = loadByStage(result.design);
    expect(stages.slice(0, 2).map((stage) => stage.id)).toEqual([
      "late",
      "process",
    ]);
    expect(stages.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1, 12);
    expect(stages.reduce((sum, s) => sum + s.load, 0)).toBeCloseTo(
      result.design.system.load,
      12,
    );
  });
  it("计划值保守时：不加机制，调一个参数后达标；参数都不许动时补最少的措施", () => {
    const model = underplanned(),
      result = analyze(model),
      process = model.measures.find((m) => m.id === "fast-recover")!;
    expect(result.design.system.availability).toBeCloseTo(0.9439, 3);
    // 一轮推荐：不加机制，只调一个已启用措施的参数就达标
    const rec = result.recommendation;
    expect(rec.kind).toBe("tune");
    expect(rec.add).toEqual([]);
    expect(rec.held).toEqual([]);
    expect(rec.tune.map((m) => [m.kind, m.id, m.param, m.from, m.to])).toEqual([
      ["tighten", "sdc-detection", "coverage", 0.8, 0.905],
    ]);
    expect(rec.availability).toBeGreaterThanOrEqual(model.scenario.target);
    expect(rec.availability).toBeCloseTo(0.955, 3);
    expect(rec.tune.reduce((sum, m) => sum + m.gain, 0)).toBeCloseTo(
      rec.availability - result.design.system.availability,
      9,
    );
    // 采用之后：启用的措施没有变，只有这一个参数变了
    const adopted = { ...model, measures: rec.measures! },
      after = analyze(adopted);
    expect(adopted.measures.map((m) => [m.id, m.enabled, m.hold])).toEqual(
      model.measures.map((m) => [m.id, m.enabled, m.hold]),
    );
    expect(
      adopted.measures.find((m) => m.id === "fast-recover")!.effects,
    ).toEqual(process.effects);
    expect(after.recommendation.kind).toBe("met");
    expect(after.design.system.availability).toBeCloseTo(rec.availability, 12);
    expect(after.design.system.mtbfHours * 60).toBeCloseTo(51.04, 1);
    expect(after.design.system.mttrHours * 60).toBeCloseTo(1.4, 1);
    // 检出率只有 80% 时，剩余损失最大的是静默故障漏检后的发现时间
    expect(loadByStage(result.design)[0].id).toBe("late");
    // 已启用的措施都标成“参数不改进”时不再调参数，退回到补充最少的措施
    const locked = structuredClone(model);
    for (const m of locked.measures) if (m.enabled) m.hold = true;
    const added = analyze(locked).recommendation;
    expect(added.kind).toBe("add");
    expect(added.add).toEqual(["sdc-abft"]);
    expect(added.minimal).toBe(true);
    expect(added.availability).toBeCloseTo(0.9557, 3);
    // 推荐的每一项都不可少：去掉任何一项都会低于目标
    for (const m of locked.measures)
      if (added.add.includes(m.id)) m.enabled = true;
    expect(analyze(locked).recommendation.kind).toBe("met");
    for (const id of added.add) {
      const without = structuredClone(locked);
      without.measures.find((m) => m.id === id)!.enabled = false;
      expect(analyze(without).design.system.availability, id).toBeLessThan(
        model.scenario.target,
      );
    }
  });
  it("先调参数：已启用措施的参数加码就能达标时不再补措施", () => {
    const model = tiny();
    model.scenario.target = 0.85; // 允许 ρ = 0.1765；现状启用 m-fit 后 ρ = 0.2
    const result = recommend(model);
    // m-fit 的降低比例从 0.5 最多加码到 0.75：ρ = 0.1×0.25 + 0.15 = 0.175，刚好够
    expect(result.kind).toBe("tune");
    expect(result.add).toEqual([]);
    expect(result.tune).toHaveLength(1);
    expect(result.tune[0]).toMatchObject({
      kind: "tighten",
      id: "m-fit",
      param: "fit",
      from: 0.5,
    });
    expect(result.tune[0].to!).toBeGreaterThan(0.73);
    expect(result.tune[0].to!).toBeLessThanOrEqual(0.75 + 1e-12);
    expect(result.availability).toBeGreaterThanOrEqual(0.85);
    expect(result.measures!.map((m) => m.enabled)).toEqual([true, false]);
    // 目标再高一点，参数加码到上限也不够：退回到补措施
    model.scenario.target = 0.86;
    expect(recommend(model)).toMatchObject({ kind: "add", add: ["m-cov"] });
  });
  it("候选不多时穷举得到数量最少的补充方案", () => {
    const model = tiny();
    model.scenario.target = 0.85; // 允许 ρ = 0.1765；现状启用 m-fit 后 ρ = 0.2
    // m-fit 标为“参数不改进”，不走调参数这条路
    model.measures[0].hold = true;
    const result = recommend(model);
    // 加上 m-cov：ρ = 0.05 + 0.05×(0.05×10 + 1) = 0.125，达标
    expect(result).toMatchObject({
      kind: "add",
      add: ["m-cov"],
      minimal: true,
    });
    expect(result.availability).toBeCloseTo(1 / 1.125, 12);
  });
  it("措施库全部启用仍不够时给出还需降低的比例", () => {
    const model = tiny();
    model.scenario.target = 0.99;
    const result = recommend(model);
    expect(result.kind).toBe("short");
    expect(result.add).toEqual(["m-cov"]);
    // 全部启用：ρ = 0.125；允许 0.0101
    expect(result.furtherReduction).toBeCloseTo(1 - (1 / 0.99 - 1) / 0.125, 9);
    expect(result.shortfall).toBeCloseTo(0.99 - 1 / 1.125, 9);
  });
  it("参数反推得到刚好达标的取值，做到极限也不够时如实返回", () => {
    const model = tiny();
    model.scenario.target = 0.85; // 允许 ρ = 0.17647
    // 其余：B 不变 ρ=0.15 → A 需 ρ ≤ 0.02647 → 降低比例 ≥ 0.7353
    const solved = solveEffect(model, "m-fit")!;
    expect(solved.reachable).toBe(true);
    expect(solved.value).toBeCloseTo(1 - (1 / 0.85 - 1 - 0.15) / 0.1, 6);
    model.scenario.target = 0.9;
    expect(solveEffect(model, "m-fit")).toEqual({ value: 1, reachable: false });
  });
  it("改进程度—收益曲线从现状走到理想极限", () => {
    const model = tiny(),
      curve = doseResponse(model, "m-cov")!;
    // 检出率 0.8 → 1；计划值 0.95 相当于走了 75%
    expect(curve.planned).toBeCloseTo(0.75, 12);
    expect(curve.points).toHaveLength(11);
    expect(curve.points[0]).toMatchObject({ degree: 0, value: 0.8, gain: 0 });
    // 做到极限：B 的单次损失降到 1 h，ρ = 0.05 + 0.05 = 0.1；不做时 ρ = 0.2
    expect(curve.points[10].value).toBeCloseTo(1, 12);
    expect(curve.points[10].gain).toBeCloseTo(1 / 1.1 - 1 / 1.2, 12);
    expect(curve.plannedGain).toBeCloseTo(1 / 1.125 - 1 / 1.2, 12);
    for (let i = 1; i < curve.points.length; i++)
      expect(curve.points[i].gain).toBeGreaterThan(curve.points[i - 1].gain);
    // “按比例降低”的措施：起点 0，极限 100%
    const fit = doseResponse(model, "m-fit")!;
    expect(fit.planned).toBeCloseTo(0.5, 12);
    expect(fit.points[10].value).toBe(1);
  });
  it("组合收益路径每一步加入提升最大的措施", () => {
    const model = tiny(),
      path = priorityPath(model);
    expect(path.base).toBeCloseTo(1 / 1.25, 12);
    // 先做 m-cov（ρ=0.175）比先做 m-fit（ρ=0.2）提升更大
    expect(path.steps.map((s) => s.id)).toEqual(["m-cov", "m-fit"]);
    expect(path.steps[0].availability).toBeCloseTo(1 / 1.175, 12);
    expect(path.steps[1].availability).toBeCloseTo(1 / 1.125, 12);
    expect(path.steps[1].gain).toBeCloseTo(1 / 1.125 - 1 / 1.175, 12);
    expect(path.reachedAt).toBeNull();
    // 第二步的收益比单独做大：前一步削掉了别的损失，同一段损失折算成的可用度更多
    expect(path.steps[0].standalone).toBeCloseTo(path.steps[0].gain, 12);
    expect(path.steps[0].partner).toBeNull();
    expect(path.steps[1].standalone).toBeCloseTo(1 / 1.2 - 1 / 1.25, 12);
    expect(path.steps[1].partner).toMatchObject({ id: "m-cov", kind: "boost" });
    expect(path.steps[1].partner!.gainWithout).toBeCloseTo(
      path.steps[1].standalone,
      12,
    );
    model.scenario.target = 0.85;
    expect(priorityPath(model).reachedAt).toBe(1);
  });
  it("漏检后的定期校验并入“静默故障在线检测”：默认 12 项到 96.0%；不含这部分能力只到 94.4%", () => {
    const model = defaultCoreModel(),
      result = analyze(model),
      enabled = model.measures.filter((m) => m.enabled).map((m) => m.id);
    expect(enabled).toHaveLength(12);
    expect(result.baseline.system.availability).toBeCloseTo(0.5982, 4);
    expect(result.design.system.availability).toBeCloseTo(0.9598, 4);
    expect(result.design.system.mttrHours * 60).toBeCloseTo(1.14, 2);
    expect(result.recommendation.kind).toBe("met");
    // 改进后剩余损失最大的是漏检后的发现时间，其次是进程重调度
    expect(loadByStage(result.design)[0].id).toBe("late");
    // 不含定期校验：差 0.61 个百分点，主要矛盾更集中在漏检后的发现时间；
    // 检出率做到 95% 为止不再加码，一轮推荐只能另补一项检测措施（算子 ABFT 校验）
    const partial = withoutLateAudit(),
      partialResult = analyze(partial);
    expect(partialResult.design.system.availability).toBeCloseTo(0.9439, 4);
    expect(partialResult.design.system.mttrHours * 60).toBeCloseTo(2.02, 2);
    expect(loadByStage(partialResult.design)[0].id).toBe("late");
    expect(partialResult.recommendation.kind).toBe("add");
    expect(partialResult.recommendation.add).toEqual(["sdc-abft"]);
    expect(partialResult.recommendation.availability).toBeGreaterThanOrEqual(
      0.95,
    );
  });

  it("组合收益按段平等分摊：段内各项相加等于这一段的提升，与措施的排列顺序无关", () => {
    const model = defaultCoreModel(),
      ids = model.measures.filter((m) => m.enabled).map((m) => m.id),
      evaluate = createEvaluator(model),
      component = ids.filter(
        (id) =>
          layerOf(model.measures.find((m) => m.id === id)!.category) ===
          "component",
      ),
      path = priorityPath(model, 30, new Set(ids), "equal"),
      gain = (layer: string) =>
        path.steps
          .filter((s) => layerOf(s.category) === layer)
          .reduce((sum, s) => sum + s.gain, 0),
      afterComponent = evaluate(new Set(component));
    // 列出的就是给定的这一组：没有提升的也在，不分“做到第几项达标”
    expect(path.steps.map((s) => s.id).sort()).toEqual([...ids].sort());
    expect(path.reachedAt).toBeNull();
    // 先组件级、后系统级；每段内按分摊值从大到小
    expect(path.steps.map((s) => layerOf(s.category))).toEqual([
      ...component.map(() => "component"),
      ...ids.slice(component.length).map(() => "system"),
    ]);
    for (let i = 1; i < path.steps.length; i++)
      if (
        layerOf(path.steps[i].category) === layerOf(path.steps[i - 1].category)
      )
        expect(path.steps[i].gain).toBeLessThanOrEqual(
          path.steps[i - 1].gain + 1e-12,
        );
    // 各段分摊值之和等于这一段的提升；系统级在组件级全部做完的基础上分摊
    expect(gain("component")).toBeCloseTo(afterComponent - path.base, 12);
    expect(gain("system")).toBeCloseTo(
      evaluate(new Set(ids)) - afterComponent,
      12,
    );
    expect(path.steps.at(-1)!.availability).toBeCloseTo(
      evaluate(new Set(ids)),
      12,
    );
    const share = new Map(path.steps.map((s) => [s.id, s.gain]));
    // 光模块 +11.07、AICore 压测 +3.42、HBM 纠错 +0.91、在线压测 +0.55；
    // 容错组网 +10.41、弹性恢复 +3.54、静默故障在线检测（含定期校验）+3.22、CKPT 回滚优化 +1.91
    expect(
      [
        "optical-reliability",
        "aicore-screening",
        "hbm-ecc",
        "online-screen",
        "tolerant-fabric",
        "elastic-recover",
        "sdc-detection",
        "fast-checkpoint",
      ].map((id) => Number((share.get(id)! * 100).toFixed(2))),
    ).toEqual([11.07, 3.42, 0.91, 0.55, 10.41, 3.54, 3.22, 1.91]);
    // 段内不分先后：把措施库倒过来排，每项分到的提升不变
    const reversed = priorityPath(
      { ...model, measures: [...model.measures].reverse() },
      30,
      new Set(ids),
      "equal",
    );
    for (const step of reversed.steps)
      expect(step.gain, step.id).toBeCloseTo(share.get(step.id)!, 12);
    // 段内只有一项时，它分到这一段的全部提升
    const two = priorityPath(
      model,
      30,
      new Set(["optical-reliability", "tolerant-fabric"]),
      "equal",
    );
    expect(two.steps.map((s) => s.id)).toEqual([
      "optical-reliability",
      "tolerant-fabric",
    ]);
    expect(two.steps[0].gain).toBeCloseTo(
      evaluate(new Set(["optical-reliability"])) - path.base,
      12,
    );
  });

  it("按层排序：先排组件级措施（升 MTBF），再排系统级措施（降 MTTR）", () => {
    const model = tiny(),
      path = priorityPath(model, 30, undefined, "layer");
    // 按提升大小是先 m-cov 后 m-fit；按层排序时组件级的 m-fit 在前
    expect(path.steps.map((s) => s.id)).toEqual(["m-fit", "m-cov"]);
    expect(path.steps[0].availability).toBeCloseTo(1 / 1.2, 12);
    expect(path.steps[1].availability).toBeCloseTo(1 / 1.125, 12);
    // 两种顺序的终点相同
    expect(path.steps[1].availability).toBeCloseTo(
      priorityPath(model).steps[1].availability,
      12,
    );
    // 默认场景：先做五项组件级措施（MTBF 17 → 47 分钟），再做系统级措施（含容错组网减少备卡冗余）
    const real = metModel(),
      enabled = new Set(
        real.measures.filter((m) => m.enabled).map((m) => m.id),
      ),
      staged = priorityPath(real, 30, enabled, "layer", true),
      layers = staged.steps.map((s) =>
        measureLayers.indexOf(layerOf(s.category)),
      );
    expect(staged.steps).toHaveLength(enabled.size);
    expect(layers).toEqual([...layers].sort());
    const component = staged.steps.filter((s) => s.category === "prevent");
    expect(component.map((s) => s.id)).toEqual([
      "optical-reliability",
      "aicore-screening",
      "hbm-ecc",
      "online-screen",
      "site-power-backup",
    ]);
    const afterComponent = assess(
      real,
      applyMeasures(real, new Set(component.map((s) => s.id))),
    ).system;
    expect(afterComponent.mtbfHours * 60).toBeCloseTo(51.04, 1);
    expect(component[4].availability).toBeCloseTo(
      afterComponent.availability,
      12,
    );
    // 组件级五项合计 +15.9 个百分点：光模块 +10.3、AICore 压测 +4.1、HBM +1.1、在线压测 +0.5，机房后备电源约 0
    expect(component.map((s) => Math.round(s.gain * 1000) / 10)).toEqual([
      10.3, 4.1, 1.1, 0.5, 0,
    ]);
    // 系统级里收益最大的是容错组网（减少备卡冗余），其次是弹性恢复、静默故障在线检测（含漏检后的定期校验）、亚健康自感知
    const system = staged.steps.filter((s) => s.category !== "prevent");
    expect(system.slice(0, 4).map((s) => s.id)).toEqual([
      "tolerant-fabric",
      "elastic-recover",
      "sdc-detection",
      "slow-detect",
    ]);
    expect(system[0].gain).toBeCloseTo(0.0975, 3);
    expect(system[2].gain).toBeCloseTo(0.0352, 3);
    expect(system[3].gain).toBeCloseTo(0.0098, 3);
    expect(staged.steps[staged.steps.length - 1].availability).toBeCloseTo(
      0.9598,
      3,
    );
  });
  it("两项措施省同一段损失时，后做的一项收益变小并指出与谁重叠", () => {
    const model = tiny();
    // 两项都缩短 A1 的 CKPT 回滚时间：0.5 h → 0.1 h 与 0.5 h → 0.2 h，只有更好的一项起作用
    model.measures = [
      measure(
        "big",
        "recover",
        ["a1"],
        [{ param: "restart.hours", op: "set", value: 0.1 }],
      ),
      measure(
        "small",
        "recover",
        ["a1"],
        [{ param: "restart.hours", op: "set", value: 0.2 }],
      ),
      measure(
        "other",
        "detect",
        ["b1"],
        [{ param: "coverage", op: "set", value: 0.81 }],
      ),
    ];
    const path = priorityPath(model);
    expect(path.steps[0].id).toBe("big");
    // small 排在 big 之后没有任何提升，不进入路径
    expect(path.steps.map((s) => s.id)).toEqual(["big", "other"]);
    model.measures[1].effects.push({
      param: "detectHours",
      op: "set",
      value: 0.1,
    });
    const again = priorityPath(model),
      small = again.steps.find((s) => s.id === "small")!;
    expect(small.gain).toBeLessThan(small.standalone);
    expect(small.partner).toMatchObject({ id: "big", kind: "overlap" });
    expect(small.partner!.gainWithout).toBeGreaterThan(small.gain);
  });
  it("暂不优化的措施不进入推荐、组合路径和潜力估算，启用后恢复参与", () => {
    const model = tiny();
    model.scenario.target = 0.85;
    // 已启用的 m-fit 标为“参数不改进”：推荐不去加码它的参数
    model.measures[0].hold = true;
    expect(recommend(model).kind).toBe("add");
    expect(layerPotential(model).get("b")!.system).toBeCloseTo(0.5, 12);
    model.measures[1].hold = true;
    const held = recommend(model);
    expect(held.kind).toBe("short");
    expect(held.add).toEqual([]);
    expect(held.held).toEqual(["m-cov"]);
    expect(held.ceiling).toBeCloseTo(1 / 1.2, 12);
    expect(held.heldGain).toBeCloseTo(1 / 1.125 - 1 / 1.2, 12);
    const path = priorityPath(model);
    expect(path.steps.map((s) => s.id)).toEqual(["m-fit"]);
    expect(path.held).toEqual(["m-cov"]);
    expect(layerPotential(model).get("b")!.system).toBe(0);
    // 已经启用的措施不再算“暂不优化”
    model.measures[1].enabled = true;
    expect(recommend(model).kind).toBe("met");
    expect(priorityPath(model).steps).toHaveLength(2);
  });
  it("单个参数的取值—收益曲线：其余不变，从不改扫到理想极限", () => {
    const model = tiny(),
      coverage = effectSweep(model, "m-cov", 0, 2)!;
    // m-fit 已启用（ρ_A = 0.05）；检出率 0.8 / 0.9 / 1 → ρ_B = 0.15 / 0.1 / 0.05
    expect(coverage).toMatchObject({ start: 0.8, limit: 1, planned: 0.95 });
    expect(coverage.points.map((p) => p.value)).toEqual([0.8, 0.9, 1]);
    expect(coverage.points[0].availability).toBeCloseTo(1 / 1.2, 12);
    expect(coverage.points[1].availability).toBeCloseTo(1 / 1.15, 12);
    expect(coverage.points[2].availability).toBeCloseTo(1 / 1.1, 12);
    expect(coverage.plannedAvailability).toBeCloseTo(1 / 1.125, 12);
    expect(coverage.without).toBeCloseTo(1 / 1.2, 12);
    // 按比例降低：0 即不降，1 即降到 0；这里 m-cov 没有启用（ρ_B = 0.15）
    const rate = effectSweep(model, "m-fit", 0, 2)!;
    expect(rate).toMatchObject({ start: 0, limit: 1, planned: 0.5 });
    expect(rate.points[0].availability).toBeCloseTo(1 / 1.25, 12);
    expect(rate.points[2].availability).toBeCloseTo(1 / 1.15, 12);
    expect(rate.without).toBeCloseTo(1 / 1.25, 12);
    expect(effectSweep(model, "m-fit", 3)).toBeNull();
    expect(effectSweep(model, "missing")).toBeNull();
  });
  it("Shapley 交互指数：两项措施时就是合在一起比各自相加多或少的部分", () => {
    const model = tiny();
    model.measures[1].enabled = true;
    const value = createEvaluator(model),
      both = value(new Set(["m-fit", "m-cov"])),
      onlyFit = value(new Set(["m-fit"])),
      onlyCov = value(new Set(["m-cov"])),
      none = value(new Set()),
      result = shapleyInteractions(model);
    expect(result.exact).toBe(true);
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]).toMatchObject({ a: "m-fit", b: "m-cov" });
    expect(result.pairs[0].value).toBeCloseTo(
      both - onlyFit - onlyCov + none,
      12,
    );
    // 作用在不同故障模式上，可用度 1 / (1 + ρ) 是凸的：两项一起做比各自相加略多
    expect(result.pairs[0].value).toBeGreaterThan(0);
    // 两项都缩短同一段时间：只有更好的一项起作用，是重叠
    model.measures = [
      measure(
        "big",
        "recover",
        ["a1"],
        [{ param: "restart.hours", op: "set", value: 0.1 }],
      ),
      measure(
        "small",
        "recover",
        ["a1"],
        [{ param: "restart.hours", op: "set", value: 0.2 }],
      ),
    ];
    expect(shapleyInteractions(model).pairs[0].value).toBeLessThan(0);
    // 三项时每一对的交互对第三项在与不在取平均
    model.measures.push(
      measure(
        "cov",
        "detect",
        ["b1"],
        [{ param: "coverage", op: "set", value: 0.95 }],
      ),
    );
    const three = shapleyInteractions(model),
      v = createEvaluator(model),
      set = (...ids: string[]) => v(new Set(ids)),
      expected =
        (set("big", "small") - set("big") - set("small") + set()) / 2 +
        (set("big", "small", "cov") -
          set("big", "cov") -
          set("small", "cov") +
          set("cov")) /
          2;
    expect(
      three.pairs.find((p) => p.a === "big" && p.b === "small")!.value,
    ).toBeCloseTo(expected, 12);
  });
  it("设计甜点：达标线、稳健线与计划的相对位置", () => {
    const model = tiny();
    model.measures[1].enabled = true;
    // ρ = 0.05 + 0.075 = 0.125，可用度 88.9%；目标 85%（ρ ≤ 0.1765）
    model.scenario.target = 0.85;
    const spots = sweetSpots(model, 0.02),
      cov = spots.find((s) => s.id === "m-cov")!,
      fit = spots.find((s) => s.id === "m-fit")!;
    // m-cov：检出率 c 时 ρ_B = 0.05 × ((1 − c) × 10 + 1)；达标要 0.05 + ρ_B ≤ 1/0.85 − 1
    const coverageFor = (level: number) =>
      1 - ((1 / level - 1 - 0.05) / 0.05 - 1) / 10;
    expect(cov).toMatchObject({ start: 0.8, limit: 1, planned: 0.95 });
    expect(cov.floor).toBeCloseTo(coverageFor(0.85), 6);
    expect(cov.sweet).toBeCloseTo(coverageFor(0.87), 6);
    expect(cov.plannedDegree).toBeCloseTo(0.75, 12);
    expect(cov.position).toBe("ample");
    expect(cov.limitAvailability).toBeCloseTo(1 / 1.1, 12);
    // m-fit：不降故障率（ρ = 0.175）也达标，但到不了稳健目标 87%（ρ ≤ 0.1494）
    expect(fit.floorDegree).toBe(0);
    expect(fit.sweet).toBeCloseTo(1 - (1 / 0.87 - 1 - 0.075) / 0.1, 6);
    expect(fit.marginal).toBeGreaterThan(0);
    // 余量取大：稳健目标 90% 时计划（88.9%）够不着，m-cov 做到极限（90.9%）才行
    const strict = sweetSpots(model, 0.05).find((s) => s.id === "m-cov")!;
    expect(strict.position).toBe("thin");
    expect(strict.sweet).toBeCloseTo(coverageFor(0.9), 6);
    // 目标高到谁也够不着
    model.scenario.target = 0.95;
    expect(sweetSpots(model).every((s) => s.position === "unreachable")).toBe(
      true,
    );
    // 整体打折：全部措施同时兑现 s 成，ρ = 0.25 − 0.125 s
    model.scenario.target = 0.85;
    const joint = jointSweet(model, 0.02);
    expect(joint.availability).toBeCloseTo(1 / 1.125, 12);
    expect(joint.floor).toBeCloseTo((0.25 - (1 / 0.85 - 1)) / 0.125, 6);
    expect(joint.sweet).toBeCloseTo((0.25 - (1 / 0.87 - 1)) / 0.125, 6);
    expect(jointSweet(model, 0.1).sweet).toBeNull();
  });
  it("给出每项措施至少要做到计划的几成", () => {
    const model = tiny();
    model.scenario.target = 0.85; // 允许 ρ = 0.17647
    const degrees = minimumDegrees(model, ["m-fit", "m-cov"]);
    // m-cov 做足时 ρ_B = 0.075；m-fit 不做 ρ = 0.175 仍达标
    expect(degrees.get("m-fit")).toBe(0);
    // m-fit 做足 ρ_A = 0.05；m-cov 兑现 s 成：ρ = 0.2 − 0.075 s ≤ 0.17647
    expect(degrees.get("m-cov")).toBeCloseTo((0.2 - (1 / 0.85 - 1)) / 0.075, 6);
    model.scenario.target = 0.95;
    expect(minimumDegrees(model, ["m-fit", "m-cov"]).get("m-cov")).toBeNull();
  });
  it("哪些必须做：逐项去掉重新评估，对照稳健目标判断；默认方案贡献最大的 8 项都必须做", () => {
    const model = defaultCoreModel(),
      ids = model.measures.filter((m) => m.enabled).map((m) => m.id),
      evaluate = createEvaluator(model),
      target = model.scenario.target,
      full = evaluate(new Set(ids)),
      need = necessity(model, ids),
      without = (...removed: string[]) =>
        evaluate(new Set(ids.filter((id) => !removed.includes(id)))),
      eight = [
        "optical-reliability",
        "hbm-ecc",
        "aicore-screening",
        "tolerant-fabric",
        "elastic-recover",
        "fast-checkpoint",
        "slow-detect",
        "sdc-detection",
      ].sort();
    // 逐项“只去掉这一项、其余照做”
    for (const n of need) {
      expect(n.without).toBeCloseTo(without(n.id), 12);
      expect(n.drop).toBeCloseTo(full - n.without, 12);
    }
    // 贡献最大的 8 项：按 Shapley 分摊排前 8，按“去掉后掉多少”也排前 8，都是这 8 项
    const share = shapley(model, ids).values,
      top = (value: (id: string) => number) =>
        [...ids]
          .sort((a, b) => value(b) - value(a))
          .slice(0, 8)
          .sort();
    expect(top((id) => share.get(id)!)).toEqual(eight);
    expect(top((id) => need.find((n) => n.id === id)!.drop)).toEqual(eight);
    // 只做这 8 项就到 95.87%，已经达标；其余 4 项合计只再加 0.11 个百分点
    expect(evaluate(new Set(eight))).toBeCloseTo(0.9587, 4);
    expect(evaluate(new Set(eight))).toBeGreaterThanOrEqual(target);
    expect(full - evaluate(new Set(eight))).toBeCloseTo(0.0011, 4);
    expect(
      Object.fromEntries(
        need.map((n) => [n.id, Number((n.drop * 100).toFixed(2))]),
      ),
    ).toMatchObject({
      "tolerant-fabric": 10.95,
      "optical-reliability": 5.51,
      "sdc-detection": 3.62,
      "elastic-recover": 2.1,
      "slow-detect": 0.98,
      "aicore-screening": 0.74,
      "fast-checkpoint": 0.59,
      "hbm-ecc": 0.25,
      "online-screen": 0.09,
    });
    // 默认方案 95.98%：达到目标，但没有多出稳健目标（目标 + 1 个百分点 = 96%）的余量，
    // 去掉后会下降的都必须做，共 9 项：贡献最大的 8 项，加上“在线压测增强与筛查”。
    // 其中 5 项去掉后跌破目标（“亚健康自感知”去掉后是 94.995%，刚好在目标线下），另 4 项去掉后仍达标、但留不足稳健余量
    expect(full).toBeGreaterThanOrEqual(target);
    expect(ROBUST_MARGIN).toBe(0.01);
    expect(full).toBeLessThan(robustTarget(target));
    const must = need.filter((n) => n.must).map((n) => n.id),
      below = need.filter((n) => n.reason === "target").map((n) => n.id);
    expect([...must].sort()).toEqual([...eight, "online-screen"].sort());
    expect([...below].sort()).toEqual(
      [
        "elastic-recover",
        "optical-reliability",
        "sdc-detection",
        "slow-detect",
        "tolerant-fabric",
      ].sort(),
    );
    for (const n of need) {
      expect(n.without >= target, n.id).toBe(n.reason !== "target");
      expect(n.reason, n.id).toBe(
        below.includes(n.id) ? "target" : n.must ? "robust" : "none",
      );
    }
    // 进程重调度（参数不改进）、智能故障管理 Agent、机房后备电源去掉后几乎不变
    expect(
      need
        .filter((n) => !n.must)
        .map((n) => n.id)
        .sort(),
    ).toEqual(["fast-recover", "fault-agent", "site-power-backup"]);
    // 稳健余量取 0（只对照目标）时回到“去掉后跌破目标的才必须做”：5 项，其余是余量
    const plain = necessity(model, ids, 0);
    expect(
      plain
        .filter((n) => n.must)
        .map((n) => n.id)
        .sort(),
    ).toEqual([...below].sort());
    expect(
      plain.every((n) => n.reason === (n.must ? "target" : "margin")),
    ).toBe(true);
    // 方案高出稳健目标时：去掉后还在稳健目标之上的才是余量（稳健余量 0.5 个百分点，稳健目标 95.5%）
    expect(
      Object.fromEntries(
        necessity(model, ids, 0.005).map((n) => [n.id, n.reason]),
      ),
    ).toMatchObject({
      "aicore-screening": "robust",
      "fast-checkpoint": "robust",
      "hbm-ecc": "margin",
      "online-screen": "margin",
      "slow-detect": "target",
    });
    expect(need.find((n) => n.id === "slow-detect")!.without).toBeCloseTo(
      0.94995,
      5,
    );
    // 只对照目标的话余量也不能叠加着用：只做去掉后跌破目标的 5 项只到 94.21%；8 项里另外 3 项（CKPT 回滚优化、AICore 压测、HBM 纠错）
    // 全去掉是 94.40%，去掉其中两项也只有“CKPT 回滚优化 + HBM 纠错”这一种组合还能达标（95.13%）
    expect(evaluate(new Set(below))).toBeCloseTo(0.9421, 4);
    expect(evaluate(new Set(must))).toBeCloseTo(0.9596, 4);
    expect(
      without("fast-checkpoint", "aicore-screening", "hbm-ecc"),
    ).toBeCloseTo(0.944, 4);
    expect(without("fast-checkpoint", "aicore-screening")).toBeLessThan(target);
    expect(without("aicore-screening", "hbm-ecc")).toBeLessThan(target);
    expect(without("fast-checkpoint", "hbm-ecc")).toBeCloseTo(0.9513, 4);
    // “最低要求”对照的是目标：去掉后跌破目标的兑现比例大于 0，其余为 0
    const degrees = minimumDegrees(model, ids);
    for (const n of need)
      expect(degrees.get(n.id)! > 0, n.id).toBe(n.reason === "target");
    // 没有余量的方案（“静默故障在线检测”不含漏检后的定期校验，94.39%）：去掉后可用度会下降的 9 项都必须做
    const short = withoutLateAudit(),
      shortNeed = necessity(short, ids);
    expect(createEvaluator(short)(new Set(ids))).toBeLessThan(target);
    expect(
      shortNeed
        .filter((n) => n.must)
        .map((n) => n.id)
        .sort(),
    ).toEqual([...eight, "online-screen"].sort());
    expect(
      shortNeed.filter((n) => n.must).every((n) => n.reason === "gap"),
    ).toBe(true);
    // 进程重调度（参数不改进）、智能故障管理 Agent、机房后备电源去掉后系统可用度几乎不变
    expect(
      shortNeed
        .filter((n) => !n.must)
        .map((n) => [n.id, n.reason])
        .sort(),
    ).toEqual([
      ["fast-recover", "none"],
      ["fault-agent", "none"],
      ["site-power-backup", "none"],
    ]);
  });
});

describe("验证：独立仿真", () => {
  it("同一种子可复现，不同种子给出不同样本", () => {
    const model = tiny(),
      parameters = applyMeasures(model);
    const first = simulate(model, parameters, 300, 7),
      again = simulate(model, parameters, 300, 7),
      other = simulate(model, parameters, 300, 8);
    expect(again).toEqual(first);
    expect(other.mean).not.toBe(first.mean);
  });
  it("仿真均值在采样误差内收敛到解析值", () => {
    const model = tiny();
    model.scenario.hours = 2000; // 窗口远长于单次损失，截断效应可忽略
    const parameters = applyMeasures(model, new Set()),
      analytic = assess(model, parameters).system.availability,
      simulated = simulate(model, parameters, 3000, 20261117);
    expect(Math.abs(simulated.mean - analytic)).toBeLessThan(
      4 * simulated.standardError + 0.002,
    );
    expect(simulated.mtbfHours).toBeCloseTo(1 / 0.15, 0);
    const lossSum = Object.values(simulated.moduleLossHours).reduce(
      (s, v) => s + v,
      0,
    );
    expect(1 - lossSum / 2000).toBeCloseTo(simulated.mean, 9);
  });
  it("多级恢复阶梯与部分影响范围下，仿真与解析仍一致", () => {
    const model = tiny();
    model.scenario.hours = 2000;
    model.modes[0].impact = 0.5;
    model.modes[0].ladder = makeLadder({
      replay: { success: 0.6, hours: 0.05, failHours: 0.1 },
      elastic: { success: 0.7, hours: 1, failHours: 0.4, impact: 0.2 },
      restart: { success: 0.9, hours: 0.5, failHours: 0.5 },
      manual: { success: 1, hours: 3 },
    });
    const parameters = applyMeasures(model, new Set()),
      analytic = assess(model, parameters),
      simulated = simulate(model, parameters, 4000, 5);
    expect(
      Math.abs(simulated.mean - analytic.system.availability),
    ).toBeLessThan(4 * simulated.standardError + 0.002);
    expect(
      simulated.moduleLossHours.a / analytic.modules[0].lossHours,
    ).toBeCloseTo(1, 1);
    // 直方图只分主体；落在左边界以外的窗口单独计数，两部分合起来是全部窗口
    expect(
      simulated.histogram.reduce((sum, bin) => sum + bin.count, 0) +
        simulated.histogramTail,
    ).toBe(4000);
  });
  it("窗口可用度的直方图只画主体：左侧长尾单独计数，主体接近正态", () => {
    // 默认方案：多数窗口是很多次小损失相加，少数窗口遇到一次漏检的静默故障（平均 12 小时后才发现）或人工恢复
    const model = metModel(),
      summary = verify(model, { trials: 4000, seed: 20261126 }).design,
      body = summary.trials - summary.histogramTail;
    // 长尾不再凑成固定的 10%，也不并进最左一箱
    expect(summary.histogramTail).toBeGreaterThan(0);
    expect(summary.histogramTail / summary.trials).toBeLessThan(0.15);
    expect(summary.histogram.reduce((sum, bin) => sum + bin.count, 0)).toBe(
      body,
    );
    expect(summary.histogram[0].count).toBeLessThan(0.02 * body);
    // 长尾把均值拉到中位数以下；主体的标准差远小于全部窗口的标准差
    expect(summary.mean).toBeLessThan(summary.p50);
    expect(summary.bodyDeviation!).toBeLessThan(summary.standardDeviation / 3);
    // 主体接近正态：峰在主体中位数附近，中位数 ± 1 个标准差之内约有 68% 的主体窗口
    const center = summary.bodyCenter!,
      deviation = summary.bodyDeviation!,
      peak = summary.histogram.reduce((a, b) => (b.count > a.count ? b : a));
    expect(Math.abs((peak.from + peak.to) / 2 - center)).toBeLessThan(
      deviation,
    );
    // 跨在边界上的箱按落在区间内的宽度折算
    const within = summary.histogram.reduce(
      (sum, bin) =>
        sum +
        (bin.count *
          Math.max(
            0,
            Math.min(bin.to, center + deviation) -
              Math.max(bin.from, center - deviation),
          )) /
          (bin.to - bin.from),
      0,
    );
    expect(within / body).toBeGreaterThan(0.5);
    expect(within / body).toBeLessThan(0.75);
  });
  it("达标设计通过均值与一致性判定，未实测的措施只给出提醒", () => {
    const model = metModel(),
      process = model.measures.find((m) => m.id === "fast-recover")!;
    process.effects[0].value = 0.95;
    process.effects[1].value = seconds(60);
    process.hold = false;
    // 把有提升的措施都用上，留出约 1 个百分点的余量，均值判定才稳定
    const add = priorityPath(model).steps.map((step) => step.id);
    for (const m of model.measures) m.enabled = m.enabled || add.includes(m.id);
    model.allocation.method = "arinc";
    const result = verify(model, { trials: 1500, seed: 99 });
    expect(result.modelHash).toBe(modelHash(model));
    expect(result.design.mean).toBeGreaterThan(0.95);
    expect(result.checks.find((c) => c.id === "mean")!.state).toBe("pass");
    expect(result.checks.find((c) => c.id === "consistency")!.state).toBe(
      "pass",
    );
    expect(result.checks.find((c) => c.id === "evidence")!.state).toBe("warn");
    expect(result.baseline.mean).toBeLessThan(0.65);
    expect(result.baseline.mean).toBeGreaterThan(0.5);
    expect(result.seed).toBe(99);
  });
  it("模块预算核验计入抽样误差：仿真损失略高于预算但差值在 1.96 个标准误内，不算超出", () => {
    // 默认方案各模块都用掉预算的约 68%，机房供配电约 94%；机房级供电中断几十年一遇，
    // 有限个窗口里碰上一次，平均损失就会高出预算
    const model = metModel();
    for (const seed of [1, 3, 5, 20261126]) {
      const result = verify(model, { trials: 2000, seed });
      for (const m of result.modules) {
        expect(m.standardError!, m.id).toBeGreaterThanOrEqual(0);
        expect(m.withinBudget, `${seed} ${m.id}`).toBe(
          m.simulatedLossHours - 1.96 * m.standardError! <=
            m.budgetHours * 1.0001,
        );
        expect(!!m.marginal, `${seed} ${m.id}`).toBe(
          m.withinBudget && m.simulatedLossHours > m.budgetHours * 1.0001,
        );
      }
      expect(result.checks.find((c) => c.id === "modules")!.state).toBe("pass");
      expect(result.checks.find((c) => c.id === "windows")!.state).toBe("pass");
      expect(result.checks.find((c) => c.id === "mean")!.state).toBe("pass");
      // 窗口达标比例要求 80%，默认方案约 86%
      expect(model.scenario.passRatio).toBe(0.8);
      expect(result.design.passRatio).toBeGreaterThan(0.84);
      expect(result.verdict).toBe("warn"); // 只剩“措施参数尚未实测”
    }
    // 种子 13 下机房供配电的仿真损失略高于预算，写进判定说明里
    const marginal = verify(model, { trials: 2000, seed: 13 });
    expect(marginal.modules.filter((m) => m.marginal).map((m) => m.id)).toEqual(
      ["site-power"],
    );
    expect(marginal.checks.find((c) => c.id === "modules")!.detail).toContain(
      "差值在抽样误差",
    );
    // 真正超预算的模块仍然判超出：把 HBM 纠错去掉
    const worse = metModel();
    worse.measures.find((m) => m.id === "hbm-ecc")!.enabled = false;
    worse.allocation.method = "agree";
    const failed = verify(worse, { trials: 2000, seed: 1 });
    expect(failed.modules.some((m) => !m.withinBudget)).toBe(true);
  });
  it("指纹只随数值参数变化", () => {
    const model = metModel(),
      before = modelHash(model);
    model.modules[0].note = "只改说明";
    model.modules[0].anchor = "";
    model.measures[0].rationale = "只改说明";
    model.measures[0].category = "recover";
    model.measures[0].hold = !model.measures[0].hold;
    expect(modelHash(model)).toBe(before);
    model.modes[0].ladder.restart.hours += 0.001;
    expect(modelHash(model)).not.toBe(before);
  });
});

describe("模型校验与早期模型", () => {
  it("默认模型合法，引用缺失和越界参数被拒绝", () => {
    expect(coreModelSchema.safeParse(metModel()).success).toBe(true);
    const broken = metModel();
    broken.modes[0].moduleId = "missing";
    expect(coreModelSchema.safeParse(broken).success).toBe(false);
    const ratio = metModel();
    ratio.measures[0].effects[0].value = 1.5;
    expect(coreModelSchema.safeParse(ratio).success).toBe(false);
    const extra = { ...metModel(), unknown: 1 };
    expect(coreModelSchema.safeParse(extra).success).toBe(false);
    for (const module of metModel().modules)
      expect(diagramSlots, module.id).toContain(module.anchor);
  });
  it("早期保存的模型整理成当前结构后数值不变", () => {
    // 第一版：单一恢复时间、漏检分支总损失、措施按方向分类、没有适用比例
    const legacy = {
      schemaVersion: coreModelVersion,
      name: "早期模型",
      scenario: {
        cards: 1000,
        hours: 100,
        target: 0.9,
        overhead: 0,
        passRatio: 0.9,
      },
      groups: [{ id: "g", name: "组", layout: "chain" }],
      modules: [
        {
          id: "hbm",
          groupId: "g",
          name: "HBM",
          unitsPerCard: 1,
          importance: 1,
          complexity: null,
          container: "NPU 模组",
          note: "",
        },
      ],
      modes: [
        {
          id: "m",
          moduleId: "hbm",
          name: "M",
          kind: "hard",
          fit: 100000,
          coverage: 0.9,
          detectHours: 0.2,
          recoverHours: 0.5,
          reworkHours: 0.3,
          missedLossHours: 9,
          impact: 1,
          evidence: "",
        },
      ],
      measures: [
        {
          id: "fast",
          name: "更快恢复",
          direction: "mttr",
          modeIds: ["m"],
          effects: [{ param: "recoverHours", op: "set", value: 0.1 }],
          enabled: true,
          evidence: "assumed",
          rationale: "",
        },
        {
          id: "late",
          name: "更早发现漏检",
          direction: "mttr",
          modeIds: ["m"],
          effects: [{ param: "missedLossHours", op: "set", value: 4 }],
          enabled: false,
          evidence: "assumed",
          rationale: "",
        },
        {
          id: "ecc",
          name: "纠错",
          direction: "mtbf",
          modeIds: ["m"],
          effects: [{ param: "fit", op: "reduce", value: 0.5 }],
          enabled: false,
          evidence: "assumed",
          rationale: "",
        },
      ],
      allocation: {
        method: "agree",
        complexityBasis: "fit",
        customWeights: {},
      },
      source: "",
    };
    expect(coreModelSchema.safeParse(legacy).success).toBe(false);
    const upgraded = parseCoreModel(legacy);
    expect(legacy.modes[0].missedLossHours).toBe(9); // 不改动传入的对象
    const mode = upgraded.modes[0];
    // 原来的单次损失：0.9×(0.2+0.5+0.3) + 0.1×9 = 1.8 小时
    expect(lossPerEvent(mode)).toBeCloseTo(1.8, 12);
    expect(mode.lateDetectHours).toBeCloseTo(8.2, 12);
    expect(mode.ladder.restart).toMatchObject({ success: 1, hours: 0.5 });
    expect(upgraded.modules[0]).toMatchObject({
      anchor: "hbm",
      scaling: "per-card",
      fixedTarget: null,
    });
    expect(upgraded.groups[0]).toEqual({ id: "g", name: "组" });
    expect(upgraded.measures.map((m) => m.category)).toEqual([
      "recover",
      "detect",
      "prevent",
    ]);
    expect(upgraded.measures[0]).toMatchObject({
      applicability: 1,
      source: "",
    });
    expect(upgraded.measures[0].effects[0].param).toBe("restart.hours");
    expect(upgraded.measures[1].effects[0].param).toBe("lateDetectHours");
    expect(upgraded.scenario.targetCurve).toEqual([
      { cards: 1000, target: 0.9 },
    ]);
    // 启用“更快恢复”后：0.9×(0.2+0.1+0.3) + 0.1×(8.2+0.1+0.3) = 1.4 小时
    expect(lossPerEvent(applyMeasures(upgraded).modes[0])).toBeCloseTo(1.4, 12);
  });

  it("甜点路线：没到先加码参数、再补措施，高出就去掉和放宽，终点都落在稳健目标上", () => {
    const seconds = (value: number) => value / 3600,
      model = underplanned(),
      robust = model.scenario.target + 0.01,
      up = sweetRoute(model);
    // 计划值保守的方案 94.4%：已启用措施的参数加码就能走到 96%
    expect(up.direction).toBe("up");
    expect(up.from).toBeCloseTo(0.9439, 3);
    expect(up.reached).toBe(true);
    expect(up.availability).toBeGreaterThanOrEqual(robust);
    expect(up.availability - robust).toBeLessThan(0.005);
    expect(up.moves.every((m) => m.kind === "tighten")).toBe(true);
    // 再去掉漏检后的定期校验（88.5%）：加码不够，还要补措施
    const shorter = underplanned(),
      shortDetection = shorter.measures.find((m) => m.id === "sdc-detection")!;
    shortDetection.effects = shortDetection.effects.filter(
      (e) => e.param !== "lateDetectHours",
    );
    const further = sweetRoute(shorter);
    expect(further.from).toBeCloseTo(0.8854, 3);
    expect(further.reached).toBe(true);
    expect(further.moves.some((m) => m.kind === "tighten")).toBe(true);
    expect(further.moves.some((m) => m.kind === "add")).toBe(true);
    // 标了“参数不改进”的进程重调度不动
    expect(up.moves.map((m) => m.id)).not.toContain("fast-recover");
    expect(up.measures.find((m) => m.id === "fast-recover")!.effects).toEqual(
      model.measures.find((m) => m.id === "fast-recover")!.effects,
    );
    // 每一步的变化加起来就是终点和起点的差；终点的措施清单可以直接评估
    expect(up.moves.reduce((sum, m) => sum + m.gain, 0)).toBeCloseTo(
      up.availability - up.from,
      9,
    );
    expect(
      analyze({ ...model, measures: up.measures }).design.system.availability,
    ).toBeCloseTo(up.availability, 9);
    // 加码有上限：措施写了“最多做到多少”的按它来（静默故障检出率最多 95%，在线压测最多 10%，
    // AICore 压测做到 60% 为止，容错组网的备卡冗余不再加码）；没写的默认最多走完“计划值到理想极限”的一半
    expect(
      up.moves.find((m) => m.id === "sdc-detection")!.to,
    ).toBeLessThanOrEqual(0.95);
    for (const move of up.moves.filter((m) => m.id === "online-screen"))
      expect(move.to).toBeLessThanOrEqual(0.1);
    expect(up.moves.map((m) => m.id)).not.toContain("tolerant-fabric");
    expect(up.moves.map((m) => m.id)).not.toContain("aicore-screening");
    expect(further.moves.map((m) => m.id)).not.toContain("aicore-screening");
    for (const move of up.moves.filter((m) => m.op === "reduce"))
      expect(move.to!, move.id).toBeLessThanOrEqual(
        move.from! + (1 - move.from!) / 2 + 1e-12,
      );
    // 只调参数：到目标为止，不启用新的措施
    const tuned = sweetRoute(model, 0, { tuneOnly: true });
    expect(tuned.reached).toBe(true);
    expect(tuned.moves.map((m) => [m.id, m.to])).toEqual([
      ["sdc-detection", 0.905],
    ]);
    expect(tuned.measures.filter((m) => m.enabled)).toHaveLength(12);
    // 不允许加码时只能靠措施库的计划值：补一项措施到目标
    const plain = sweetRoute(model, 0, { stretch: 0 });
    expect(plain.reached).toBe(true);
    expect(plain.availability).toBeCloseTo(0.9557, 3);
    expect(plain.moves.map((m) => [m.kind, m.id])).toEqual([
      ["add", "sdc-abft"],
    ]);
    // 到稳健目标 96%：补措施可以到，既不加码又不补措施就到不了
    expect(sweetRoute(model, 0.01, { stretch: 0 }).reached).toBe(true);
    expect(
      sweetRoute(model, 0.01, { stretch: 0, tuneOnly: true }).reached,
    ).toBe(false);
    // 达标参考方案 95.98%：到稳健目标 96% 不用补措施，把一个参数再加码一点即可
    const normal = sweetRoute(metModel());
    expect(normal.direction).toBe("up");
    expect(normal.from).toBeCloseTo(0.9598, 3);
    expect(normal.reached).toBe(true);
    expect(normal.moves.map((m) => [m.kind, m.id, m.param])).toEqual([
      ["tighten", "sdc-detection", "lateDetectHours"],
    ]);
    // 高出甜点的方案：去掉、放宽之后仍然不低于稳健目标，且余量基本用完
    const rich = metModel(),
      process = rich.measures.find((m) => m.id === "fast-recover")!;
    process.effects[0].value = 0.95;
    process.effects[1].value = seconds(60);
    process.hold = false;
    for (const m of rich.measures)
      if (
        [
          "fast-recover",
          "sdc-abft",
          "replay",
          "sdc-step-recover",
          "aicore-screening",
        ].includes(m.id)
      )
        m.enabled = true;
    const down = sweetRoute(rich);
    expect(down.direction).toBe("down");
    expect(down.from).toBeGreaterThan(robust);
    expect(down.availability).toBeGreaterThanOrEqual(robust - 1e-9);
    expect(down.availability - robust).toBeLessThan(0.001);
    expect(down.moves.some((m) => m.kind === "remove")).toBe(true);
    expect(
      analyze({ ...rich, measures: down.measures }).design.system.availability,
    ).toBeCloseTo(down.availability, 9);
    // 暂不优化的措施：其余的到不了甜点时才放进候选，并在路线里写明“解除暂不优化”
    const heldModel = metModel();
    for (const m of heldModel.measures)
      m.hold = !m.enabled && ["sdc-abft", "replay"].includes(m.id);
    // 措施库里只剩已启用的和这两项暂不优化的
    heldModel.measures = heldModel.measures.filter((m) => m.enabled || m.hold);
    const viaHeld = sweetRoute(heldModel, 0.01, { stretch: 0 });
    expect(viaHeld.usesHeld).toBe(true);
    expect(viaHeld.reached).toBe(true);
    expect(viaHeld.moves[0]).toMatchObject({ kind: "release" });
    expect(viaHeld.moves.map((m) => m.id).sort()).toEqual([
      "replay",
      "sdc-abft",
    ]);
    const after = viaHeld.measures.find((m) => m.id === "sdc-abft")!;
    expect([after.enabled, after.hold]).toEqual([true, false]);
  });
});
