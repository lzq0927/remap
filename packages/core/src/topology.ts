import { type CoreModel, type Topology } from "./model";
import { measureAvailable } from "./assess";
import { targetFromCurve } from "./requirements";

/** 一个“万卡档”的名义卡数：规模—目标对照按它查。 */
export const tierCards = 10000;
/** 常用的规模档位（万卡档的倍数）。 */
export const topologyTiers = [1, 10, 20, 50] as const;

export interface TopologyPreset extends Topology {
  /** 一句话说明这种组网，以及数量是给定的还是反推的。 */
  summary: string;
}

/**
 * 典型组网。pod 卡数、超节点规模、每档超节点数取自用户 2026-12-28 给定的两种组网；
 * 光链路条数用户没有给，是按“每条 1500 FIT”和给定的万卡 MTBF 反推的，待用内部数据替换。
 * 另外两种是常见形态的示例，全部参数待核对。
 */
export const topologyPresets: readonly TopologyPreset[] = [
  {
    preset: "pod72",
    name: "72 卡 pod · 1152 卡超节点",
    cardsPerPod: 72,
    spareCardsPerPod: 8,
    bladesPerPod: 0,
    podsPerSupernode: 16,
    supernodes: 9,
    supernodesPerTier: 9,
    hiOnePerCard: 1,
    linksPerCard: 2,
    uplinksPerSupernode: 256,
    linkProtection: true,
    summary:
      "每个 pod 72 卡（64 + 8 备份），16 个 pod 组成 1152 卡的超节点；万卡档 9 个超节点（10368 卡），50 万卡档 450 个（518400 卡）。有冗余链路，可以做换路重传和降 lane。",
    note: "用户 2026-12-28 给定：pod 72 卡（64 + 8 备份），超节点 16 个 pod 共 1152 卡，50 万卡档 518400 卡（合 450 个超节点；原话写的 90 个对应 10 万卡档的 103680 卡）。光链路条数用户没有给：按每卡 2 条、每个超节点对外 256 条计（每超节点 2560 条，折合每卡 2.22 条），这样没有换路重传和降 lane 时 MTBF 正好是消除光链路问题后的一半，与用户给的“除以二左右”一致；属反推，待用内部数据替换。备份卡按在位计入故障率，不计入可用度损失。",
  },
  {
    preset: "pod16",
    name: "16 卡 pod · 352 卡超节点",
    cardsPerPod: 16,
    spareCardsPerPod: 0,
    bladesPerPod: 4,
    podsPerSupernode: 22,
    supernodes: 30,
    supernodesPerTier: 30,
    hiOnePerCard: 1,
    linksPerCard: 4,
    uplinksPerSupernode: 32,
    linkProtection: false,
    summary:
      "每个 pod 16 卡（4 个刀片），22 个 pod 组成 352 卡的超节点；万卡档 30 个超节点（10560 卡），50 万卡档 1500 个（528000 卡）。没有换路重传和降 lane。",
    note: "用户 2026-12-28 给定：pod 16 卡（4 个刀片），超节点 352 卡，万卡 30 个超节点，50 万卡 1500 个即 528000 卡；没有链路重传、降 lane 等机制，万卡 MTBF 10 小时左右。光链路条数用户没有给：按每卡 4 条、每个超节点对外 32 条计（每超节点 1440 条，折合每卡 4.09 条），这样万卡档 MTBF 是 10 小时；属反推，待用内部数据替换。",
  },
  {
    preset: "cabinet64",
    name: "64 卡计算柜 · 1024 卡超节点",
    cardsPerPod: 64,
    spareCardsPerPod: 0,
    bladesPerPod: 8,
    podsPerSupernode: 16,
    supernodes: 10,
    supernodesPerTier: 10,
    hiOnePerCard: 1,
    linksPerCard: 4,
    uplinksPerSupernode: 0,
    linkProtection: false,
    summary:
      "每个计算柜 64 卡（8 个节点 × 8 卡），16 个柜组成 1024 卡的超节点；万卡档 10 个超节点（10240 卡）。示例，待核对。",
    note: "示例：沿用原架构图的代表性超节点（16 个计算柜 × 64 个模组，每柜 8 个节点）。光链路按每卡 4 条计，相当于原口径“每卡 8 个光口”两端合一条；没有换路重传和降 lane。全部参数待用内部数据核对。",
  },
  {
    preset: "server8",
    name: "8 卡服务器 · 三层胖树",
    cardsPerPod: 8,
    spareCardsPerPod: 0,
    bladesPerPod: 1,
    podsPerSupernode: 128,
    supernodes: 10,
    supernodesPerTier: 10,
    hiOnePerCard: 1,
    linksPerCard: 1,
    uplinksPerSupernode: 2048,
    linkProtection: true,
    summary:
      "传统形态：8 卡服务器，128 台一组（1024 卡）接一组 Leaf，Leaf–Spine–Core 三层胖树；万卡档 10 组（10240 卡）。示例，待核对。",
    note: "示例：每卡 1 条上联到 Leaf，Leaf–Spine、Spine–Core 两层各按 1:1 无收敛计（每组 2048 条），折合每卡 3 条光链路。交换层有等价多路径，按可以换路重传计；网卡到 Leaf 的单链路其实换不了路，覆盖率要在措施里调低。全部参数待核对。",
  },
];

