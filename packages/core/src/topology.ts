import {
  type CoreModel,
  type CountBasis,
  type OriginKind,
  type Topology,
  type TopologyConnection,
  type TopologyPart,
} from "./model";
import { targetFromCurve } from "./requirements";

/** 一个“万卡档”的名义卡数：规模—目标对照按它查。 */
export const tierCards = 10000;
/** 常用的规模档位（万卡档的倍数）。 */
export const topologyTiers = [1, 10, 20, 50] as const;

/** 典型组网属于哪一类：给定的、参考设计、业界已部署的、还在路线图或论文里的。 */
export const topologyFamilies = [
  "given",
  "reference",
  "industry",
  "future",
] as const;
export type TopologyFamily = (typeof topologyFamilies)[number];
export const topologyFamilyNames: Record<TopologyFamily, string> = {
  given: "给定组网",
  reference: "参考设计",
  industry: "业界已部署",
  future: "未来方向",
};

export interface TopologyPreset extends Topology {
  family: TopologyFamily;
  /** 一句话说明这种组网。 */
  summary: string;
  /** 数据出处，以及哪些是假设或反推。 */
  source: string;
  /** 给定或核对的日期。 */
  date?: string;
  /** 参考资料的标识（见 references）。 */
  refs?: string[];
  /**
   * 各行的出处类别：键是 shape（集群构成）、part:<行>、link:<行>。
   * 没写的行按这种组网属于哪一类算（给定组网是用户给定，业界和未来方向是公开资料）。
   */
  kinds?: Record<string, OriginKind>;
}

const part = (
  id: string,
  name: string,
  per: CountBasis,
  count: number,
  note = "",
  moduleId?: string,
): TopologyPart => ({
  id,
  name,
  per,
  count,
  note,
  ...(moduleId ? { moduleId } : {}),
});
const link = (
  id: string,
  name: string,
  scope: TopologyConnection["scope"],
  medium: TopologyConnection["medium"],
  pattern: string,
  per: CountBasis,
  count: number,
  guarded: boolean,
  note = "",
): TopologyConnection => ({
  id,
  name,
  scope,
  medium,
  pattern,
  per,
  count,
  protected: guarded,
  note,
  // 光链路按条计故障；电互联的故障算在部件上，不单独计
  ...(medium === "optical" && count > 0 ? { moduleId: "optical-link" } : {}),
});
/** 下一代每张卡配一个 Hi-ONE（用户给定）。 */
const hiOne = part(
  "hi-one",
  "Hi-ONE",
  "card",
  1,
  "与 NPU 1:1（用户给定）",
  "hi-one",
);

/**
 * 典型组网。
 * - 给定组网：pod 卡数、超节点规模、每档超节点数是用户给的；各层怎么连、光链路多少条用户没有给，
 *   是按每条 1500 FIT、给定的万卡 MTBF 和恢复方式占比反推的，待用内部数据替换。
 * - 参考设计：取自参考仓库 aidc 里的 Atlas 950 组网模型。
 * - 业界、未来方向：取自公开资料（论文、厂商参考架构、技术博客），只比较结构；
 *   光链路条数是按“每卡几个光口、各层不收敛”数出来的，故障率仍用本模型的同一套数，不代表这些厂商的实测。
 */
