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
  shapley,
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

  it("现状系统 MTBF 正好是给定的 30 小时，检查点开销 4 ÷ 604，可用度 98.15%", () => {
    const s = a.baseline.system;
    expect(s.mtbfHours).toBeCloseTo(tenThousandInputs.mtbfHours, 9);
    expect(s.overhead).toBeCloseTo(4 / 604, 12);
    expect(s.availability).toBeCloseTo(0.9815, 4);
    expect(s.mttrHours * 60).toBeCloseTo(21.8, 1);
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

  it("方案做完到 99.24%：MTBF 约 53 小时、MTTR 约 3 分钟，检查点开销不变", () => {
    const s = a.design.system;
    expect(s.availability).toBeCloseTo(0.9924, 4);
    expect(s.availability).toBeGreaterThan(model.scenario.target);
    expect(s.mtbfHours).toBeCloseTo(52.7, 1);
    expect(s.mttrHours * 60).toBeCloseTo(3.06, 2);
    expect(s.overhead).toBeCloseTo(4 / 604, 12);
    expect(a.recommendation.kind).toBe("met");
    // 方案里没有只改公共开销的措施，组合收益是组件级、系统级两段
    expect(model.measures.some((m) => pathStageOf(m) === "overhead")).toBe(
      false,
    );
  });

  it("故障快恢拆成光模块和系统级两项，作用范围不重叠、合起来与原来相同", () => {
    const optical = model.measures.find((m) => m.id === "optical-recover")!,
      rest = model.measures.find((m) => m.id === "elastic-recover")!,
      original = defaultCoreModel().measures.find(
        (m) => m.id === "elastic-recover",
      )!;
    expect(optical.name).toBe("光模块故障快恢");
    expect(rest.name).toBe("系统级快恢");
    expect(optical.modeIds).toEqual(["optical-fault"]);
    expect(rest.modeIds).not.toContain("optical-fault");
    expect([...optical.modeIds, ...rest.modeIds].sort()).toEqual(
      [...original.modeIds].sort(),
    );
    expect(optical.effects).toEqual(original.effects);
    expect(rest.effects).toEqual(original.effects);
  });

  it("全部措施一起公平分摊：各项相加等于总提升，光模块两条路径合计约 0.13 个百分点", () => {
    const ids = enabled(model),
      share = shapley(model, ids),
      of = (id: string) => share.values.get(id)! * 100,
      layer = (name: string) =>
        ids
          .filter(
            (id) =>
              layerOf(model.measures.find((m) => m.id === id)!.category) ===
              name,
          )
          .reduce((sum, id) => sum + of(id), 0);
    expect(share.exact).toBe(true);
    expect(layer("component") + layer("system")).toBeCloseTo(
      (a.design.system.availability - a.baseline.system.availability) * 100,
      9,
    );
    expect(layer("component")).toBeCloseTo(0.316, 3);
    expect(layer("system")).toBeCloseTo(0.775, 3);
    // 光模块：换 Hi-One（降故障率）+ 光模块故障快恢（降单次损失）
    expect(of("optical-reliability")).toBeCloseTo(0.082, 3);
    expect(of("optical-recover")).toBeCloseTo(0.045, 3);
    // 两条路径合计不超过光模块现状的全部损失
    const loss = a.baseline.modules.find((m) => m.id === "optical")!;
    expect(of("optical-reliability") + of("optical-recover")).toBeLessThan(
      (loss.lossHoursPerWeek / 168) * 100,
    );
    expect(of("elastic-recover")).toBeGreaterThan(of("sdc-detection"));
  });

  it("只改公共开销的措施会单列第三段（方案外另加一项时）", () => {
    const extra = structuredClone(model);
    extra.measures.push({
      ...structuredClone(
        extra.measures.find((m) => m.id === "fast-checkpoint")!,
      ),
      id: "save-faster",
      name: "保存加速",
      modeIds: [],
      effects: [{ param: "overhead", op: "set", value: 0.001 }],
    });
    const ids = enabled(extra),
      path = priorityPath(extra, 60, new Set(ids), "equal", true),
      order = path.steps.map((s) =>
        pathStageOf(extra.measures.find((m) => m.id === s.id)!),
      );
    expect(order).toEqual([
      ...order.filter((s) => s === "component"),
      ...order.filter((s) => s === "system"),
      "overhead",
    ]);
    expect(path.steps.at(-1)!.id).toBe("save-faster");
    expect(path.steps.at(-1)!.availability).toBeCloseTo(
      assess(extra).system.availability,
      12,
    );
  });

  it("去掉任何一项仍高于目标；影响最大的是系统级快恢和静默故障在线检测", () => {
    const need = necessity(model, enabled(model));
    expect(need.every((n) => n.without > model.scenario.target)).toBe(true);
    expect(
      [...need]
        .sort((x, y) => y.drop - x.drop)
        .slice(0, 2)
        .map((n) => n.id),
    ).toEqual(["elastic-recover", "sdc-detection"]);
  });

  it("只做组件级 98.71%、只做系统级 99.14%，各自都过目标；网络侧三项按指定目标固定", () => {
    const only = (keep: boolean) => {
      const part = structuredClone(model);
      for (const m of part.measures)
        if ((layerOf(m.category) === "component") !== keep) m.enabled = false;
      return assess(part).system.availability;
    };
    expect(only(true)).toBeCloseTo(0.9871, 4);
    expect(only(false)).toBeCloseTo(0.9914, 4);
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
