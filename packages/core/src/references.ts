/**
 * 参考资料目录。模型里的出处（origins、典型组网）用 id 指到这里。
 * - 仓库内的资料给出路径；公开资料给出链接和核对日期。
 * - 公开资料只用来说明结构或方法，不代表相应厂商的实测失效率。
 */
export const referenceKinds = [
  "internal",
  "standard",
  "paper",
  "vendor",
] as const;
export type ReferenceKind = (typeof referenceKinds)[number];
export const referenceKindNames: Record<ReferenceKind, string> = {
  internal: "项目内资料",
  standard: "标准与手册",
  paper: "论文",
  vendor: "厂商公开资料",
};

export interface Reference {
  id: string;
  kind: ReferenceKind;
  title: string;
  /** 作者或发布方。 */
  by: string;
  year?: number;
  /** 公开资料的链接。 */
  url?: string;
  /** 仓库内资料的路径。 */
  path?: string;
  /** 本模型用它的哪一部分。 */
  use: string;
  /** 最近一次打开核对的日期；没有的表示只按题录引用，未打开原文核对。 */
  checked?: string;
}

export const references: readonly Reference[] = [
  {
    id: "lib-baseline",
    kind: "internal",
    title: "基线故障库（2026-10-14）",
    by: "本项目",
    year: 2026,
    path: "packages/contracts/src/audit-catalog.ts",
    use: "各对象 FIT 的相对构成：默认场景里“其余中断类故障”在各模块之间怎么分，按它折算；属先验，不是实测",
  },
  {
    id: "lib-mechanisms",
    kind: "internal",
    title: "可靠性机制库 · 单点量化",
    by: "本项目",
    year: 2026,
    path: "references/新可靠性机制库-单点量化交付包/新可靠性机制库-单点量化.json",
    use: "基础机制与扩展机制库各条目的作用对象和设计目标值：措施库里用户方案以外的候选措施取自这里",
  },
  {
    id: "design-log",
    kind: "internal",
    title: "四步工作台重构 · 输入与验证记录",
    by: "本项目",
    year: 2026,
    path: "docs/2026-11-17-四步工作台重构.md",
    use: "逐次记录用户给定的数、反推和假设，以及每次改动后的结果；标“用户给定”的输入都能在这里按日期查到",
  },
  // ---------- 组网：厂商公开资料与论文（2027-01-01 逐条打开核对） ----------
  {
    id: "huawei-atlas950-spec",
    kind: "vendor",
    title: "Atlas 950 SuperPoD 液冷超节点（产品规格页）",
    by: "华为昇腾",
    url: "https://www.hiascend.com/hardware/cluster",
    use: "16 个计算柜 + 4 个灵衢互联柜、最多 1024 张昇腾 950DT；柜内全电互连、跨柜全光互联、2+2 光路保护、降 lane 不断链",
    checked: "2027-01-01",
  },
  {
    id: "huawei-a5-topology",
    kind: "vendor",
    title: "ModelArts A5 超节点：介绍与组网拓扑",
    by: "华为云",
    year: 2026,
    url: "https://support.huaweicloud.com/resmgmt-modelarts/resmgmt-a5_0003.html",
    use: "单计算柜 64 卡；每柜 4 个灵衢互联刀片共 128 个 800G 出柜口，分 8 个平面、1:1 无阻塞；每柜 2 个 IO 转换刀片；参数面 Leaf-Spine 不收敛",
    checked: "2027-01-01",
  },
  {
    id: "huawei-a5-fault",
    kind: "vendor",
    title: "ModelArts A5 超节点：故障快恢",
    by: "华为云",
    year: 2026,
    url: "https://support.huaweicloud.com/resmgmt-modelarts/resmgmt-a5_0007.html",
    use: "故障处理表：光路故障由 2+2 保护接住、降 lane 亚健康运行；参数面端口 bond 保护，带宽减半",
    checked: "2027-01-01",
  },
  {
    id: "huawei-hc2025-keynote",
    kind: "vendor",
    title:
      "Groundbreaking SuperPoD Interconnect: Leading a New Paradigm for AI Infrastructure（HUAWEI CONNECT 2025 主题演讲）",
    by: "华为",
    year: 2025,
    url: "https://www.huawei.com/en/news/2025/9/hc-xu-keynote-speech",
    use: "Atlas 950 满配 8192 张卡、160 个机柜（128 计算 + 32 互联）、全光互联，2026 年四季度上市",
    checked: "2027-01-01",
  },
  {
    id: "ubmesh",
    kind: "paper",
    title:
      "UB-Mesh: a Hierarchically Localized nD-FullMesh Datacenter Network Architecture",
    by: "Liao 等（华为）",
    year: 2025,
    url: "https://arxiv.org/abs/2503.20377",
    use: "单板 8 卡、机柜 64+1、16 柜四维全互联成 1024 卡；光互连器件用量比 Clos 少 93%；8000 卡规模网络 MTBF 98.5 小时对 13.8 小时",
    checked: "2027-01-01",
  },
  {
    id: "nvidia-gb200-ra",
    kind: "vendor",
    title:
      "NVIDIA DGX SuperPOD Reference Architecture Featuring NVIDIA DGX GB200（RA-11338-001）",
    by: "NVIDIA",
    year: 2025,
    url: "https://docs.nvidia.com/dgx-superpod/reference-architecture-scalable-infrastructure-gb200/latest/abstract.html",
    use: "每柜 18 个托盘 72 张 GPU、9 个 NVLink 交换托盘；SU = 8 柜 = 576 GPU；16 个 SU = 9216 GPU，用 512 台 Leaf、384 台 Spine、144 台 Core",
    checked: "2027-01-01",
  },
  {
    id: "nvidia-gb200-ocp",
    kind: "vendor",
    title:
      "NVIDIA Contributes NVIDIA GB200 NVL72 Designs to Open Compute Project",
    by: "NVIDIA",
    year: 2024,
    url: "https://developer.nvidia.com/blog/nvidia-contributes-nvidia-gb200-nvl72-designs-to-open-compute-project/",
    use: "柜内 NVLink 用铜缆背板（4 个线缆盒、5000 多根铜缆），不用光",
    checked: "2027-01-01",
  },
  {
    id: "nvidia-vera-rubin-ra",
    kind: "vendor",
    title:
      "NVIDIA DGX SuperPOD Reference Architecture Featuring NVIDIA DGX Vera Rubin NVL72 Systems",
    by: "NVIDIA",
    year: 2026,
    url: "https://docs.nvidia.com/dgx-superpod-reference-architecture-with-dgx-vera-rubin-nvl72.pdf",
    use: "下一代改用 144 口交换机，两层、双平面，18 个 SU 共 10368 张 GPU，每张 GPU 有第二条路径（本模型没有按它建，只作对照）",
    checked: "2027-01-01",
  },
  {
    id: "meta-catalina-hc2025",
    kind: "vendor",
    title: "Meta's Catalina Platform (NVL72)（Hot Chips 2025 教程）",
    by: "Arnold、Bowman（Meta）",
    year: 2025,
    url: "https://hc2025.hotchips.org/assets/program/tutorials/HC2025.T1DCRacks.S6.Arnold_Bowman.pdf",
    use: "一个 pod 两个 IT 机柜共 72 张 GPU，每柜 9 个 NVLink 交换托盘，跨柜铜缆；后端每张 GPU 2×400G 光纤到行末交换机",
    checked: "2027-01-01",
  },
  {
    id: "meta-dsf",
    kind: "vendor",
    title: "Disaggregated Scheduled Fabric: Scaling Meta's AI Journey",
    by: "Engineering at Meta",
    year: 2025,
    url: "https://engineering.fb.com/2025/10/20/data-center-engineering/disaggregated-scheduled-fabric-scaling-metas-ai-journey/",
    use: "RDSW / FDSW 两级加第二级 SDSW，把 4 个区连成约 1.8 万张 GPU 的不收敛网络；信元喷洒、按信用调度",
    checked: "2027-01-01",
  },
  {
    id: "meta-ocp2025",
    kind: "vendor",
    title: "OCP Summit 2025: The Open Future of Networking Hardware for AI",
    by: "Engineering at Meta",
    year: 2025,
    url: "https://engineering.fb.com/2025/10/13/data-infrastructure/ocp-summit-2025-the-open-future-of-networking-hardware-for-ai/",
    use: "两级 DSF 不收敛互联最多 18432 个加速器；另有三层非调度式以太网方案",
    checked: "2027-01-01",
  },
  {
    id: "meta-prometheus",
    kind: "vendor",
    title: "Inside Prometheus: Meta's gigawatt-scale supercluster",
    by: "Engineering at Meta",
    year: 2026,
    url: "https://engineering.fb.com/2026/10/19/infrastructure/inside-prometheus-meta-gigawatt-scale-supercluster/",
    use: "每柜 36 张 GPU、两柜一个 72 卡域；每栋楼的以太网最多连 20736 张 GPU；72 卡里按 64 卡切片加约 2% 备用机柜，比在用规模多备约 13%",
    checked: "2027-01-01",
  },
  {
    id: "meta-llama3",
    kind: "paper",
    title: "The Llama 3 Herd of Models",
    by: "Meta",
    year: 2024,
    url: "https://arxiv.org/abs/2407.21783",
    use: "2.4 万张 H100 的 RoCE 集群：8 卡服务器、三层 Clos；54 天训练里 419 次非预期中断的分类（HBM3 占 17.2%，静默数据错误占 1.4%）",
    checked: "2027-01-01",
  },
  {
    id: "alibaba-hpn",
    kind: "paper",
    title:
      "Alibaba HPN: A Data Center Network for Large Language Model Training（SIGCOMM 2024）",
    by: "Qian 等（阿里云）",
    year: 2024,
    url: "https://ennanzhai.github.io/pub/sigcomm24-hpn.pdf",
    use: "8 卡服务器、每卡 2×200G 双上联两台 ToR、每组 16 台 ToR 连 1024 张 GPU、每台 ToR 60 个 400G 上行口、每个 Pod 约 1.5 万张；每月 0.057% 的网卡到 ToR 链路失效",
    checked: "2027-01-01",
  },
  {
    id: "google-tpu-v4",
    kind: "paper",
    title:
      "TPU v4: An Optically Reconfigurable Supercomputer for Machine Learning with Hardware Support for Embeddings（ISCA 2023）",
    by: "Jouppi 等（Google）",
    year: 2023,
    url: "https://arxiv.org/abs/2304.01433",
    use: "每主机 4 颗、64 颗一个 4×4×4 立方体、每颗 6 条链路、每个立方体 96 个光口；64 个立方体 4096 颗配 48 台 136 口光交换机，可绕开故障单元",
    checked: "2027-01-01",
  },
  {
    id: "google-ironwood",
    kind: "vendor",
    title: "Inside the Ironwood TPU codesigned AI stack",
    by: "Google Cloud",
    year: 2025,
    url: "https://cloud.google.com/blog/products/compute/inside-the-ironwood-tpu-codesigned-ai-stack",
    use: "每机柜 64 颗组成一个立方体，144 个立方体 9216 颗；立方体或链路故障时由光交换机绕开并换上备用立方体",
    checked: "2027-01-01",
  },
  // ---------- 链路级重传与降 lane：说明这类机制确实存在，不是本模型参数的出处 ----------
  {
    id: "uec-spec",
    kind: "standard",
    title: "Ultra Ethernet Specification v1.0.1（链路层重传 LLR）",
    by: "Ultra Ethernet Consortium",
    year: 2025,
    url: "https://ultraethernet.org/uec-1-0-spec",
    use: "链路层重传（LLR）：出错的帧在链路两端重放，上层不感知。只说明机制，本模型里能接住的比例和性能损失是假设",
    checked: "2027-01-01",
  },
  {
    id: "nvidia-nvlink6-resiliency",
    kind: "vendor",
    title:
      "How NVIDIA NVLink 6 Delivers Multi-Layer Resiliency for AI Factories",
    by: "NVIDIA",
    year: 2026,
    url: "https://developer.nvidia.com/blog/how-nvidia-nvlink-6-delivers-multi-layer-resiliency-for-ai-factories/",
    use: "物理层重试与链路恢复、链路再均衡。只说明机制",
    checked: "2027-01-01",
  },
  // ---------- 公开的现网可靠性数据：只作量级对照，不是本模型输入的出处 ----------
  {
    id: "meta-hpca2025",
    kind: "paper",
    title:
      "Revisiting Reliability in Large-Scale Machine Learning Research Clusters（HPCA 2025）",
    by: "Kokolis 等（Meta）",
    year: 2025,
    url: "https://arxiv.org/abs/2410.21680",
    use: "1024 张 GPU 的作业 MTTF 7.9 小时，外推到 131072 张约 0.23 小时",
    checked: "2027-01-01",
  },
  {
    id: "ncsa-delta-sc25",
    kind: "paper",
    title:
      "Story of Two GPUs: Characterizing the Resilience of Hopper H100 and Ampere A100 GPUs（SC '25）",
    by: "Cui 等（NCSA）",
    year: 2025,
    url: "https://arxiv.org/abs/2503.11901",
    use: "H100 的 HBM3 内存错误统计；行重映射等手段消化了 92% 的不可纠正 ECC 错误",
    checked: "2027-01-01",
  },
  {
    id: "meta-sdc",
    kind: "paper",
    title: "Silent Data Corruptions at Scale",
    by: "Dixit 等（Meta）",
    year: 2021,
    url: "https://arxiv.org/abs/2102.11245",
    use: "静默数据错误在大规模机群里约每千台设备一例",
    checked: "2027-01-01",
  },
  {
    id: "corropt",
    kind: "paper",
    title:
      "Understanding and Mitigating Packet Corruption in Data Center Networks（SIGCOMM 2017）",
    by: "Zhuo 等（Microsoft）",
    year: 2017,
    url: "https://people.csail.mit.edu/ghobadi/papers/corropt_sigcomm_2017.pdf",
    use: "35 万条光链路的统计：连接器脏污占误码根因的 17%–57%",
    checked: "2027-01-01",
  },
  {
    id: "mil-hdbk-338b",
    kind: "standard",
    title: "MIL-HDBK-338B Electronic Reliability Design Handbook",
    by: "US Department of Defense",
    year: 1998,
    url: "https://klabs.org/DEI/References/design_guidelines/content/mil_specs/mil_hdbk_338b.pdf",
    use: "可修系统串联可用度 A = 1/(1+Σλᵢ·MTTRᵢ)（式 10.30，Σλᵢ·MTTRᵢ 即“维修时间比”）；可用度的几种定义（§5.7）；可靠性分配方法（§6.3 等分配、ARINC、目标可行性；§7.7.3.2 AGREE）",
    checked: "2027-01-01",
  },
  {
    id: "iec-60050-192",
    kind: "standard",
    title:
      "IEC 60050-192:2015 国际电工词汇 第 192 部分：可信性（等同 GB/T 2900.99-2016）",
    by: "IEC",
    year: 2015,
    url: "https://webstore.iec.ch/en/publication/21886",
    use: "可用度、MTBF、MTTR 等术语的标准出处。只打开了目录页，术语条目原文没有核对",
  },
  {
    id: "nasa-std-7009b",
    kind: "standard",
    title: "NASA-STD-7009B Standard for Models and Simulations",
    by: "NASA",
    year: 2024,
    url: "https://standards.nasa.gov/sites/default/files/standards/NASA/B/1/NASA-STD-7009B-Final-3-5-2024.pdf",
    use: "校核（verification：实现与模型一致）与确认（validation：模型与实际一致）的区分；向决策者报告结果时要带不确定性说明；输入数据的谱系是可信度的一部分",
    checked: "2027-01-01",
  },
  {
    id: "jcgm-101",
    kind: "standard",
    title:
      "JCGM 101:2008 用蒙特卡洛法传播分布（测量不确定度表示指南 补充件 1）",
    by: "BIPM / JCGM",
    year: 2008,
    url: "https://www.bipm.org/documents/20126/2071204/JCGM_101_2008_E.pdf",
    use: "把输入的不确定性用蒙特卡洛传到结果上、给出包含区间的做法：“输入不确定性”一栏按它做",
    checked: "2027-01-01",
  },
  {
    id: "nist-handbook",
    kind: "standard",
    title: "NIST/SEMATECH e-Handbook of Statistical Methods",
    by: "NIST",
    url: "https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm",
    use: "比例的置信区间用 Wilson 区间（窗口达标比例）；由故障次数估计 MTBF 的 χ² 区间",
    checked: "2027-01-01",
  },
  {
    id: "ieee-1413",
    kind: "standard",
    title:
      "IEEE 1413 Standard Framework for Reliability Prediction of Hardware",
    by: "IEEE",
    url: "https://standards.ieee.org/ieee/1413/10169/",
    use: "一份可信的可靠性预计应当写明输入、假设、数据来源、方法和不确定性：“数据来源”按这个要求登记。只核对到摘要",
  },
  {
    id: "lawn-289",
    kind: "paper",
    title:
      "Fault tolerance techniques for high-performance computing (LAWN 289)",
    by: "Dongarra, Herault, Robert",
    year: 2015,
    url: "https://netlib.org/lapack/lawnspdf/lawn289.pdf",
    use: "检查点/重启的损失模型：总损失 = 1 − (1 − 无故障开销)(1 − 故障损失)，与本模型“公共开销 × 故障损失”的乘法结构一致；最优检查点间隔（Young/Daly）及其一阶近似的适用条件；平台 MTBF 与规模成反比",
    checked: "2027-01-01",
  },
  {
    id: "young-1974",
    kind: "paper",
    title: "A first order approximation to the optimum checkpoint interval",
    by: "J. W. Young, Communications of the ACM 17(9)",
    year: 1974,
    url: "https://doi.org/10.1145/361147.361115",
    use: "最优检查点间隔 ≈ √(2 × 保存一次的耗时 × 平均故障间隔)。只核对到题录，公式按 LAWN 289 和 Meta HPCA 2025 的转述",
  },
  {
    id: "daly-2006",
    kind: "paper",
    title:
      "A higher order estimate of the optimum checkpoint interval for restart dumps",
    by: "J. T. Daly, Future Generation Computer Systems 22(3)",
    year: 2006,
    url: "https://doi.org/10.1016/j.future.2004.11.016",
    use: "最优检查点间隔的高阶公式（计入恢复时间和恢复期间再次故障）。只核对到题录",
  },
  {
    id: "schroeder-gibson-2006",
    kind: "paper",
    title:
      "A large-scale study of failures in high-performance computing systems",
    by: "Schroeder, Gibson, DSN 2006",
    year: 2006,
    url: "https://www.cs.toronto.edu/~bianca/papers/dsn06.pdf",
    use: "故障率大致与处理器数成正比；故障间隔更接近 Weibull（形状参数 0.7–0.8）、修复时间接近对数正态——本模型取指数分布是简化，长期平均不受影响，窗口间波动会受影响",
    checked: "2027-01-01",
  },
  {
    id: "shapley-1953",
    kind: "paper",
    title: "A Value for n-Person Games",
    by: "L. S. Shapley, RAND P-295",
    year: 1952,
    url: "https://www.rand.org/pubs/papers/P295.html",
    use: "Shapley 值：对所有加入顺序求平均边际贡献，分摊之和等于总收益、与顺序无关。只核对到题录",
  },
  {
    id: "castro-2009",
    kind: "paper",
    title: "Polynomial calculation of the Shapley value based on sampling",
    by: "Castro, Gómez, Tejada, Computers & Operations Research 36(5)",
    year: 2009,
    url: "https://doi.org/10.1016/j.cor.2008.04.004",
    use: "措施多于 14 项时用排列抽样估计 Shapley 值，并给出抽样误差。只核对到题录",
  },
  {
    id: "grabisch-roubens-1999",
    kind: "paper",
    title:
      "An axiomatic approach to the concept of interaction among players in cooperative games",
    by: "Grabisch, Roubens, International Journal of Game Theory 28",
    year: 1999,
    url: "https://link.springer.com/article/10.1007/s001820050125",
    use: "Shapley 交互指数：两项措施之间是重叠还是互补",
    checked: "2027-01-01",
  },
  {
    id: "hochschild-2021",
    kind: "paper",
    title: "Cores that don't count",
    by: "Hochschild 等（Google），HotOS 2021",
    year: 2021,
    url: "https://sigops.org/s/conferences/hotos/2021/papers/hotos21-s01-hochschild.pdf",
    use: "静默数据错误在大规模机群里确实存在：量级是每几千台机器有几个出错的核",
    checked: "2027-01-01",
  },
  {
    id: "gunawi-2018",
    kind: "paper",
    title:
      "Fail-Slow at Scale: Evidence of Hardware Performance Faults in Large Production Systems",
    by: "Gunawi 等，FAST 2018",
    year: 2018,
    url: "https://www.usenix.org/conference/fast18/presentation/gunawi",
    use: "亚健康（fail-slow）：部件没坏但变慢，发现得晚、会拖累上层——亚健康类故障单独建模的依据",
    checked: "2027-01-01",
  },
];