export interface TopologyCounts {
  cardsPerSupernode: number;
  /** 集群总卡数（含备份卡）。 */
  cards: number;
  workingCards: number;
  spareCards: number;
  pods: number;
  blades: number;
  hiOne: number;
  /** 每个超节点的光链路数：超节点内的加上对外的。 */
  linksPerSupernode: number;
  links: number;
  /** 折合到每张卡的光链路数。 */
  linksPerCard: number;
  /** 相当于几个“万卡档”。 */
  tiers: number;
  /** 名义规模（卡）：档数 × 1 万，用来查规模—目标对照。 */
  nominalCards: number;
}
/** 由组网参数算出各类部件的数量。 */
export function topologyCounts(topology: Topology): TopologyCounts {
  const cardsPerSupernode = topology.podsPerSupernode * topology.cardsPerPod,
    cards = topology.supernodes * cardsPerSupernode,
    pods = topology.supernodes * topology.podsPerSupernode,
    spareCards = pods * topology.spareCardsPerPod,
    linksPerSupernode =
      cardsPerSupernode * topology.linksPerCard + topology.uplinksPerSupernode,
    tiers = topology.supernodes / topology.supernodesPerTier;
  return {
    cardsPerSupernode,
    cards,
    workingCards: cards - spareCards,
    spareCards,
    pods,
    blades: pods * topology.bladesPerPod,
    hiOne: cards * topology.hiOnePerCard,
    linksPerSupernode,
    links: linksPerSupernode * topology.supernodes,
    linksPerCard: linksPerSupernode / cardsPerSupernode,
    tiers,
    nominalCards: Math.round(tiers * tierCards),
  };
}

/**
 * 把组网参数落到模型上（就地修改）：集群规模、目标、取自组网的部件数量，
 * 以及依赖组网能力的措施（组网不具备时关掉，具备时打开）。没有组网数据的模型不动。
 */
export function syncTopology(model: CoreModel) {
  const topology = model.topology;
  if (!topology) return model;
  const counts = topologyCounts(topology);
  model.scenario.cards = counts.cards;
  model.scenario.target =
    targetFromCurve(model.scenario.targetCurve, counts.nominalCards) ??
    model.scenario.target;
  for (const module of model.modules) {
    if (!module.unitSource) continue;
    module.scaling = "per-card";
    // 数量为 0 表示组网里没有这种部件：留一个极小值，模块仍在但不产生故障
    module.unitsPerCard = Math.max(
      1e-9,
      module.unitSource === "hi-one"
        ? topology.hiOnePerCard
        : counts.linksPerCard,
    );
  }
  for (const measure of model.measures)
    if (measure.requires) measure.enabled = measureAvailable(model, measure);
  return model;
}

/** 换成某种典型组网的某个档位：只换组网参数，故障库和措施库不动。 */
export function presetTopology(preset: string, tiers = 1): Topology {
  const found =
      topologyPresets.find((p) => p.preset === preset) ?? topologyPresets[0],
    { summary: _summary, ...topology } = found;
  return {
    ...topology,
    supernodes: Math.max(1, Math.round(topology.supernodesPerTier * tiers)),
  };
}
