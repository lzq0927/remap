import { describe, expect, it } from "vitest";
import {
  analyze,
  applyMeasures,
  assess,
  coreModelSchema,
  defaultCoreModel,
  levelNamesOf,
  loadByStage,
  measureAvailable,
  modelHash,
  paramNamesOf,
  presetTopology,
  recoveryClassOf,
  recoveryLevels,
  recoveryMix,
  slotsOf,
  syncTopology,
  tenThousandCardScenario,
  topologyCounts,
  topologyInputs,
  topologyPresets,
  topologyScenario,
  verify,
} from "../src/index";

const none = <T extends Parameters<typeof applyMeasures>[0]>(model: T) =>
    applyMeasures(model, new Set()),
  only = (model: ReturnType<typeof topologyScenario>, ids: string[]) =>
    assess(model, applyMeasures(model, new Set(ids))).system;

describe("组网口径", () => {
  const model = topologyScenario(),
    counts = topologyCounts(model.topology!),
    base = assess(model, none(model)).system,
    design = assess(model).system;

  it("不影响原有口径：默认 50 万卡和万卡场景的结果、模型哈希都不变", () => {
    const before = defaultCoreModel(),
      hash = modelHash(before);
    topologyScenario();
    topologyScenario("pod16", 50);
    const after = defaultCoreModel(),
      d = analyze(after),
      t = analyze(tenThousandCardScenario());
    expect(after).toEqual(before);
    expect(modelHash(after)).toBe(hash);
    expect(after.topology).toBeUndefined();
    expect(d.baseline.system.availability).toBeCloseTo(0.5982, 4);
    expect(d.design.system.availability).toBeCloseTo(0.9598, 4);
    expect(d.baseline.system.mtbfHours * 60).toBeCloseTo(17, 1);
    expect(t.baseline.system.availability).toBeCloseTo(0.9815, 4);
    expect(t.design.system.availability).toBeCloseTo(0.9924, 4);
    expect(t.baseline.system.mtbfHours).toBeCloseTo(30, 1);
    // 原有口径的叫法、架构图位置也不变
    expect(levelNamesOf(after).elastic).toBe("弹性恢复");
    expect(slotsOf(after)).not.toContain("hi-one");
    expect(d.baseline.system.quietLoad).toBe(0);
  });

  it("能通过模型校验，全文不出现“光模块”", () => {
    for (const preset of topologyPresets)
      for (const tiers of [1, 50]) {
        const m = topologyScenario(preset.preset, tiers);
        expect(coreModelSchema.safeParse(m).success).toBe(true);
        expect(JSON.stringify(m)).not.toContain("光模块");
      }
    expect(model.modules.some((m) => m.id === "optical")).toBe(false);
    expect(model.measures.some((m) => m.id === "optical-reliability")).toBe(
      false,
    );
  });

  it("规模和部件数量由组网算出", () => {
    // 72 卡 pod：16 个 pod 一个超节点，万卡档 9 个超节点，50 万卡档 450 个
    expect(counts.cardsPerSupernode).toBe(1152);
    expect(counts.cards).toBe(10368);
    expect(counts.spareCards).toBe(1152);
    expect(model.scenario.cards).toBe(10368);
    expect(topologyCounts(presetTopology("pod72", 50)).cards).toBe(518400);
    // 16 卡 pod：超节点 352 卡，万卡档 30 个，50 万卡档 1500 个
    const p16 = topologyCounts(presetTopology("pod16", 1));
    expect(p16.cardsPerSupernode).toBe(352);
    expect(p16.cards).toBe(10560);
    expect(topologyCounts(presetTopology("pod16", 50)).cards).toBe(528000);
    // Hi-ONE 与 NPU 1:1；光链路 = 每卡条数 + 超节点对外条数摊到每卡
    const unit = (id: string) =>
      model.modules.find((m) => m.id === id)!.unitsPerCard;
    expect(unit("hi-one")).toBe(1);
    expect(unit("optical-link")).toBeCloseTo(2 + 256 / 1152, 10);
    expect(counts.links).toBe(23040);
    // 备卡不留冗余折扣，目标按“万卡档”的名义规模取
    expect(model.scenario.reserve).toBe(0);
    expect(model.scenario.target).toBeCloseTo(0.985, 6);
    expect(topologyScenario("pod72", 50).scenario.target).toBeCloseTo(0.95, 6);
  });

  it("失效率：Hi-ONE 50 FIT、光链路每条 1500 FIT，消除光链路问题后万卡 MTBF 30 小时", () => {
    const fit = (id: string) => model.modes.find((m) => m.id === id)!.fit;
    expect(fit("hi-one-fault")).toBe(topologyInputs.hiOneFit);
    expect(fit("link-fault")).toBe(topologyInputs.linkFit);
    // 按 1 万张卡、不计光链路：打断任务的故障合计 MTBF = 30 小时
    const at = structuredClone(model);
    at.scenario.cards = 10000;
    const result = assess(at, none(at)),
      link = result.modules.find((m) => m.id === "optical-link")!;
    expect(1 / (result.system.rate - link.interruptRate)).toBeCloseTo(30, 6);
  });

  it("现状 MTBF 约为消除光链路问题后的一半；50 万卡档 17 分钟多", () => {
    expect(base.mtbfHours).toBeCloseTo(14.47, 2);
    expect(only(model, ["link-protect"]).mtbfHours).toBeCloseTo(28.94, 2);
    const big = topologyScenario("pod72", 50);
    expect(assess(big, none(big)).system.mtbfHours * 60).toBeCloseTo(17.37, 2);
    // 16 卡 pod 没有换路重传：万卡档 MTBF 10 小时左右
    const p16 = topologyScenario("pod16", 1);
    expect(assess(p16, none(p16)).system.mtbfHours).toBeCloseTo(10, 1);
  });

  it("可用度由模型算出：万卡档 97.31% → 99.09%", () => {
    expect(base.availability).toBeCloseTo(0.9731, 4);
    expect(design.availability).toBeCloseTo(0.9909, 4);
    expect(design.availability).toBeGreaterThan(model.scenario.target);
    expect(design.mtbfHours).toBeCloseTo(42.3, 1);
    // 50 万卡档：现有措施做完仍达不到 95%
    const big = topologyScenario("pod72", 50);
    expect(assess(big, none(big)).system.availability).toBeCloseTo(0.4878, 4);
    expect(assess(big).system.availability).toBeCloseTo(0.8849, 4);
  });

  it("换路重传、降 lane 只在有冗余链路的组网里生效", () => {
    const p16 = topologyScenario("pod16", 1),
      protect = p16.measures.find((m) => m.id === "link-protect")!;
    expect(measureAvailable(p16, protect)).toBe(false);
    expect(protect.enabled).toBe(false);
    // 即使硬打开，引擎也不让它生效
    protect.enabled = true;
    expect(assess(p16).system.mtbfHours).toBeCloseTo(
      only(
        p16,
        p16.measures
          .filter((m) => m.enabled && m.id !== "link-protect")
          .map((m) => m.id),
      ).mtbfHours,
      10,
    );
    // 把组网改成有冗余链路后可用，并自动启用
    p16.topology!.linkProtection = true;
    syncTopology(p16);
    expect(measureAvailable(p16, protect)).toBe(true);
    expect(p16.measures.find((m) => m.id === "link-protect")!.enabled).toBe(
      true,
    );
  });

  it("换路重传计入性能损失：光链路故障不再打断任务，但每次仍有等效损失", () => {
    const I = topologyInputs,
      resolved = applyMeasures(model).modes.find((m) => m.id === "link-fault")!,
      replay = resolved.ladder.replay;
    expect(replay.success).toBe(I.linkProtectCoverage);
    // 一次无感恢复 = 切换 2 秒全损 + 降速 30 分钟损失 9.2%
    expect(replay.hours * replay.impact * 3600).toBeCloseTo(
      I.linkSwitchSeconds + I.linkDegradedSeconds * I.linkDegradedLoss,
      6,
    );
    const linkOf = (system: ReturnType<typeof assess>) =>
        system.modules.find((m) => m.id === "optical-link")!,
      after = linkOf(assess(model));
    expect(after.interruptRate).toBeCloseTo(0, 12);
    expect(after.rate).toBeGreaterThan(0);
    expect(after.load).toBeGreaterThan(0);
    expect(design.quietLoad).toBeGreaterThan(0);
  });

  it("中断口径：系统 MTBF 只数打断任务的故障，无感恢复的损失另计", () => {
    const result = assess(model);
    const interrupts = result.modules.reduce(
      (sum, m) => sum + m.interruptRate,
      0,
    );
    expect(result.system.rate).toBeCloseTo(interrupts, 12);
    expect(result.system.mtbfHours).toBeCloseTo(1 / interrupts, 8);
    expect(result.system.mttrHours).toBeCloseTo(
      (result.system.load - result.system.quietLoad) / result.system.rate,
      10,
    );
    // 可用度仍然用全部损失算
    expect(result.system.availability).toBeCloseTo(
      (1 - model.scenario.overhead) / (1 + result.system.load),
      10,
    );
  });

  it("恢复方式统计：各级占比相加为 1，各级损失相加等于系统故障损失", () => {
    for (const parameters of [none(model), applyMeasures(model)]) {
      const mix = recoveryMix(model, parameters),
        system = assess(model, parameters).system;
      expect(mix.levels.map((l) => l.level)).toEqual([...recoveryLevels]);
      expect(mix.levels.reduce((s, l) => s + l.share, 0)).toBeCloseTo(1, 10);
      expect(mix.levels.reduce((s, l) => s + l.load, 0)).toBeCloseTo(
        system.load,
        10,
      );
      for (const mode of mix.modes)
        if (mode.rate > 0)
          expect(
            recoveryLevels.reduce((s, l) => s + mode.shares[l], 0),
          ).toBeCloseTo(1, 10);
      // 不在无感恢复这一级恢复的故障，就是打断任务的故障
      const quiet = mix.levels.find((l) => l.level === "replay")!;
      expect(mix.rate - quiet.rate).toBeCloseTo(system.rate, 12);
    }
    const share = (parameters: ReturnType<typeof applyMeasures>) =>
        Object.fromEntries(
          recoveryMix(model, parameters).levels.map((l) => [l.level, l.share]),
        ),
      before = share(none(model)),
      after = share(applyMeasures(model));
    // 现状以任务级恢复为主，方案后以无感恢复和 step 级恢复为主
    expect(before.restart).toBeCloseTo(0.683, 3);
    expect(before.process).toBe(0);
    expect(after.replay).toBeCloseTo(0.604, 3);
    expect(after.process).toBeCloseTo(0.392, 3);
    expect(after.restart + after.manual).toBeLessThan(0.005);
  });

  it("恢复分五级：无感、step 级、进程级、任务级、人工；措施按它改的那一级归类", () => {
    const names = levelNamesOf(model);
    expect(recoveryLevels.map((l) => names[l])).toEqual([
      "无感恢复",
      "step 级恢复",
      "进程级恢复",
      "任务级恢复",
      "人工恢复",
    ]);
    expect(paramNamesOf(model)["process.success"]).toContain("step 级恢复");
    const klass = (id: string) =>
      recoveryClassOf(model.measures.find((m) => m.id === id)!);
    expect(klass("link-protect")).toBe("replay");
    expect(klass("elastic-recover")).toBe("process");
    expect(klass("fast-recover")).toBe("elastic");
    expect(klass("fast-checkpoint")).toBe("restart");
    expect(klass("fault-agent")).toBe("manual");
    expect(klass("aicore-screening")).toBeNull();
    // 环节统计也用这套叫法
    const stages = loadByStage(assess(model), names).map((s) => s.name);
    expect(stages).toContain("无感恢复");
    expect(stages).not.toContain("就地恢复");
  });

  it("不再按恢复域折算：打断任务的故障系数都是 1", () => {
    for (const mode of model.modes)
      if (mode.kind !== "slow") expect(mode.impact).toBe(1);
  });

  it("改组网后数量、规模和目标跟着变", () => {
    const m = topologyScenario();
    m.topology!.supernodes = 90;
    m.topology!.linksPerCard = 4;
    syncTopology(m);
    expect(m.scenario.cards).toBe(103680);
    expect(m.scenario.target).toBeCloseTo(0.97, 6);
    expect(m.modules.find((x) => x.id === "optical-link")!.unitsPerCard).toBe(
      4 + 256 / 1152,
    );
    // 光链路多了，现状 MTBF 变短
    const next = assess(m, none(m)).system,
      ref = topologyScenario("pod72", 10);
    expect(next.mtbfHours).toBeLessThan(
      assess(ref, none(ref)).system.mtbfHours,
    );
  });

  it("仿真与解析一致：中断次数只数打断任务的", () => {
    const v = verify(model, { trials: 2000, seed: 7 });
    expect(v.design.mean).toBeCloseTo(design.availability, 3);
    expect(v.design.mtbfHours / design.mtbfHours).toBeGreaterThan(0.95);
    expect(v.design.mtbfHours / design.mtbfHours).toBeLessThan(1.05);
  });
});
