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
  measureGroupNames,
  measureGroupOf,
  modelHash,
  paramNamesOf,
  presetTopology,
  priorityPath,
  quietName,
  recoveryClassOf,
  recoveryClasses,
  recoveryLevels,
  recoveryMix,
  slotsOf,
  syncTopology,
  tenThousandCardScenario,
  topologyCounts,
  topologyFamilies,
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

  it("典型组网：给定、参考设计、业界、未来方向都有，每种都写明几层、怎么连", () => {
    for (const family of topologyFamilies)
      expect(topologyPresets.some((p) => p.family === family)).toBe(true);
    expect(topologyPresets.map((p) => p.preset)).toEqual(
      expect.arrayContaining(["pod72", "pod16", "atlas950", "meta-dsf"]),
    );
    for (const preset of topologyPresets) {
      expect(preset.layers.length).toBeGreaterThan(0);
      expect(preset.source.length).toBeGreaterThan(0);
      expect(preset.connections.length).toBeGreaterThan(0);
      for (const link of preset.connections)
        expect(link.pattern.length).toBeGreaterThan(0);
      // 光链路都绑在“光链路”模块上，电互联不单独计链路故障
      for (const link of preset.connections)
        expect(link.moduleId).toBe(
          link.medium === "optical" && link.count > 0
            ? "optical-link"
            : undefined,
        );
    }
    // Atlas 950（取自参考仓库 aidc）：每柜 64 卡、16 柜 1024 卡；每超节点 2048 条柜间光链路，全部带 2+2 保护
    const atlas = topologyCounts(presetTopology("atlas950", 1)),
      row = (id: string) => atlas.connections.find((c) => c.id === id)!,
      part = (id: string) => atlas.parts.find((p) => p.id === id)!;
    expect(atlas.cardsPerSupernode).toBe(1024);
    expect(atlas.cards).toBe(10240);
    expect(row("l1").medium).toBe("electrical");
    expect(row("l2").perSupernode).toBe(2048);
    expect(row("l2").protected).toBe(true);
    expect(part("l1-blade").perSupernode).toBe(64);
    expect(part("l2-switch").perSupernode).toBe(16);
    expect(part("optic").perSupernode).toBe(4096);
    expect(atlas.protectedShare).toBe(1);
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
    // 部件表、连接表里绑定到模块的行决定模块数量：Hi-ONE 与 NPU 1:1；光链路各层折合到每卡后相加
    const unit = (id: string) =>
      model.modules.find((m) => m.id === id)!.unitsPerCard;
    expect(unit("hi-one")).toBe(1);
    expect(unit("optical-link")).toBeCloseTo(2 + 256 / 1152, 10);
    expect(counts.links).toBe(23040);
    expect(counts.linksPerCard).toBeCloseTo(2 + 256 / 1152, 10);
    expect(counts.protectedShare).toBe(1);
    expect(p16.linksPerCard).toBeCloseTo((22 * 56 + 32) / 352, 10);
    expect(p16.protectedShare).toBe(0);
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
    // 只加换路重传与降 lane：能接住 76% 的光链路故障
    expect(only(model, ["link-protect"]).mtbfHours).toBeCloseTo(23.34, 2);
    const big = topologyScenario("pod72", 50);
    expect(assess(big, none(big)).system.mtbfHours * 60).toBeCloseTo(17.37, 2);
    // 16 卡 pod 没有换路重传：万卡档 MTBF 10 小时左右
    const p16 = topologyScenario("pod16", 1);
    expect(assess(p16, none(p16)).system.mtbfHours).toBeCloseTo(10.86, 2);
  });

  it("可用度由模型算出：万卡档 97.31% → 99.14%", () => {
    expect(base.availability).toBeCloseTo(0.9731, 4);
    expect(design.availability).toBeCloseTo(0.9914, 4);
    expect(design.availability).toBeGreaterThan(model.scenario.target);
    expect(design.mtbfHours).toBeCloseTo(57.3, 1);
    // 10 万卡档达到 97%；20 万、50 万卡档现有措施做完仍达不到目标
    const at = (tiers: number) => {
      const m = topologyScenario("pod72", tiers);
      return {
        before: assess(m, none(m)).system.availability,
        after: assess(m).system.availability,
        target: m.scenario.target,
      };
    };
    expect(at(10).after).toBeCloseTo(0.9739, 4);
    expect(at(10).after).toBeGreaterThan(at(10).target);
    expect(at(20).after).toBeCloseTo(0.9552, 4);
    expect(at(20).after).toBeLessThan(at(20).target);
    expect(at(50).before).toBeCloseTo(0.4878, 4);
    expect(at(50).after).toBeCloseTo(0.9032, 4);
  });

  it("换路重传、降 lane 只对带冗余保护的光链路生效，适用范围取带保护的占比", () => {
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
    // 把超节点内那一层改成带保护：可用，自动启用，适用范围 = 带保护的条数占比
    p16.topology!.connections[0].protected = true;
    syncTopology(p16);
    const next = p16.measures.find((m) => m.id === "link-protect")!;
    expect(measureAvailable(p16, next)).toBe(true);
    expect(next.enabled).toBe(true);
    expect(next.applicability).toBeCloseTo((22 * 56) / (22 * 56 + 32), 10);
    // NVL72 一类：GPU 到 Leaf 的单链路换不了路，只有一半光链路带保护
    const nvl = topologyScenario("nvl72", 1);
    expect(
      nvl.measures.find((m) => m.id === "link-protect")!.applicability,
    ).toBeCloseTo(0.5, 10);
  });

  it("无感恢复计入性能损失：接住的光链路故障不打断任务，但每次仍有等效损失", () => {
    const I = topologyInputs,
      resolved = applyMeasures(model).modes.find((m) => m.id === "link-fault")!,
      quiet = resolved.quiet!;
    expect(quiet.success).toBe(I.linkProtectCoverage);
    // 一次无感恢复 = 切换 2 秒全损 + 降速 30 分钟损失 9.2%
    expect(quiet.hours * quiet.impact * 3600).toBeCloseTo(
      I.linkSwitchSeconds + I.linkDegradedSeconds * I.linkDegradedLoss,
      6,
    );
    const linkOf = (system: ReturnType<typeof assess>) =>
        system.modules.find((m) => m.id === "optical-link")!,
      before = linkOf(assess(model, none(model))),
      after = linkOf(assess(model));
    expect(after.rate).toBeCloseTo(before.rate, 12);
    expect(after.interruptRate).toBeCloseTo(
      before.rate * (1 - I.linkProtectCoverage),
      12,
    );
    expect(design.quietLoad).toBeGreaterThan(0);
    // 现状没有任何无感恢复：故障模式上不带这条分支
    expect(model.modes.every((m) => m.quiet === undefined)).toBe(true);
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

  it("恢复方式统计：六类占比相加为 1，各类损失相加等于系统故障损失", () => {
    for (const parameters of [none(model), applyMeasures(model)]) {
      const mix = recoveryMix(model, parameters),
        system = assess(model, parameters).system;
      expect(mix.levels.map((l) => l.level)).toEqual([...recoveryClasses]);
      expect(mix.levels.reduce((s, l) => s + l.share, 0)).toBeCloseTo(1, 10);
      expect(mix.levels.reduce((s, l) => s + l.load, 0)).toBeCloseTo(
        system.load,
        10,
      );
      for (const mode of mix.modes)
        if (mode.rate > 0)
          expect(
            recoveryClasses.reduce((s, l) => s + mode.shares[l], 0),
          ).toBeCloseTo(1, 10);
      // 没被无感恢复接住的故障，就是打断任务的故障
      const quiet = mix.levels.find((l) => l.level === "quiet")!;
      expect(mix.rate - quiet.rate).toBeCloseTo(system.rate, 12);
    }
    // 现状只有进程级、任务级和人工（亚健康降速记在无感里），以任务级恢复为主
    const before = Object.fromEntries(
      recoveryMix(model, none(model)).levels.map((l) => [l.level, l.share]),
    );
    expect(before.restart).toBeCloseTo(0.683, 3);
    expect(before.elastic).toBeCloseTo(0.289, 3);
    expect(before.replay).toBe(0);
    expect(before.process).toBe(0);
  });

  it("两种给定组网的恢复方式占比由模型算出，与用户给的占比对得上", () => {
    const expected = {
      // 72 卡 pod：给定 71% / 10% / 18% / 0~1% / 1%
      pod72: {
        quiet: 0.708,
        replay: 0.105,
        process: 0.176,
        elastic: 0.003,
        restart: 0.008,
      },
      // 16 卡 pod（352 卡超节点）：给定 21% / 8% / 70% / 0~1% / 1%
      pod16: {
        quiet: 0.197,
        replay: 0.077,
        process: 0.711,
        elastic: 0.004,
        restart: 0.01,
      },
    } as const;
    for (const [preset, shares] of Object.entries(expected)) {
      const m = topologyScenario(preset, 1),
        mix = Object.fromEntries(
          recoveryMix(m).levels.map((l) => [l.level, l.share]),
        ),
        given = topologyInputs.recoveryTargets[preset];
      for (const [level, value] of Object.entries(shares)) {
        expect(mix[level]).toBeCloseTo(value, 3);
        // 与给定值相差不超过 2 个百分点
        expect(
          Math.abs(mix[level] - given[level as keyof typeof given]!),
        ).toBeLessThan(0.02);
      }
      expect(mix.manual).toBeLessThan(0.001);
      // 占比基本不随规模变（只有机房供电这类固定数量的部件占比略有不同）
      const big = recoveryMix(topologyScenario(preset, 50)).levels;
      for (const level of big)
        expect(level.share).toBeCloseTo(mix[level.level], 3);
    }
  });

  it("部件、故障与措施的对应：光链路无保护时走弹性恢复，有保护时大部分无感", () => {
    const row = (preset: string, id: string) =>
      recoveryMix(topologyScenario(preset, 1)).modes.find((m) => m.id === id)!
        .shares;
    expect(row("pod16", "link-fault").quiet).toBe(0);
    expect(row("pod16", "link-fault").process).toBeCloseTo(0.99, 6);
    expect(row("pod72", "link-fault").quiet).toBeCloseTo(0.76, 6);
    expect(row("pod72", "link-fault").process).toBeCloseTo(0.24 * 0.99, 6);
    // HBM：60% 在线修复（无感），余下的 80% 重算这个 step，再余下的换资源
    const hbm = row("pod72", "hbm-uce");
    expect(hbm.quiet).toBeCloseTo(0.6, 6);
    expect(hbm.replay).toBeCloseTo(0.4 * 0.8, 6);
    expect(hbm.process).toBeCloseTo(0.4 * 0.2 * 0.99, 6);
    // 软件故障换资源解决不了：不走弹性恢复
    expect(row("pod72", "software-fault").process).toBe(0);
    // 亚健康降速不打断任务，整体记在无感恢复
    expect(row("pod72", "node-slow").quiet).toBe(1);
  });

  it("恢复分六类；措施按它管的恢复方式分组，收益分开算、相加等于总提升", () => {
    const names = levelNamesOf(model);
    expect(quietName).toBe("无感恢复");
    expect(recoveryLevels.map((l) => names[l])).toEqual([
      "step 级恢复",
      "弹性恢复",
      "进程级恢复",
      "任务级恢复",
      "人工恢复",
    ]);
    expect(paramNamesOf(model)["process.success"]).toContain("弹性恢复");
    expect(paramNamesOf(model)["quiet.success"]).toContain("无感恢复");
    const klass = (id: string) =>
        recoveryClassOf(model.measures.find((m) => m.id === id)!),
      group = (id: string) =>
        measureGroupOf(model.measures.find((m) => m.id === id)!);
    expect(klass("link-protect")).toBe("quiet");
    expect(klass("quiet-memory")).toBe("quiet");
    expect(klass("step-recompute")).toBe("replay");
    expect(klass("elastic-recover")).toBe("process");
    expect(klass("fast-recover")).toBe("elastic");
    expect(klass("fast-checkpoint")).toBe("restart");
    expect(klass("fault-agent")).toBe("manual");
    expect(klass("aicore-screening")).toBeNull();
    expect(group("aicore-screening")).toBe("component");
    expect(group("sdc-detection")).toBe("detect");
    // 每一类恢复方式都有自己的措施
    const enabled = model.measures.filter((m) => m.enabled);
    for (const key of recoveryClasses)
      expect(enabled.some((m) => measureGroupOf(m) === key)).toBe(true);
    // 各项的分摊值相加等于方案的总提升；按组小计
    const path = priorityPath(
        model,
        60,
        new Set(enabled.map((m) => m.id)),
        "equal",
        true,
      ),
      totals = new Map<string, number>();
    for (const step of path.steps) {
      const key = measureGroupNames[group(step.id)];
      totals.set(key, (totals.get(key) ?? 0) + step.gain);
    }
    expect([...totals.values()].reduce((s, v) => s + v, 0)).toBeCloseTo(
      design.availability - base.availability,
      8,
    );
    expect(totals.get("弹性恢复")).toBeCloseTo(0.0053, 4);
    expect(totals.get("无感恢复")).toBeCloseTo(0.0032, 4);
    expect(totals.get("step 级恢复")).toBeCloseTo(0.001, 4);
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
    m.topology!.connections.find((c) => c.id === "l2")!.count = 4;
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
    // 去掉 Hi-ONE 这一行：模块还在，但不再产生故障
    m.topology!.parts = m.topology!.parts.filter((p) => p.id !== "hi-one");
    syncTopology(m);
    expect(
      assess(m, none(m)).modules.find((x) => x.id === "hi-one")!.rate,
    ).toBeLessThan(1e-9);
  });

  it("仿真与解析一致：中断次数只数打断任务的", () => {
    const v = verify(model, { trials: 2000, seed: 7 });
    expect(v.design.mean).toBeCloseTo(design.availability, 3);
    expect(v.design.mtbfHours / design.mtbfHours).toBeGreaterThan(0.95);
    expect(v.design.mtbfHours / design.mtbfHours).toBeLessThan(1.05);
  });
});
