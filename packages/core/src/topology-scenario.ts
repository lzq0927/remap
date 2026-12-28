import { defaultCoreModel } from "./defaults";
import {
  parseCoreModel,
  recoveryLevels,
  type CoreModel,
  type FaultMode,
  type Measure,
  type MeasureEffect,
} from "./model";
import { applyMeasures, assess } from "./assess";
import {
  presetTopology,
  syncTopology,
  tierCards,
  topologyCounts,
} from "./topology";

/** 组网口径的给定输入与假设；改这里即可重新标定。 */
export const topologyInputs = {
  /** 目标：1 万卡 98.5%、10 万卡 97%、50 万卡 95%（沿用用户此前给定的对照）。 */
  targetCurve: [
    { cards: 10000, target: 0.985 },
    { cards: 100000, target: 0.97 },
    { cards: 500000, target: 0.95 },
  ],
  /**
   * 消除光链路问题之后的系统 MTBF：万卡 30 小时（10 万卡 3 小时、20 万卡 1.5 小时、50 万卡 0.6 小时，
   * 与卡数成反比；用户 2026-12-28 给定）。折合每卡 3333 FIT，含 Hi-ONE。
   */
  clearedMtbfHours: 30,
  /** Hi-ONE：下一代现状就用它，每个 50 FIT（用户给定）；数量由组网给出，默认与 NPU 1:1。 */
  hiOneFit: 50,
  /** 光链路：按以前代际的统计（脏污等），每条 1500 FIT（用户给定）。 */
  linkFit: 1500,
  /** 检查点：每 10 分钟保存一次，每次阻塞 4 秒（用户给定），公共开销 0.66%，方案里不改。 */
  checkpointIntervalSeconds: 600,
  checkpointBlockSeconds: 4,
  /**
   * 换路重传与降 lane 的性能损失：切换 2 秒，之后降速运行 30 分钟、期间损失 9.2% 的产能
   * （取自扩展机制库“网络绕行与降级运行”，待用实测替换）。
   */
  linkSwitchSeconds: 2,
  linkDegradedSeconds: 1800,
  linkDegradedLoss: 0.092,
  /** 换路重传与降 lane 能接住的光链路故障比例：按用户“消除光链路问题”的口径取 100%。 */
  linkProtectCoverage: 1,
} as const;

const fixed = (value: number, digits = 0) => value.toFixed(digits);
const pct = (value: number, digits = 1) => (value * 100).toFixed(digits) + "%";

/** 恢复链两个档位互换（故障模式的阶梯和措施的效果一起换）。 */
function swapLevels(model: CoreModel, a: "process", b: "elastic") {
  for (const mode of model.modes) {
    const ladder = mode.ladder,
      keep = ladder[a];
    ladder[a] = ladder[b];
    ladder[b] = keep;
  }
  const swap = (param: string) =>
    param.startsWith(a + ".")
      ? b + param.slice(a.length)
      : param.startsWith(b + ".")
        ? a + param.slice(b.length)
        : param;
  for (const measure of model.measures)
    for (const effect of measure.effects)
      effect.param = swap(effect.param) as MeasureEffect["param"];
}

/**
 * 组网口径的场景：以默认 50 万卡模型的故障库、恢复链和措施库为底，按组网重新搭。
 * 与默认场景、1 万卡场景都是独立的输入：不改它们，也不会自动套用到已保存的模型上。
 *
 * 与原口径的差别：
 * - 先定组网：pod、超节点、超节点数决定集群规模，Hi-ONE 和光链路的数量也由组网给出。
 * - 互联拆成两个对象：Hi-ONE（每个 50 FIT，现状就用它）和光链路（每条 1500 FIT）。
 * - 现状没有换路重传和降 lane，光链路故障直接打断任务；有冗余链路的组网加上这两项机制后，
 *   光链路故障改为无感恢复，不再打断任务，只计切换和降速期间的性能损失。
 * - 其余故障率在 50 万卡基线上统一乘一个系数，使“消除光链路问题后”的万卡 MTBF 是给定的 30 小时。
 * - 不再按恢复域折算：中断类和静默故障一次按打断整个任务计（系数 1），损失多少看它在恢复链的哪一级恢复。
 * - 恢复链五级改叫无感 / step 级 / 进程级 / 任务级 / 人工恢复，粒度从小到大依次尝试；
 *   系统 MTBF 只数打断任务的故障，无感恢复的不算。
 */