export const topologyPresets: readonly TopologyPreset[] = [
  {
    family: "given",
    preset: "pod72",
    name: "72 卡 pod · 1152 卡超节点",
    podName: "pod",
    cardsPerPod: 72,
    spareCardsPerPod: 8,
    bladesPerPod: 0,
    podsPerSupernode: 16,
    supernodes: 9,
    supernodesPerTier: 9,
    layers: "1 层：全光互联，每卡直接出光到超节点的互联设备（带冗余保护）",
    parts: [
      part("card", "NPU 卡", "pod", 72, "64 张工作卡 + 8 张备份卡（用户给定）"),
      hiOne,
    ],
    connections: [
      link(
        "l1",
        "第 1 层 · 超节点内",
        "supernode",
        "optical",
        "全光互联：每张卡直接出光到超节点的互联设备，单层；带冗余保护，可换路重传、降 lane",
        "card",
        2,
        true,
        "全光互联是用户给定的；条数是反推：每卡 2 条（每 pod 144 条）",
      ),
      link(
        "uplink",
        "超节点对外",
        "cluster",
        "optical",
        "超节点之间经 Spine-Leaf 互联，多路径",
        "supernode",
        256,
        true,
        "反推：每个超节点 256 条",
      ),
    ],
    summary:
      "每个 pod 72 卡（64 + 8 备份），16 个 pod 组成 1152 卡的超节点；万卡档 9 个超节点（10368 卡），50 万卡档 450 个（518400 卡）。",
    source:
      "用户 2026-12-28 给定：pod 72 卡（64 + 8 备份），超节点 16 个 pod 共 1152 卡，50 万卡档 518400 卡（合 450 个超节点），加上换路重传、降 lane 后万卡 MTBF 约 30 小时。用户 2026-12-29 补充：全光互联，没有电互联层。光链路条数用户没有给：按每超节点 2560 条（折合每卡 2.22 条）计，这样现状 MTBF 是消除光链路问题后的一半；属反推，待用内部数据替换。备份卡按在位计入故障率，不计入可用度损失。",
    date: "2026-12-29",
    kinds: { "link:l1": "derived", "link:uplink": "derived" },
    note: "",
  },
  {
    family: "given",
    preset: "pod16",
    name: "16 卡 pod · 352 卡超节点",
    podName: "pod",
    cardsPerPod: 16,
    spareCardsPerPod: 0,
    bladesPerPod: 4,
    podsPerSupernode: 22,
    supernodes: 30,
    supernodesPerTier: 30,
    layers: "1 层：全光互联，每卡直接出光到超节点的互联设备（无冗余保护）",
    parts: [
      part("blade", "刀片", "pod", 4, "每刀片 4 卡（用户给定）"),
      part("card", "NPU 卡", "pod", 16, "用户给定"),
      hiOne,
    ],
    connections: [
      link(
        "l1",
        "第 1 层 · 超节点内",
        "supernode",
        "optical",
        "全光互联：刀片出光直连超节点的互联设备，单层；没有换路重传和降 lane",
        "pod",
        56,
        false,
        "全光互联是用户给定的；条数是反推：每 pod 56 条（每刀片 14 条，折合每卡 3.5 条）",
      ),
      link(
        "uplink",
        "超节点对外",
        "cluster",
        "optical",
        "超节点之间经 Spine-Leaf 互联",
        "supernode",
        32,
        false,
        "反推：每个超节点 32 条",
      ),
    ],
    summary:
      "每个 pod 16 卡（4 个刀片），22 个 pod 组成 352 卡的超节点；万卡档 30 个超节点（10560 卡），50 万卡档 1500 个（528000 卡）。",
    source:
      "用户 2026-12-28 给定：pod 16 卡（4 个刀片），超节点 352 卡，万卡 30 个超节点，50 万卡 1500 个即 528000 卡；没有链路重传、降 lane 等机制，万卡 MTBF 10 小时左右。用户 2026-12-29 补充：全光互联。光链路条数用户没有给：按每超节点 1264 条（折合每卡 3.59 条）计，是在“万卡 MTBF 10 小时左右”和“弹性恢复约占 70%”之间折中反推的（此时现状万卡 MTBF 约 11 小时）；待用内部数据替换。",
    date: "2026-12-29",
    kinds: { "link:l1": "derived", "link:uplink": "derived" },
    note: "",
  },
  {
    family: "given",
    preset: "pod16-176",
    name: "16 卡 pod · 176 卡超节点",
    podName: "pod",
    cardsPerPod: 16,
    spareCardsPerPod: 0,
    bladesPerPod: 4,
    podsPerSupernode: 11,
    supernodes: 60,
    supernodesPerTier: 60,
    layers: "1 层：全光互联，每卡直接出光到超节点的互联设备（无冗余保护）",
    parts: [
      part("blade", "刀片", "pod", 4, "假设：与 352 卡超节点相同，每刀片 4 卡"),
      part("card", "NPU 卡", "pod", 16, "假设：与 352 卡超节点相同"),
      hiOne,
    ],
    connections: [
      link(
        "l1",
        "第 1 层 · 超节点内",
        "supernode",
        "optical",
        "全光互联：刀片出光直连超节点的互联设备，单层；没有换路重传和降 lane",
        "pod",
        56,
        false,
        "全光互联是用户给定的；条数是假设：与 352 卡超节点相同，每 pod 56 条",
      ),
      link(
        "uplink",
        "超节点对外",
        "cluster",
        "optical",
        "超节点之间经 Spine-Leaf 互联",
        "supernode",
        16,
        false,
        "假设：对外条数按 352 卡超节点的一半",
      ),
    ],
    summary:
      "352 卡超节点的一半：每个 pod 16 卡（4 个刀片），11 个 pod 组成 176 卡的超节点；万卡档 60 个超节点（10560 卡）。",
    source:
      "用户 2026-12-29 给定：176 卡超节点，全光互联。其余都是假设：pod 和刀片的构成、光链路条数、没有冗余保护都照 352 卡超节点（按它的一半）填，待用内部数据替换。",
    date: "2026-12-29",
    kinds: {
      "part:blade": "assumed",
      "part:card": "assumed",
      "link:l1": "assumed",
      "link:uplink": "assumed",
    },
    note: "",
  },
  {
    family: "reference",
    preset: "atlas950",
    name: "Atlas 950 · 64 卡计算柜 · 1024 卡超节点",
    podName: "计算柜",
    cardsPerPod: 64,
    spareCardsPerPod: 0,
    bladesPerPod: 8,
    podsPerSupernode: 16,
    supernodes: 10,
    supernodesPerTier: 10,
    layers:
      "2 层：柜内正交电互联（L1），柜间全光互联（L2，2+2 保护）；另有参数面 Spine-Leaf",
    parts: [
      part("node", "计算节点", "pod", 8, "每节点 8 张 NPU"),
      part("card", "NPU 卡", "pod", 64),
      hiOne,
      part(
        "l1-blade",
        "L1 互联刀片",
        "pod",
        4,
        "每刀片 32 个 800G 光口，2 个平面；共 8 个超平面",
      ),
      part("io-blade", "IO 转换刀片", "pod", 2, "参数面出柜，每刀片 8 个网卡"),
      part(
        "l2-cabinet",
        "互联柜",
        "supernode",
        4,
        "产品规格写 16 个计算柜配 4 个互联柜；华为云文档的组网说明写 2 个，两处公开资料不一致",
      ),
      part(
        "l2-switch",
        "L2 互联设备",
        "supernode",
        16,
        "每个平面 2 台；2048 条 L1 出柜链路 ÷ 每台 128 口 = 16 台",
      ),
      part("optic", "L2 光口", "supernode", 4096, "L2 光链路两端各一个"),
      part(
        "leaf",
        "参数面 Leaf",
        "supernode",
        4,
        "按 256 个出柜口、每台 64 下行 + 64 上行折算；公开文档只写了 Leaf-Spine 1:1 不收敛，端口划分取自参考模型",
      ),
    ],
    connections: [
      link(
        "l1",
        "L1 · 柜内",
        "pod",
        "electrical",
        "计算节点与 4 个 L1 互联刀片正交直连，全电，免线缆",
        "card",
        0,
        false,
        "电互联不单独计链路故障",
      ),
      link(
        "l2",
        "L2 · 柜间",
        "supernode",
        "optical",
        "L1 互联刀片出光到 16 台 L2 互联设备，单层 Clos，8 个超平面；2+2 保护组，可降 lane 运行",
        "pod",
        128,
        true,
        "每柜 128 条，每超节点 2048 条、512 个 2+2 保护组",
      ),
      link(
        "param",
        "参数面 · 出柜",
        "cluster",
        "optical",
        "IO 转换刀片到 Leaf，端口 bond 保护（坏一条带宽减半）",
        "pod",
        16,
        true,
      ),
      link(
        "param-spine",
        "参数面 · Leaf 到 Spine",
        "cluster",
        "optical",
        "Spine-Leaf，不收敛，多路径",
        "supernode",
        256,
        true,
      ),
    ],
    summary:
      "每个计算柜 64 卡（8 个节点 × 8 卡），16 个计算柜加 4 个互联柜组成 1024 卡的超节点；万卡档 10 个超节点（10240 卡）。",
    source:
      "取自参考仓库 aidc 的 Atlas 950 组网模型，并与厂商公开资料核对过：每柜 64 卡、16 个计算柜组成 1024 卡超节点、柜内全电互连、柜间全光互联、每柜 4 个互联刀片共 128 个 800G 出柜口分 8 个平面、2+2 光路保护、降 lane 不断链、参数面端口 bond。Hi-ONE 按用户给定的“与 NPU 1:1”加上。厂商在 2025 年发布会上说满配是 8192 卡（128 个计算柜 + 32 个互联柜），现行产品规格和云文档写的是单个超节点最多 1024 卡，这里按 1024 卡一个单元算。",
    date: "2027-01-01",
    refs: [
      "huawei-atlas950-spec",
      "huawei-a5-topology",
      "huawei-a5-fault",
      "huawei-hc2025-keynote",
    ],
    kinds: { "part:hi-one": "given", "part:leaf": "assumed" },
    note: "",
  },
  {
    family: "industry",
    preset: "nvl72",
    name: "NVIDIA GB200 NVL72 · 576 卡 SU · 三层胖树",
    podName: "机柜",
    cardsPerPod: 72,
    spareCardsPerPod: 0,
    bladesPerPod: 18,
    podsPerSupernode: 8,
    supernodes: 16,
    supernodesPerTier: 16,
    layers:
      "柜内 1 层铜缆交换（scale-up 只到 72 卡）；柜外胖树（scale-out）：一个 SU 内两层，多个 SU 之间再加一层 Core，共三层",
    parts: [
      part("tray", "计算托盘", "pod", 18, "每托盘 4 张 GPU"),
      part("card", "GPU", "pod", 72),
      part("nvswitch", "NVLink 交换芯片", "pod", 18, "9 个交换托盘 × 2 颗"),
      part(
        "leaf",
        "Leaf 交换机",
        "supernode",
        32,
        "64 口交换机；每 SU 分 4 组，每组 8 台 Leaf",
      ),
      part("spine", "Spine 交换机", "supernode", 24, "每组 6 台"),
      part(
        "core",
        "Core 交换机",
        "supernode",
        9,
        "16 个 SU 共 144 台，折合每 SU 9 台",
      ),
    ],
    connections: [
      link(
        "nvlink",
        "scale-up · 柜内",
        "pod",
        "electrical",
        "每张 GPU 到 18 颗 NVLink 交换芯片各 1 条，铜缆背板，单层，不用光",
        "card",
        18,
        false,
        "铜缆不单独计链路故障",
      ),
      link(
        "nic",
        "scale-out · GPU 到 Leaf",
        "supernode",
        "optical",
        "每张 GPU 1 个网口上联 Leaf，按轨对齐；单链路，坏了换不了路",
        "card",
        1,
        false,
      ),
      link(
        "spine",
        "scale-out · Leaf 到 Spine",
        "supernode",
        "optical",
        "SU 内胖树，不收敛，多路径",
        "supernode",
        576,
        true,
        "按不收敛折算：32 台 Leaf × 18 条上行",
      ),
      link(
        "core",
        "scale-out · Spine 到 Core",
        "cluster",
        "optical",
        "SU 之间经 Core 层互联，不收敛，多路径",
        "supernode",
        576,
        true,
        "按不收敛折算：144 台 Core × 64 口 ÷ 16 个 SU",
      ),
    ],
    summary:
      "每个机柜 72 张 GPU 是一个 NVLink 域；8 个机柜一个 SU（576 卡），16 个 SU 共 9216 卡，由三层胖树（Leaf / Spine / Core）连起来。",
    source:
      "NVIDIA DGX SuperPOD GB200 参考架构（RA-11338-001，2025-06）：每柜 18 个托盘 × 4 GPU、9 个 NVLink 交换托盘各 2 颗芯片、每张 GPU 到 18 颗芯片各 1 条铜缆链路；每托盘 4 个 400G 网卡（每 GPU 1 个），按轨对齐的不收敛胖树；SU = 8 柜 = 576 GPU，16 个 SU = 9216 GPU，用 512 台 Leaf、384 台 Spine、144 台 Core。Leaf 到 Spine、Spine 到 Core 的条数是按不收敛折算的。下一代 Vera Rubin 参考架构改用 144 口交换机，两层、双平面，每张 GPU 有第二条路径，这里没有按它建。",
    date: "2027-01-01",
    refs: ["nvidia-gb200-ra", "nvidia-gb200-ocp", "nvidia-vera-rubin-ra"],
    kinds: { "link:spine": "assumed", "link:core": "assumed" },
    note: "",
  },
  {
    family: "industry",
    preset: "meta-dsf",
    name: "Meta Catalina · 72 卡 pod · 三层调度式网络",
    podName: "pod",
    cardsPerPod: 72,
    spareCardsPerPod: 0,
    bladesPerPod: 0,
    podsPerSupernode: 64,
    supernodes: 2,
    supernodesPerTier: 2,
    layers:
      "pod 内 1 层铜缆交换（scale-up 只到 72 卡）；pod 外三层交换（RDSW / FDSW / SDSW）",
    parts: [
      part(
        "rack",
        "IT 机柜",
        "pod",
        2,
        "每柜 36 张 GPU，两柜用铜缆拼成一个 72 卡域",
      ),
      part("card", "GPU", "pod", 72),
      part("nvswitch", "NVLink 交换托盘", "pod", 18, "每个机柜 9 个"),
    ],
    connections: [
      link(
        "nvlink",
        "scale-up · pod 内",
        "pod",
        "electrical",
        "两个机柜跨柜铜缆，组成一个 72 卡 NVLink 域，单层",
        "card",
        18,
        false,
        "铜缆不单独计链路故障",
      ),
      link(
        "nic",
        "后端网络 · GPU 到 RDSW",
        "supernode",
        "optical",
        "每张 GPU 2×400G 光纤到行末交换机；按单链路不能换路计",
        "card",
        2,
        false,
      ),
      link(
        "fdsw",
        "后端网络 · RDSW 到 FDSW",
        "supernode",
        "optical",
        "调度式网络（信元喷洒、按信用调度），不收敛，多路径",
        "card",
        2,
        true,
      ),
      link(
        "sdsw",
        "后端网络 · FDSW 到 SDSW",
        "cluster",
        "optical",
        "第三层把 4 个区连成 18432 卡，不收敛，多路径",
        "card",
        2,
        true,
      ),
    ],
    summary:
      "每个 pod 72 张 GPU（两个机柜）；后端是三层调度式以太网，4 个区共 18432 卡、不收敛。这里按一个区 4608 卡（64 个 pod）为一组，万卡档 2 组。",
    source:
      "Meta 工程博客与 Hot Chips 2025 材料（公开）：Catalina 每 pod 两个 IT 机柜共 72 GPU、每柜 9 个 NVLink 交换托盘、后端每 GPU 2×400G 光纤到行末交换机；DSF 由 RDSW、FDSW 两级加第二级 SDSW 把 4 个区连成 18432 个加速器，不收敛。每区 4608 卡是 18432 ÷ 4 折算的，原文没有给。后来的楼宇级以太网（先用 DSF，后改浅缓存的非调度式网络）每栋楼最多连 20736 张 GPU，楼间再用汇聚层连到更大规模。各层光链路条数按不收敛折算，原文没有逐层给出。",
    date: "2027-01-01",
    refs: [
      "meta-catalina-hc2025",
      "meta-dsf",
      "meta-ocp2025",
      "meta-prometheus",
    ],
    kinds: { "link:fdsw": "assumed", "link:sdsw": "assumed" },
    note: "",
  },
  {
    family: "industry",
    preset: "hpn",
    name: "8 卡服务器 · 双上联两层 Clos（阿里 HPN 一类）",
    podName: "服务器",
    cardsPerPod: 8,
    spareCardsPerPod: 0,
    bladesPerPod: 1,
    podsPerSupernode: 128,
    supernodes: 10,
    supernodesPerTier: 10,
    layers:
      "没有 scale-up 交换；服务器外两层 Clos（ToR / 汇聚），每个网口双上联",
    parts: [
      part("card", "GPU", "pod", 8),
      part("nic", "后端网卡", "pod", 8, "每卡 1 个，2×200G"),
      part("tor", "ToR 交换机", "supernode", 16, "单芯片 51.2T，非堆叠双 ToR"),
    ],
    connections: [
      link(
        "nic",
        "网卡到 ToR",
        "supernode",
        "optical",
        "每个网卡 2×200G 分别上联两台 ToR，一条坏了走另一条",
        "card",
        2,
        true,
      ),
      link(
        "agg",
        "ToR 到汇聚",
        "cluster",
        "optical",
        "两层双平面 Clos，接近不收敛（1.067:1），多路径",
        "supernode",
        960,
        true,
        "每台 ToR 60 个 400G 上行口，16 台共 960 条",
      ),
    ],
    summary:
      "传统形态：8 卡服务器，128 台一组（1024 卡）；网卡双上联两台 ToR，ToR 上面一层汇聚，单个集群约 1.5 万卡，再往上加一层核心（收敛比 15:1）到 10 万卡。",
    source:
      "阿里云 HPN 论文（SIGCOMM 2024，公开）：每台 8 GPU、每卡 2×200G 分别上联两台 ToR、单芯片 51.2T 交换机、每组 16 台 ToR 连 1024 张在用 GPU（另有 64 张备份）、每台 ToR 60 个 400G 上行口（收敛比 1.067:1）、两层双平面、每个 Pod 约 1.5 万 GPU，再加一层核心（收敛比 15:1）到 10 万 GPU。备份 GPU 这里没有计入。Meta 的 2.4 万卡 H100 集群也是 8 卡服务器加三层以太网（Llama 3 论文）。",
    date: "2027-01-01",
    refs: ["alibaba-hpn", "meta-llama3"],
    note: "",
  },
  {
    family: "industry",
    preset: "tpu",
    name: "Google TPU · 64 卡立方体 · 三维环面加光交换",
    podName: "立方体",
    cardsPerPod: 64,
    spareCardsPerPod: 0,
    bladesPerPod: 16,
    podsPerSupernode: 144,
    supernodes: 1,
    supernodesPerTier: 1,
    layers:
      "0 层分组交换：芯片之间直连成三维环面；立方体之间的链路经光交换机（OCS）",
    parts: [
      part("host", "主机", "pod", 16, "每主机 4 颗芯片"),
      part("card", "TPU", "pod", 64, "4×4×4 立方体"),
      part(
        "ocs",
        "光交换机（OCS）",
        "supernode",
        48,
        "取 TPU v4 的数量（48 台 136 口，供 64 个立方体 4096 颗）；144 个立方体用多少台没有公开",
      ),
    ],
    connections: [
      link(
        "ici",
        "立方体内",
        "pod",
        "electrical",
        "每颗芯片 6 条直连链路；柜内用铜缆连成 4×4×4 网格，环面的回绕链路走立方体各面的光口",
        "card",
        3,
        false,
        "铜缆不单独计链路故障",
      ),
      link(
        "ocs",
        "立方体之间",
        "supernode",
        "optical",
        "立方体 6 个面各 16 条链路，经光交换机接到相邻立方体；出故障时把备用立方体换进来",
        "pod",
        48,
        false,
        "每个立方体 96 个光口，两端合一条，折合 48 条",
      ),
    ],
    summary:
      "每个立方体 64 颗芯片（4×4×4），芯片之间直连、不经分组交换机；144 个立方体共 9216 颗，立方体之间的光链路经光交换机，可以重新编排。",
    source:
      "Google TPU v4 论文（ISCA 2023）与 Ironwood 公开介绍：每主机 4 颗、64 颗一个立方体、每颗 6 条链路、每个立方体 6 个面各 16 条共 96 个光口；v4 是 64 个立方体 4096 颗、48 台光交换机，Ironwood 是 144 个立方体 9216 颗。立方体或链路出故障时由光交换机绕开、换上备用立方体，按弹性恢复处理，不算换路重传。",
    date: "2027-01-01",
    refs: ["google-tpu-v4", "google-ironwood"],
    kinds: { "part:ocs": "assumed" },
    note: "",
  },
  {
    family: "future",
    preset: "ubmesh",
    name: "直连网格（UB-Mesh 论文）· 1024 卡 pod",
    podName: "机柜",
    cardsPerPod: 65,
    spareCardsPerPod: 1,
    bladesPerPod: 8,
    podsPerSupernode: 16,
    supernodes: 10,
    supernodesPerTier: 10,
    layers:
      "不经高基数交换机：柜内二维全互联、16 柜四维全互联，全部用电（柜内有低基数交换机做汇聚）；只有 pod 之间用光",
    parts: [
      part("board", "单板", "pod", 8, "每板 8 张 NPU，板内一维全互联"),
      part("card", "NPU 卡", "pod", 65, "64 张工作卡 + 1 张备份卡"),
    ],
    connections: [
      link(
        "rack",
        "柜内",
        "pod",
        "electrical",
        "8 块单板在背板上二维全互联，NPU 之间直连；柜内另有低基数交换机汇聚出柜链路",
        "card",
        0,
        false,
        "电互联不单独计链路故障",
      ),
      link(
        "pod",
        "机柜之间",
        "supernode",
        "electrical",
        "16 个机柜 4×4 排列，用有源电缆四维全互联",
        "card",
        0,
        false,
        "电互联不单独计链路故障",
      ),
      link(
        "uplink",
        "pod 之间",
        "cluster",
        "optical",
        "少量高基数交换机组成的光 Clos，多路径",
        "supernode",
        144,
        true,
        "折算：论文称光互连器件用量比 Clos 少 93%，按每卡 2 条的 7% 计；论文没有给每个 pod 的条数",
      ),
    ],
    summary:
      "尽量不用高基数交换机和光互联：柜内 64 卡在背板上全互联，16 个机柜用电缆再全互联成 1024 卡，只有更大范围才用光。",
    source:
      "UB-Mesh 论文（arXiv 2503.20377，公开）：单板 8 卡、机柜 64 卡二维全互联加 1 张备份卡、16 柜四维全互联成 1024 卡、再经高基数交换机组成的 Clos 到 8000 卡量级；论文称高基数交换机用量少 98%、光互连器件少 93%，8000 卡规模网络 MTBF 98.5 小时，Clos 是 13.8 小时。pod 之间的光链路条数是按“少 93%”折算的，论文没有直接给。",
    date: "2027-01-01",
    refs: ["ubmesh"],
    kinds: { "link:uplink": "assumed" },
    note: "",
  },
];

