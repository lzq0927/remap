import { describe, expect, it } from "vitest";
import {
  analyze,
  applyMeasures,
  assess,
  coreModelSchema,
  defaultCoreModel,
  layerOf,
  necessity,
  pathStageOf,
  priorityPath,
  tenThousandCardScenario,
  tenThousandInputs,
  verify,
} from "../src/index";

const enabled = (model: ReturnType<typeof defaultCoreModel>) =>
  model.measures.filter((m) => m.enabled).map((m) => m.id);

describe("1 万卡场景", () => {
  const model = tenThousandCardScenario(),
    a = analyze(model);

  it("是独立的输入：不改默认 50 万卡模型，默认结果保持 59.82% → 95.98%", () => {
    const before = defaultCoreModel();
    tenThousandCardScenario();
    const after = defaultCoreModel(),
      d = analyze(after);
    expect(after).toEqual(before);
    expect(after.scenario.cards).toBe(500000);
    expect(d.baseline.system.availability).toBeCloseTo(0.5982, 4);
    expect(d.design.system.availability).toBeCloseTo(0.9598, 4);
    // 默认场景没有只改公共开销的措施，组合收益仍是组件级、系统级两段
    expect(after.measures.some((m) => pathStageOf(m) === "overhead")).toBe(
      false,
    );
    const path = priorityPath(after, 60, new Set(enabled(after)), "equal");
    expect(path.steps.map((s) => layerOf(s.category))).toEqual(
      path.steps.map((s) =>
        pathStageOf(after.measures.find((m) => m.id === s.id)!),
      ),
    );
  });

  it("符合模型格式，规模、目标和不设备卡按给定", () => {
    expect(coreModelSchema.safeParse(model).success).toBe(true);
    expect(model.scenario.cards).toBe(10000);
    expect(model.scenario.target).toBe(0.985);
    expect(model.scenario.reserve).toBe(0);
    expect(model.measures.some((m) => m.id === "tolerant-fabric")).toBe(false);
    expect(
      model.modes.filter((m) => m.kind !== "slow").every((m) => m.impact === 1),
    ).toBe(true);
  });

  it("现状系统 MTBF 正好是给定的 30 小时，可用度 97.13%", () => {
    const s = a.baseline.system;
    expect(s.mtbfHours).toBeCloseTo(tenThousandInputs.mtbfHours, 9);
    expect(s.availability).toBeCloseTo(0.9713, 4);
    expect(s.mttrHours * 60).toBeCloseTo(21.8, 1);
    expect(s.overhead).toBeCloseTo(0.017, 12);
  });

  it("光模块 MTBF 从 30 小时到 1200 小时，已吸收的那部分不产生损失", () => {
    const optical = (set?: Set<string>) =>
        assess(model, applyMeasures(model, set)).modules.find(
          (m) => m.id === "optical",
        )!,
      now = optical(new Set()),
      next = optical(new Set(["optical-reliability"]));
    expect(now.mtbfHours).toBeCloseTo(30, 9);
    expect(next.mtbfHours).toBeCloseTo(1200, 9);
    const absorbed = now.modes.find((m) => m.id === "optical-absorbed")!;
    expect(absorbed.rate / now.rate).toBeCloseTo(0.75, 12);
    expect(absorbed.lossHours).toBe(0);
  });

  it("方案做完到 98.60%：MTBF 约 53 小时、MTTR 约 3 分钟、开销 1.3%", () => {
    const s = a.design.system;
    expect(s.availability).toBeCloseTo(0.986, 3);
    expect(s.availability).toBeGreaterThan(model.scenario.target);
    expect(s.availability).toBeLessThan(0.99);
    expect(s.mtbfHours).toBeCloseTo(52.7, 1);
    expect(s.mttrHours * 60).toBeCloseTo(3.06, 2);
    expect(s.overhead).toBeCloseTo(0.013, 12);
    expect(a.recommendation.kind).toBe("met");
  });

  it("组合收益分三段：组件级、系统级、公共开销，各段相加等于总提升", () => {
    const ids = enabled(model),
      path = priorityPath(model, 60, new Set(ids), "equal", true),
      stage = (id: string) =>
        pathStageOf(model.measures.find((m) => m.id === id)!),
      gain = (name: string) =>
        path.steps
          .filter((s) => stage(s.id) === name)
          .reduce((sum, s) => sum + s.gain, 0);
    expect(path.steps.map((s) => s.id)).toHaveLength(ids.length);
    // 先组件级，再系统级，最后公共开销
    const order = path.steps.map((s) => stage(s.id));
    expect(order).toEqual([
      ...order.filter((s) => s === "component"),
      ...order.filter((s) => s === "system"),
      ...order.filter((s) => s === "overhead"),
    ]);
    expect(path.steps.filter((s) => stage(s.id) === "overhead")).toEqual([
      expect.objectContaining({ id: "ckpt-overhead" }),
    ]);
    expect(gain("component") * 100).toBeCloseTo(0.56, 2);
    expect(gain("system") * 100).toBeCloseTo(0.52, 2);
    expect(gain("overhead") * 100).toBeCloseTo(0.4, 2);
    expect(gain("component") + gain("system") + gain("overhead")).toBeCloseTo(
      a.design.system.availability - a.baseline.system.availability,
      12,
    );
  });

  it("缺一不可的是静默故障在线检测、故障快恢、检查点保存开销优化", () => {
    const must = necessity(model, enabled(model))
      .filter((n) => n.must)
      .map((n) => n.id);
    expect(must.sort()).toEqual(
      ["ckpt-overhead", "elastic-recover", "sdc-detection"].sort(),
    );
    expect(model.measures.find((m) => m.id === "elastic-recover")!.name).toBe(
      "故障快恢",
    );
  });

  it("只做组件级到不了目标；分配里网络侧三项按指定目标固定", () => {
    const only = structuredClone(model);
    for (const m of only.measures)
      if (layerOf(m.category) !== "component") m.enabled = false;
    expect(assess(only).system.availability).toBeLessThan(
      model.scenario.target,
    );
    const pinned = new Map(
      a.allocation.modules
        .filter((m) => m.pinned)
        .map((m) => [m.id, m.availability]),
    );
    expect([...pinned.keys()].sort()).toEqual(
      ["iod-l1", "l2-fabric", "optical", "site-power"].sort(),
    );
    expect(pinned.get("optical")).toBeCloseTo(0.9999, 12);
    // 网络侧三项合起来是 50 万卡 98% 折算到万卡的 99.96%
    const load = ["iod-l1", "l2-fabric", "optical"].reduce(
      (sum, id) => sum + (1 / pinned.get(id)! - 1),
      0,
    );
    expect(1 / (1 + load)).toBeCloseTo(1 / (1 + (1 / 0.98 - 1) / 50), 12);
  });

  it("仿真：窗口达标比例高于要求的 80%，解析与仿真一致", () => {
    const v = verify(model, { trials: 4000, seed: 20261126 });
    expect(v.design.mean).toBeCloseTo(a.design.system.availability, 3);
    expect(v.design.passRatio).toBeGreaterThan(0.9);
    expect(
      v.checks
        .filter((c) => c.id !== "evidence")
        .every((c) => c.state === "pass"),
    ).toBe(true);
  });
});