/**
 * 与公开数据的量级对照。这些不是本模型输入的出处：输入来自用户给定的数据，
 * 这里只列出公开文献里同一类量的数值，方便判断量级是否合理。
 */
export interface Benchmark {
  /** 本模型里的哪个量。 */
  topic: string;
  /** 公开文献里的说法。 */
  finding: string;
  refs: string[];
}
export const benchmarks: readonly Benchmark[] = [
  {
    topic: "超大规模集群的系统 MTBF 只有十几到几十分钟",
    finding:
      "Meta 按实测失效率外推：131072 张 GPU 的作业 MTTF 约 0.23 小时（约 14 分钟）；UB-Mesh 论文称 10 万 GPU 集群的原始 MTBF 不到 30 分钟",
    refs: ["meta-hpca2025", "ubmesh"],
  },
  {
    topic: "静默故障占全部故障约 1.4%",
    finding:
      "Llama 3 训练 54 天的非预期中断里，静默数据错误占 1.4%，HBM3 内存占 17.2%",
    refs: ["meta-llama3"],
  },
  {
    topic: "备卡冗余约 13%",
    finding:
      "Meta Prometheus 在 72 卡里按 64 卡切片并配约 2% 备用机柜，比在用规模多备约 13%",
    refs: ["meta-prometheus"],
  },
  {
    topic: "光链路故障里脏污是主要原因之一",
    finding: "35 万条数据中心光链路的统计里，连接器脏污占误码根因的 17%–57%",
    refs: ["corropt"],
  },
  {
    topic: "光互联是网络故障的主要来源",
    finding:
      "UB-Mesh 论文的 8000 卡 Clos 基线里，光互连器件占网络年失效次数的约九成（574 / 632.8）",
    refs: ["ubmesh"],
  },
  {
    topic: "带保护的光链路出故障可以不断业务",
    finding:
      "华为公开文档：2+2 光路保护、降 lane 不断链；Ultra Ethernet 规范定义了链路层重传",
    refs: ["huawei-atlas950-spec", "huawei-a5-fault", "uec-spec"],
  },
  {
    topic: "每张卡的故障率",
    finding:
      "Meta 两个研究集群的实测：每千个 8 卡节点每天约 5 次硬件故障，折合每卡约 2.6 万 FIT（不同时期在 2.5–17.5 次之间波动）。硬件代际和统计口径与本模型不同，只能比量级",
    refs: ["meta-hpca2025"],
  },
  {
    topic: "单条光链路的故障率",
    finding:
      "阿里 HPN 的运行数据：网卡到 ToR 的链路每月约有 0.057% 出故障，折合每条约 780 FIT",
    refs: ["alibaba-hpn"],
  },
  {
    topic: "备卡冗余留多少",
    finding:
      "NCSA Delta 对 A100/H100 两代 GPU 的运行数据分析认为，为了盖住 GPU 故障，需要约 5% 的超配",
    refs: ["ncsa-delta-sc25"],
  },
  {
    topic: "检查点间隔",
    finding:
      "最优间隔 ≈ √(2 × 保存一次的耗时 × 平均故障间隔)（Young/Daly）：间隔太短保存开销大，太长回滚重算多",
    refs: ["young-1974", "daly-2006", "lawn-289"],
  },
];