/** 一行部件或连接在各个范围里的数量。 */
export interface TopologyQuantity {
  perSupernode: number;
  total: number;
  /** 折合到每张卡。 */
  perCard: number;
}
export interface TopologyCounts {
  cardsPerSupernode: number;
  /** 集群总卡数（含备份卡）。 */
  cards: number;
  workingCards: number;
  spareCards: number;
  pods: number;
  /** 相当于几个“万卡档”。 */
  tiers: number;
  /** 名义规模（卡）：档数 × 1 万，用来查规模—目标对照。 */
  nominalCards: number;
  parts: Array<TopologyPart & TopologyQuantity>;
  connections: Array<TopologyConnection & TopologyQuantity>;
  /** 光链路：全集群条数、折合每卡条数、其中带冗余保护的比例。 */
  links: number;
  linksPerCard: number;
  protectedShare: number;
}
/** 由组网参数算出各类部件和连接的数量。 */
export function topologyCounts(topology: Topology): TopologyCounts {
  const cardsPerSupernode = topology.podsPerSupernode * topology.cardsPerPod,
    cards = topology.supernodes * cardsPerSupernode,
    pods = topology.supernodes * topology.podsPerSupernode,
    spareCards = pods * topology.spareCardsPerPod,
    tiers = topology.supernodes / topology.supernodesPerTier,
    quantity = (row: { per: CountBasis; count: number }): TopologyQuantity => {
      const perSupernode =
        row.count *
        (row.per === "card"
          ? cardsPerSupernode
          : row.per === "pod"
            ? topology.podsPerSupernode
            : 1);
      return {
        perSupernode,
        total: perSupernode * topology.supernodes,
        perCard: perSupernode / cardsPerSupernode,
      };
    },
    connections = topology.connections.map((c) => ({ ...c, ...quantity(c) })),
    optical = connections.filter((c) => c.medium === "optical"),
    links = optical.reduce((sum, c) => sum + c.total, 0);
  return {
    cardsPerSupernode,
    cards,
    workingCards: cards - spareCards,
    spareCards,
    pods,
    tiers,
    nominalCards: Math.round(tiers * tierCards),
    parts: topology.parts.map((p) => ({ ...p, ...quantity(p) })),
    connections,
    links,
    linksPerCard: links / cards,
    protectedShare:
      links > 0
        ? optical.filter((c) => c.protected).reduce((s, c) => s + c.total, 0) /
          links
        : 0,
  };
}

