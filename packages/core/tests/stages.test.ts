import { describe, expect, it } from "vitest";
import {
  analyze,
  applyMeasures,
  assess,
  coreModelSchema,
  coreModelVersion,
  createEvaluator,
  defaultCoreModel,
  eventPaths,
  ladderOutcomes,
  lossPerEvent,
  makeLadder,
  simulate,
  stageValues,
  systemStageValues,
  type CoreModel,
  type Ladder,
} from "../src/index";

/**
 * 达标的参考方案：默认场景再启用“漏检静默故障定期校验”。
 * 默认场景里这一项不启用（用户 2026-12-14 确认），方案只到 94.7%。
 */
function metModel() {
  const model = defaultCoreModel();
  model.measures.find((m) => m.id === "sdc-audit")!.enabled = true;
  return model;
}

/** 手算用的故障模式：检出率 100%、不计检测和回滚重算，单次损失只由恢复链决定。 */
const chain = (ladder: Ladder) => ({
  coverage: 1,
  detectHours: 0,
  lateDetectHours: 0,
  reworkHours: 0,
  impact: 1,
  ladder,
});
const valueOf = (ladder: Ladder, level: string) =>
  stageValues(chain(ladder)).find((v) => v.level === level)!;

describe("恢复链环节的价值与盈亏平衡点", () => {
  it("环节价值 = 到达概率 × [成功率 × 避免的后续时间 − 本级耗时]，并给出平衡点", () => {
    // 进程重调度 50%、1 小时，成功即恢复；失败走 CKPT 回滚 4 小时
    const ladder = makeLadder({
      process: { success: 0.5, hours: 1, failHours: 1, rollback: false },
      restart: { success: 1, hours: 4, failHours: 4, rollback: false },
    });
    expect(lossPerEvent(chain(ladder))).toBeCloseTo(1 + 0.5 * 4, 12);
    const process = valueOf(ladder, "process");
    // 去掉它每次要 4 小时；有它 3 小时：值 1 小时 = 1 × [0.5 × (4 − 0) − 1]
    expect(process.reach).toBe(1);
    expect(process.value).toBeCloseTo(1, 12);
    // 成功率 ≥ 耗时 ÷ 避免的后续时间 = 1 / 4 才不亏；耗时最多 0.5 × 4 = 2 小时
    expect(process.breakevenSuccess).toBeCloseTo(0.25, 6);
    expect(process.breakevenHours).toBeCloseTo(2, 6);
    expect(process.structural).toBe(false);
    // 兜底的最后一级不评价
    expect(valueOf(ladder, "restart")).toMatchObject({
      value: null,
      breakevenSuccess: null,
      reach: 0.5,
    });
    // 成功率低于平衡点：负收益
    const weak = makeLadder({
      process: { success: 0.2, hours: 1, failHours: 1, rollback: false },
      restart: { success: 1, hours: 4, failHours: 4, rollback: false },
    });
    expect(valueOf(weak, "process").value).toBeCloseTo(0.2 * 4 - 1, 12);
  });

  it("成功后并不避开后面的环节：结构性负收益，做到 100% 也不划算", () => {
    // 弹性恢复成功后仍要回滚，失败也是回滚：它只是多花了半小时
    const ladder = makeLadder({
      elastic: { success: 0.9, hours: 0.5, failHours: 0.5, then: "next" },
      restart: { success: 1, hours: 4, failHours: 4, rollback: false },
    });
    const elastic = valueOf(ladder, "elastic");
    expect(elastic.value).toBeCloseTo(-0.5, 12);
    expect(elastic.breakevenSuccess).toBeNull();
    expect(elastic.structural).toBe(true);
    // 只有不花时间才持平
    expect(elastic.breakevenHours).toBeCloseTo(0, 6);
  });

  it("接力参数：上一级成功后再做的回滚更快，弹性恢复才有价值", () => {
    const ladder = makeLadder({
      elastic: { success: 0.9, hours: 0.5, failHours: 0.5, then: "next" },
      restart: {
        success: 1,
        hours: 4,
        failHours: 4,
        rollback: false,
        // 弹性恢复换好资源后回滚只要 1 小时
        relay: { success: 1, hours: 1, failHours: 1 },
      },
    });
    const mode = chain(ladder);
    // 0.5 + 0.9 × 1 + 0.1 × 4 = 1.8 小时；没有弹性恢复是 4 小时
    expect(lossPerEvent(mode)).toBeCloseTo(1.8, 12);
    const elastic = valueOf(ladder, "elastic");
    expect(elastic.value).toBeCloseTo(2.2, 12);
    expect(elastic.structural).toBe(false);
    // 0.5 + p + (1 − p) × 4 = 4 → p = 1/6
    expect(elastic.breakevenSuccess).toBeCloseTo(1 / 6, 6);
    // 各级到达概率分成“失败后进入”和“接力进入”两股
    const restart = ladderOutcomes(mode).find((o) => o.level === "restart")!;
    expect(restart.reach).toBeCloseTo(1, 12);
    expect(restart.relayed).toBeCloseTo(0.9, 12);
    // 路径枚举与期望损失一致
    const paths = eventPaths(mode);
    expect(paths.reduce((sum, p) => sum + p.probability, 0)).toBeCloseTo(1, 12);
    expect(
      paths.reduce((sum, p) => sum + p.probability * p.lossHours, 0),
    ).toBeCloseTo(1.8, 12);
  });

  it("默认场景：现状里进程重调度不亏；有了成功即恢复的弹性恢复之后，240 秒的进程重调度反而多花时间", () => {
    const model = metModel(),
      baseline = systemStageValues(model, applyMeasures(model, new Set())),
      design = systemStageValues(model),
      level = (list: typeof design, id: string) =>
        list.find((v) => v.level === id)!;
    // 现状：失败不消耗时间，任何成功率都不亏，平衡点落在耗时上
    expect(level(baseline, "process").breakevenSuccess).toBe(0);
    expect(level(baseline, "process").value).toBeGreaterThan(0);
    expect(level(baseline, "process").breakevenTimeFactor).toBeCloseTo(4.32, 1);
    // 设计后：弹性恢复 60 秒、99% 成功且成功即恢复，后面要花的时间只有约 63 秒；
    // 进程重调度成功一次要 240 秒，比直接交给弹性恢复还慢，成功率做到 100% 也不划算
    expect(level(design, "process").value).toBeLessThan(0);
    expect(level(design, "process").value).toBeCloseTo(-0.0056, 3);
    expect(level(design, "process").breakevenSuccess).toBeNull();
    expect(level(design, "process").breakevenTimeFactor).toBeCloseTo(0.264, 2);
    expect(level(design, "process").structural).toBe(false);
    // 弹性恢复成功即恢复：不再是结构性负收益，是设计后最值钱的一级
    expect(level(design, "elastic")).toMatchObject({
      breakevenSuccess: 0,
      structural: false,
    });
    expect(level(design, "elastic").value).toBeCloseTo(0.0244, 3);
    expect(level(design, "elastic").value).toBeGreaterThan(
      level(design, "restart").value,
    );
    // 这一级的价值就是去掉它之后系统可用度的差
    const current = analyze(model).design.system.availability;
    for (const stage of design)
      expect(stage.value).toBeCloseTo(current - stage.availabilityWithout, 12);
    // 现状没有弹性恢复：不在表里
    expect(baseline.map((v) => v.level)).toEqual(["process", "restart"]);
  });

  it("接力参数在解析评估、快速求值和独立仿真里是同一口径，并随措施一起变化", () => {
    const model: CoreModel = coreModelSchema.parse({
      ...metModel(),
      schemaVersion: coreModelVersion,
    });
    // 没有弹性恢复时硬件故障后的回滚只有 80% 成功；弹性恢复换好资源后 99%
    for (const mode of model.modes)
      if (mode.kind !== "slow" && mode.ladder.restart.success > 0) {
        mode.ladder.restart.success = 0.8;
        mode.ladder.restart.relay = {
          success: 0.99,
          hours: mode.ladder.restart.hours,
          failHours: mode.ladder.restart.failHours,
        };
      }
    expect(coreModelSchema.safeParse(model).success).toBe(true);
    const enabled = new Set(
        model.measures.filter((m) => m.enabled).map((m) => m.id),
      ),
      parameters = applyMeasures(model),
      analytic = assess(model, parameters).system.availability;
    expect(createEvaluator(model)(enabled)).toBeCloseTo(analytic, 12);
    // “CKPT 回滚优化”把恢复时间设为 5 分钟：接力参数的耗时也跟着变，成功率保持各自的值
    const restart = parameters.modes.find((m) => m.id === "hbm-uce")!.ladder
      .restart;
    expect(restart.hours).toBeCloseTo(300 / 3600, 12);
    expect(restart.relay).toMatchObject({ success: 0.99 });
    expect(restart.relay!.hours).toBeCloseTo(300 / 3600, 12);
    expect(restart.success).toBe(0.8);
    // 弹性恢复现在有正的价值
    const elastic = systemStageValues(model, parameters).find(
      (v) => v.level === "elastic",
    )!;
    expect(elastic.value).toBeGreaterThan(0.05);
    expect(elastic.structural).toBe(false);
    // 独立仿真与解析一致。长尾（48 小时的漏检、4 小时的人工）会被 168 小时的窗口截断，
    // 与接力参数无关，这里把长尾缩短后再比
    for (const mode of model.modes) {
      mode.lateDetectHours = Math.min(mode.lateDetectHours, 1);
      mode.ladder.manual.hours = 0.5;
    }
    const short = applyMeasures(model),
      simulated = simulate(model, short, 3000, 11);
    expect(
      Math.abs(simulated.mean - assess(model, short).system.availability),
    ).toBeLessThan(4 * simulated.standardError + 0.003);
  });
});