const byId = new Map(references.map((r) => [r.id, r]));
export const referenceOf = (id: string) => byId.get(id);

/**
 * 口径与方法：每个指标怎么定义、每种算法出自哪里。给懂行的人核对用，界面上收在“数据来源”里。
 */
export interface MethodNote {
  id: string;
  title: string;
  text: string;
  refs: string[];
}
export const methodNotes: readonly MethodNote[] = [
  {
    id: "availability",
    title: "可用度指什么",
    text: "本工具的“可用度”是有效产出占比：一个时间窗口里，真正用于训练推进的卡时 ÷ 配置的卡时，A = (1 − 备卡冗余) × (1 − 公共开销) ÷ (1 + ρ)。它比标准里“处于可工作状态的时间比例”的可用度范围更宽——备卡、检查点保存、回滚重算、亚健康降速、静默故障作废的产出都算损失，与文献里的有效训练时间占比（ETTR）、goodput 是同一类量。所以不能直接和云服务 SLA 或设备厂商的可用度数字比。",
    refs: ["iec-60050-192", "mil-hdbk-338b", "meta-hpca2025", "lawn-289"],
  },
  {
    id: "formula",
    title: "故障损失怎么算",
    text: "ρ = Σ 故障率 × 单次等效损失时间，故障部分的可用度是 1 ÷ (1 + ρ)。这是可修串联系统稳态可用度的标准公式（MIL-HDBK-338B 式 10.30，ρ 即“维修时间比”），前提是故障之间相互独立、故障率不随时间变、停机期间不再发生新故障。单次损失相对故障间隔不算小的时候（比如 50 万卡现状），这个一阶公式偏乐观。",
    refs: ["mil-hdbk-338b", "lawn-289"],
  },
  {
    id: "mtbf",
    title: "MTBF、MTTR、FIT 的口径",
    text: "MTBF 是“打断任务的故障”的平均间隔，按运行时间计，亚健康和被无感恢复接住的故障不算中断。MTTR 是每次中断摊到的等效损失时间（含检测等待、恢复、回滚重算，已乘影响范围），不是维修工时。FIT 是每 10⁹ 部件小时的故障次数；这里的 FIT 多数由故障次数或占比折算而来，含软件类故障，不是器件厂商的实测失效率——每一项是给定、反推还是假设，见来源表。",
    refs: ["mil-hdbk-338b", "iec-60050-192"],
  },
  {
    id: "checkpoint",
    title: "检查点开销与回滚重算",
    text: "公共开销 = 保存一次的耗时 ÷ (保存间隔 + 保存耗时)；回滚恢复后平均要重算半个间隔。间隔是输入，没有自动取最优；最优间隔可按 Young/Daly 公式 √(2 × 保存耗时 × 平均故障间隔) 估算，“检查点开销”处给出了对照值。",
    refs: ["young-1974", "daly-2006", "lawn-289"],
  },
  {
    id: "scaling",
    title: "规模怎么外推",
    text: "故障率与部件数量成正比，所以集群 MTBF 与规模成反比（公开的实测研究也是这个结论）。影响范围系数是在 50 万卡下反推的，直接用到其他规模是假设。",
    refs: ["meta-hpca2025", "schroeder-gibson-2006", "lawn-289"],
  },
  {
    id: "attribution",
    title: "措施的收益怎么分",
    text: "多项措施一起做时，谁贡献多少用 Shapley 值：对所有先后顺序求平均边际收益，各项之和恰好等于总提升、与顺序无关。不超过 14 项时精确枚举，更多时用固定种子的排列抽样（误差远小于显示的 0.01 个百分点）。两项措施是重叠还是互补，用 Shapley 交互指数。分摊只是记账方式，不证明因果。",
    refs: ["shapley-1953", "castro-2009", "grabisch-roubens-1999"],
  },
  {
    id: "allocation",
    title: "目标怎么分到模块",
    text: "默认“按方案可达水平反推”是按方案算出的各模块损失等比例放大到目标，得到的是“方案对应的预算”，不是独立于方案的需求。其余几种是手册方法的变体：“ARINC 式”按现状损失负荷分（手册原式按失效率），“AGREE 式”按复杂度和重要度分，不等同于手册原式。",
    refs: ["mil-hdbk-338b"],
  },
  {
    id: "simulation",
    title: "仿真检验的是什么",
    text: "第 4 步是蒙特卡洛仿真：逐个抽取故障到达、检出与否、恢复成败和各段时长，时间连续推进后按窗口切开。它和解析公式共用同一套输入和恢复路径定义，检验的是“公式有没有算错”和“窗口之间波动多大”，属于校核（verification）；模型与现网是否相符（确认，validation）要靠实测数据，目前还没有做。置信区间只反映抽样误差；达标比例用 Wilson 区间。故障间隔取指数分布是简化：长期平均不受影响，窗口波动会受影响。",
    refs: ["nasa-std-7009b", "nist-handbook", "schroeder-gibson-2006"],
  },
  {
    id: "uncertainty",
    title: "输入不准对结论影响多大",
    text: "按每个输入的来源类型给一个浮动范围（给定的小、反推和假设的大），用蒙特卡洛把输入的不确定性传到可用度上，给出区间和达标概率。浮动范围本身是约定，不是统计出来的；它回答的是“输入偏了这么多，结论还成立吗”。",
    refs: ["jcgm-101", "nasa-std-7009b", "ieee-1413"],
  },
];