/** 绑定到某个模块的各行：折合每卡的数量，以及其中带冗余保护的连接所占比例。 */
export function boundUnits(counts: TopologyCounts, moduleId: string) {
  const rows = [...counts.parts, ...counts.connections].filter(
      (row) => row.moduleId === moduleId,
    ),
    perCard = rows.reduce((sum, row) => sum + row.perCard, 0),
    guarded = counts.connections
      .filter((c) => c.moduleId === moduleId && c.protected)
      .reduce((sum, c) => sum + c.perCard, 0);
  return { perCard, protectedShare: perCard > 0 ? guarded / perCard : 0 };
}

/**
 * 把组网参数落到模型上（就地修改）：集群规模、目标、取自组网的部件数量，
 * 以及依赖冗余链路的措施（适用范围取带保护的链路占比；一条带保护的链路都没有时关掉，
 * 其余情况不动用户自己的开关）。没有组网数据的模型不动。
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
    module.unitsPerCard = Math.max(1e-9, boundUnits(counts, module.id).perCard);
  }
  for (const measure of model.measures) {
    if (!measure.requires) continue;
    const share = protectedLinkShare(model, measure.modeIds, counts),
      unavailable = measure.applicability <= 0;
    measure.applicability = share;
    // 没有带保护的链路时关掉；从“没有”变成“有”时打开；其余情况保留用户自己的开关
    if (share <= 0) measure.enabled = false;
    else if (unavailable) measure.enabled = true;
  }
  return model;
}

/** 一组故障模式所在的模块里，带冗余保护的链路占多少（按条数）。 */
export function protectedLinkShare(
  model: Pick<CoreModel, "modes" | "topology">,
  modeIds: readonly string[],
  counts = model.topology ? topologyCounts(model.topology) : null,
) {
  if (!counts) return 0;
  const modules = new Set(
      model.modes.filter((m) => modeIds.includes(m.id)).map((m) => m.moduleId),
    ),
    rows = counts.connections.filter(
      (c) => c.moduleId && modules.has(c.moduleId),
    ),
    all = rows.reduce((sum, c) => sum + c.total, 0);
  return all > 0
    ? rows.filter((c) => c.protected).reduce((sum, c) => sum + c.total, 0) / all
    : 0;
}

/** 换成某种典型组网的某个档位：只换组网参数，故障库和措施库不动。 */
export function presetTopology(preset: string, tiers = 1): Topology {
  const found =
      topologyPresets.find((p) => p.preset === preset) ?? topologyPresets[0],
    {
      summary: _summary,
      source,
      family: _family,
      date: _date,
      refs: _refs,
      kinds: _kinds,
      ...topology
    } = found;
  return structuredClone({
    ...topology,
    note: source,
    supernodes: Math.max(1, Math.round(topology.supernodesPerTier * tiers)),
  });
}