export function topologyScenario(preset = "pod72", tiers = 1): CoreModel {
  const I = topologyInputs,
    model = defaultCoreModel();
  model.scenario.targetCurve = I.targetCurve.map((p) => ({ ...p }));
  model.scenario.reserve = 0;
  const overhead =
    I.checkpointBlockSeconds /
    (I.checkpointIntervalSeconds + I.checkpointBlockSeconds);
  model.scenario.overhead = overhead;
  // 不按恢复域折算：打断任务的故障系数都是 1；亚健康保留性能损失系数
  for (const mode of model.modes) if (mode.kind !== "slow") mode.impact = 1;
  // 原来的“进程重调度”归进程级，“弹性恢复”归 step 级；step 级粒度更小，排在前面先试
  swapLevels(model, "process", "elastic");

  // ---------- 互联：Hi-ONE 与光链路 ----------
  const at = model.modules.findIndex((m) => m.id === "optical"),
    template = model.modes.find((m) => m.id === "fabric-fault")!,
    hard = (
      id: string,
      moduleId: string,
      name: string,
      fit: number,
      evidence: string,
    ): FaultMode => ({
      ...structuredClone(template),
      id,
      moduleId,
      name,
      fit,
      evidence,
    });
  model.modules.splice(
    at,
    1,
    {
      ...model.modules[at],
      id: "hi-one",
      name: "Hi-ONE",
      anchor: "hi-one",
      unitSource: "hi-one",
      note: `每个 ${I.hiOneFit} FIT，下一代现状就用它（用户给定）。数量取自组网，默认与 NPU 1:1`,
    },
    {
      ...model.modules[at],
      id: "optical-link",
      name: "光链路",
      anchor: "optical",
      unitSource: "link",
      note: `每条 ${I.linkFit} FIT，取自以前代际的统计（脏污等；用户给定）。条数取自组网：每卡的条数加上超节点对外的条数`,
    },
  );
  const fabric = model.modules.find((m) => m.id === "l2-fabric")!;
  fabric.name = "交换设备与网卡";
  model.modules.find((m) => m.id === "iod-l1")!.name = "IO Die 与 pod 内互联";
  model.modes = model.modes.filter((m) => m.moduleId !== "optical");
  const fabricAt = model.modes.findIndex((m) => m.id === "fabric-fault");
  model.modes.splice(
    fabricAt,
    0,
    hard(
      "hi-one-fault",
      "hi-one",
      "Hi-ONE 失效",
      I.hiOneFit,
      `用户 2026-12-28 给定：Hi-ONE 每个 ${I.hiOneFit} FIT，数量按 NPU 1:1`,
    ),
    hard(
      "link-fault",
      "optical-link",
      "光链路故障",
      I.linkFit,
      `用户 2026-12-28 给定：按以前代际的统计（脏污等），每条 ${I.linkFit} FIT。现状没有换路重传和降 lane，每次都打断任务`,
    ),
  );

  // ---------- 措施 ----------
  const dropped = new Set(["optical-reliability", "tolerant-fabric"]);
  model.measures = model.measures.filter((m) => !dropped.has(m.id));
  for (const measure of model.measures) {
    const optical = measure.modeIds.includes("optical-fault"),
      // 作用于整条恢复链的措施：Hi-ONE 和光链路两种故障都算进去
      chainWide = optical && measure.modeIds.includes("storage-fault");
    measure.modeIds = measure.modeIds.filter(
      (id) => id !== "optical-fault" && id !== "optical-slow",
    );
    if (chainWide) measure.modeIds.push("hi-one-fault", "link-fault");
  }
  const measure = (id: string) => model.measures.find((m) => m.id === id)!;
  // 静默故障的干净 step 恢复按粒度属于 step 级
  for (const effect of measure("sdc-step-recover").effects)
    effect.param = effect.param.replace(
      "replay.",
      "process.",
    ) as MeasureEffect["param"];
  const switchHours = I.linkSwitchSeconds / 3600,
    degradedHours = I.linkDegradedSeconds / 3600,
    protectHours = switchHours + degradedHours,
    protectLoss =
      (switchHours + degradedHours * I.linkDegradedLoss) / protectHours,
    linkProtect: Measure = {
      id: "link-protect",
      name: "光链路换路重传与降 lane",
      category: "recover",
      modeIds: ["link-fault"],
      effects: [
        {
          param: "replay.success",
          op: "set",
          value: I.linkProtectCoverage,
          cap: 1,
        },
        { param: "replay.hours", op: "set", value: protectHours },
        { param: "replay.impact", op: "set", value: protectLoss },
        { param: "detectHours", op: "set", value: 0 },
      ],
      applicability: 1,
      enabled: true,
      hold: false,
      evidence: "planned",
      rationale: `现状没有。链路出错时换到冗余路径重传，或者关掉坏的 lane 降速运行，任务不中断（无感恢复）。代价是性能损失：切换 ${I.linkSwitchSeconds} 秒，之后降速运行 ${I.linkDegradedSeconds / 60} 分钟、期间损失 ${pct(I.linkDegradedLoss)} 的产能，折合每次约 ${fixed((switchHours + degradedHours * I.linkDegradedLoss) * 3600)} 秒（取自扩展机制库“网络绕行与降级运行”，待用实测替换）。能接住的比例按 ${pct(I.linkProtectCoverage, 0)} 计（用户口径：消除光链路问题），接不住的部分仍走后面的恢复链。只有带冗余链路的组网能做。`,
      source: "用户方案（2026-12-28）",
      requires: "link-protection",
    };
  model.measures.splice(
    model.measures.indexOf(measure("fast-recover")),
    0,
    linkProtect,
  );
  const quick = measure("elastic-recover");
  quick.name = "系统级快恢";
  quick.rationale =
    "以前没有。隔离并替换故障资源、重建通信域，从当前 step 继续（step 级恢复）：成功率 0.99，耗时 60 秒，不回滚、不重算；失败的 1% 再依次走进程级、任务级恢复。";
  measure("fast-recover").rationale =
    "现有机制，一直在用，改进前后保持一致（进程级恢复）：只重新调度出错的进程，成功率 0.3、耗时 240 秒。在方案里但标为“参数不改进”：推荐和甜点路线都不动它的参数。";
  const rollback = measure("fast-checkpoint");
  rollback.effects = rollback.effects.filter(
    (e) => e.param === "restart.hours",
  );
  rollback.rationale = `任务级恢复（整个任务从检查点恢复）的恢复时间从 10 分钟缩到 5 分钟。保存间隔保持 ${I.checkpointIntervalSeconds / 60} 分钟（平均回滚重算 5 分钟不变），每次保存仍阻塞 ${I.checkpointBlockSeconds} 秒（公共开销 ${pct(overhead, 2)} 不变），成功率 0.99 不变。`;
  measure("fault-agent").rationale =
    "自动定位并给出处置方案，人工恢复时间从 4 小时缩到 1 小时。静默故障漏检后仍要 48 小时才被发现，不在这一项里改变。";
  measure("aicore-screening").rationale =
    "上线前与在网周期压测筛除有问题的核，AICore 静默故障消减 60%；同一批压测也筛掉 NPU 其余部分里与 AICore 相关的运行中断，同样消减 60%。比例沿用 50 万卡方案（用户 2026-12-13 确认），推荐和甜点路线不再往上加码。";
  measure("online-screen").rationale =
    "运行中周期压测并筛除异常资源，主要对 CPU、DDR、SSD 和 NPU 模组（含 AICore），失效率消减 10%；在线压测只能做到 10%，推荐和甜点路线不再往上加码。HBM 不计在内。压测占用的时间未计入。";
  measure("sdc-detection").rationale =
    "针对静默类故障，两部分能力算一项。在线检测：检出率从 90% 提到 95%，检测时间保持 10 秒，漏检分支减半；检出率做到 95% 为止。漏检后的定期校验（定期一致性校验与金标复算）：漏检的静默故障从 48 小时后才被发现缩到 12 小时，12 小时为设计假设。两部分合起来漏检分支降到原来的八分之一。";
  measure("slow-detect").rationale =
    "针对亚健康类故障，整体算一项：检出率从 0.8 提到 0.9；诊断时间缩短 97%——性能异常诊断从小时级（2 小时）缩到分钟级（约 4 分钟），网络异常诊断从 10 分钟缩到秒级（约 18 秒）。检出后降载 300 秒，任务不中断（无感恢复），性能损失系数 0.1。";
  // 候选措施的说明里换成组网口径的叫法
  const reword: Array<[RegExp, string]> = [
    [/走进程重调度/g, "走后面的恢复链"],
    [/CKPT 回滚后还要人工升级/g, "任务级恢复后还要人工升级"],
    [/（CKPT 回滚成功率/g, "（任务级恢复成功率"],
    [/光模块光链路/g, "光链路"],
  ];
  for (const m of model.measures)
    for (const [from, to] of reword)
      m.rationale = m.rationale.replace(from, to);

  // ---------- 组网 ----------
  model.topology = presetTopology(preset, tiers);
  syncTopology(model);
  const topology = model.topology,
    counts = topologyCounts(topology);

  // ---------- 其余故障率：统一乘系数，使消除光链路问题后的万卡 MTBF 等于给定值 ----------
  // Hi-ONE 和光链路按器件数据定，机房供配电按“几年一遇”定，都不随这个系数变。
  const reference = {
      ...model,
      scenario: { ...model.scenario, cards: tierCards },
    },
    scaled = new Set(
      model.modules
        .filter((m) => !m.unitSource && m.scaling === "per-card")
        .map((m) => m.id),
    ),
    rates = assess(reference, applyMeasures(reference, new Set()))
      .modules.filter((m) => m.id !== "optical-link")
      .flatMap((m) =>
        m.modes.map((mode) => ({
          scaled: scaled.has(m.id),
          rate: mode.interruptRate,
        })),
      ),
    sum = (keep: boolean) =>
      rates.filter((r) => r.scaled === keep).reduce((s, r) => s + r.rate, 0),
    factor = (1 / I.clearedMtbfHours - sum(false)) / sum(true);
  for (const mode of model.modes)
    if (scaled.has(mode.moduleId)) {
      mode.fit *= factor;
      mode.evidence =
        `组网口径：故障率取 50 万卡基线的 ${pct(factor, 0)}，使消除光链路问题后的万卡 MTBF 为给定的 ${I.clearedMtbfHours} 小时` +
        (mode.kind === "slow"
          ? ""
          : "；不按恢复域折算，一次故障按打断整个任务计") +
        "。基线依据（次数为 50 万卡口径）：" +
        mode.evidence;
    }
  const hbm = model.modes.find((m) => m.id === "hbm-uce")!;
  measure("hbm-ecc").rationale =
    `新的纠错技术把一部分不可纠正错误变为可纠正，HBM 不可纠正错误消减 60%（比例沿用 50 万卡方案）：每卡 ${fixed(hbm.fit)} FIT → ${fixed(hbm.fit * 0.4)} FIT。`;

  const tierName = Number.isInteger(counts.tiers)
    ? `${counts.tiers} 万卡档`
    : `${fixed(counts.cards / 10000, 1)} 万卡`;
  model.name = `${tierName} · ${topology.name}`;
  model.source = `组网口径（2026-12-28）：以默认 50 万卡模型的故障库、恢复链和措施库为底，按组网重新搭。用户给定：Hi-ONE 每个 ${I.hiOneFit} FIT、与 NPU 1:1；光链路每条 ${I.linkFit} FIT，现状没有换路重传和降 lane；消除光链路问题后万卡 MTBF ${I.clearedMtbfHours} 小时。假设或反推、待用内部数据替换：各组网的光链路条数；其余故障率取 50 万卡基线的 ${pct(factor, 0)}；换路重传与降 lane 的性能损失和能接住的比例。检查点每 ${I.checkpointIntervalSeconds / 60} 分钟保存一次、每次 ${I.checkpointBlockSeconds} 秒，公共开销 ${pct(overhead, 2)}。不做影响范围折算；${recoveryLevels.length} 级恢复按粒度从小到大尝试，step 级排在进程级之前。`;
  return parseCoreModel(model);
}
