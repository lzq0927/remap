import { createContext, useContext, useState, type ReactNode } from "react";
import {
  linkMediumNames,
  slotsOf,
  topologyCounts,
  type DiagramSlot,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import {
  count,
  duration,
  fit,
  frequency,
  hours,
  percent,
  scale,
  times,
} from "./format";
import { Status, useTooltip, type Tone } from "./ui";

export type DiagramView = "target" | "baseline" | "design";
const viewNames: Record<DiagramView, string> = {
  target: "目标",
  baseline: "现状",
  design: "设计后",
};
const toneOf = (usage: number): Tone =>
  usage <= 1 ? "good" : usage <= 1.2 ? "warn" : "bad";
const usageLabel = (usage: number) =>
  usage <= 1 ? "占用预算 " + percent(usage, 0) : "超预算 " + times(usage);

// 图上的颜色：绿色系为计算部件，蓝色系为网络部件；状态色只用于器件底色和标记圆点。
const ink = "#101828",
  muted = "#344961",
  frame = "#c9d4e2",
  compute = "#0d7668",
  computeFill = "#e6f4ee",
  computeStroke = "#8dbfae",
  network = "#3b5bbd",
  networkPanel = "#f3f6fd",
  networkStroke = "#bccbe9",
  accent = "#1d5fd0";
/**
 * 固定的周损失小时色尺；跨规模、现状与设计后保持一致：浅蓝表示损失少，越多越红。
 * 每周损失几个小时的器件（如 HBM、NPU 其余部分）已经是主要损失来源，6 小时起就明显偏红。
 */
const heatStops = [
  { at: 0, rgb: [232, 243, 255], label: "" },
  { at: 1, rgb: [226, 239, 255], label: "0–1 h" },
  { at: 6, rgb: [244, 160, 149], label: "6 h" },
  { at: 25, rgb: [222, 76, 62], label: "25 h" },
];
const rgbOf = (rgb: number[]) => `rgb(${rgb.join(",")})`;
const heatSteps = heatStops
  .slice(1)
  .reverse()
  .map((s) => ({ from: s.at, fill: rgbOf(s.rgb), label: s.label }));
const heatOf = (loss: number) => {
  const top = heatStops[heatStops.length - 1].at,
    v = Math.min(top, Math.max(0, loss)),
    i = Math.max(
      1,
      heatStops.findIndex((s) => s.at >= v),
    ),
    a = heatStops[i - 1],
    b = heatStops[i],
    t = (v - a.at) / (b.at - a.at);
  return {
    fill: rgbOf(a.rgb.map((n, j) => Math.round(n + (b.rgb[j] - n) * t))),
  };
};
/** 故障频次：每周 1 次以上写“x 次/周”，更少见的换成每年几次或几年一次。 */
const rateText = (perWeek: number) =>
  perWeek >= 0.95 ? count(perWeek, 1) + "次/周" : frequency(perWeek);
const toneColors: Record<Tone, { fill: string; stroke: string; dot: string }> =
  {
    good: { fill: "#e1f4e7", stroke: "#5fb37c", dot: "#0ca30c" },
    warn: { fill: "#fff0c7", stroke: "#d9a21b", dot: "#e09a00" },
    bad: { fill: "#fcdcd8", stroke: "#d9695f", dot: "#d03b3b" },
    idle: { fill: "", stroke: "", dot: accent },
  };

interface SlotInfo {
  ids: string[];
  name: string;
  availability: number;
  targetAvailability: number;
  fitPerCard: number;
  mtbfHours: number;
  mttrHours: number;
  lossHours: number;
  /** 每周损失小时。 */
  weeklyLossHours: number;
  /** 故障频次：每连续运行一周（168 小时）的次数。 */
  weeklyEvents: number;
  /** 本窗口模型里实际发生的次数（已扣除停机时间）。 */
  observedEvents: number;
  budgetHours: number;
  /** 每周的损失预算，小时。 */
  weeklyBudgetHours: number;
  usage: number;
  /** 占全部故障损失的比例。 */
  share: number;
  tone: Tone;
  /** 对照模式下的改进后（第 3 步方案生效后）结果。 */
  after?: {
    availability: number;
    weeklyLossHours: number;
    weeklyEvents: number;
    mttrHours: number;
    usage: number;
  };
}

const T = ({
  x,
  y,
  size = 12,
  weight = 400,
  fill = ink,
  anchor,
  children,
}: {
  x: number;
  y: number;
  size?: number;
  weight?: number;
  fill?: string;
  anchor?: "middle" | "end";
  children: ReactNode;
}) => (
  <text
    x={x}
    y={y}
    fontSize={size}
    fontWeight={weight}
    fill={fill}
    textAnchor={anchor}
  >
    {children}
  </text>
);
const Box = ({
  x,
  y,
  w,
  h,
  fill = "#fff",
  stroke = frame,
  r = 8,
  dashed,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: string;
  stroke?: string;
  r?: number;
  dashed?: boolean;
}) => (
  <rect
    x={x}
    y={y}
    width={w}
    height={h}
    rx={r}
    fill={fill}
    stroke={stroke}
    strokeDasharray={dashed ? "5 4" : undefined}
  />
);
const Link = ({
  d,
  color = network,
  dashed,
}: {
  d: string;
  color?: string;
  dashed?: boolean;
}) => (
  <path
    d={d}
    fill="none"
    stroke={color}
    strokeWidth={2.2}
    strokeDasharray={dashed ? "5 4" : undefined}
  />
);

interface TopoContext {
  slots: Record<DiagramSlot, SlotInfo | null>;
  active: DiagramView;
  /** 现状与改进后对照：标记写三行，每行“现状 → 改进后”。 */
  compare: boolean;
  onSelect?: (moduleId: string) => void;
  bind: ReturnType<typeof useTooltip>["bind"];
  describe: (info: SlotInfo) => string;
  details: (info: SlotInfo) => ReactNode;
  /** 原口径画法里光模块每卡折合的只数说明。 */
  opticalUnits: string;
  /** 组网口径：频次只数打断任务的故障。 */
  graded: boolean;
}
const Topo = createContext<TopoContext>(null as unknown as TopoContext);

/** 可点击的硬件区域：悬停看明细，点击打开模块。 */
function Hit({ slot, children }: { slot: DiagramSlot; children: ReactNode }) {
  const { slots, onSelect, bind, describe, details } = useContext(Topo),
    info = slots[slot];
  if (!info) return <g>{children}</g>;
  const open = onSelect ? () => onSelect(info.ids[0]) : undefined;
  return (
    <g
      className={"rw-topo-hit" + (open ? " is-button" : "")}
      role={open ? "button" : "group"}
      tabIndex={0}
      aria-label={describe(info)}
      onClick={open}
      onKeyDown={(e) => {
        if (open && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          open();
        }
      }}
      {...bind(details(info))}
    >
      {children}
    </g>
  );
}
/** 故障频次的“现状 → 改进后”：两边单位相同时只在后面写一次单位。 */
const rateChange = (before: number, after: number) =>
  before >= 0.95 && after >= 0.95
    ? [count(before, 1), count(after, 1) + " 次/周"]
    : [rateText(before), rateText(after)];
/**
 * 标记。目标视图：第一行目标可用度，第二行损失预算。
 * 现状 / 设计后视图：第一行可用度与目标，第二行周损失与连续运行的故障频次。
 * 对照模式：可用度、周损失、故障频次各一行，每行“现状 → 改进后”。
 */
function Tag({
  x,
  y,
  slot,
  w = 206,
}: {
  x: number;
  y: number;
  slot: DiagramSlot;
  w?: number;
}) {
  const { slots, active, graded } = useContext(Topo),
    info = slots[slot];
  if (info?.after) {
    const after = info.after,
      rates = rateChange(info.weeklyEvents, after.weeklyEvents),
      rows: [string, string, string][] = [
        ["可用度", percent(info.availability), percent(after.availability)],
        ["周损失", hours(info.weeklyLossHours), hours(after.weeklyLossHours)],
        [graded ? "中断" : "频次", rates[0], rates[1]],
      ],
      top = y - 4;
    return (
      <g>
        <rect
          className="rw-topo-tag"
          x={x}
          y={top}
          width={w}
          height={48}
          rx={6}
          fill="#fff"
          stroke="#aab6c6"
        />
        <circle
          cx={x + w - 11}
          cy={top + 11}
          r={4.5}
          fill={toneColors[info.tone].dot}
        />
        {rows.map(([label, before, now], index) => (
          <text
            key={label}
            x={x + 9}
            y={top + 14 + index * 13.5}
            fontSize={11}
            fill={muted}
          >
            {label} <tspan fill={ink}>{before}</tspan>
            {" → "}
            <tspan fontWeight={700} fill={ink}>
              {now}
            </tspan>
          </text>
        ))}
      </g>
    );
  }
  if (!info)
    return (
      <g>
        <rect
          x={x}
          y={y}
          width={w}
          height={40}
          rx={6}
          fill="#fff"
          stroke={frame}
          strokeDasharray="4 3"
        />
        <T x={x + 12} y={y + 24} size={11.5} fill={muted}>
          没有模块标注在这里
        </T>
      </g>
    );
  return (
    <g>
      <rect
        className="rw-topo-tag"
        x={x}
        y={y}
        width={w}
        height={40}
        rx={6}
        fill="#fff"
        stroke="#aab6c6"
      />
      <circle
        cx={x + 12}
        cy={y + 13}
        r={4.5}
        fill={toneColors[info.tone].dot}
      />
      {active === "target" ? (
        <>
          <text x={x + 22} y={y + 17.5} fontSize={11.5} fill={muted}>
            目标{" "}
            <tspan fontSize={13.5} fontWeight={700} fill={ink}>
              {percent(info.targetAvailability)}
            </tspan>
          </text>
          <T x={x + 10} y={y + 33} size={11} fill={muted}>
            每周损失预算 {hours(info.weeklyBudgetHours)}
          </T>
        </>
      ) : (
        <>
          <text
            x={x + 22}
            y={y + 17.5}
            fontSize={13.5}
            fontWeight={700}
            fill={ink}
          >
            {percent(info.availability)}
            <tspan fontSize={11.5} fontWeight={400} fill={muted}>
              {" → 目标 "}
            </tspan>
            <tspan fontSize={12} fontWeight={600}>
              {percent(info.targetAvailability)}
            </tspan>
          </text>
          <T x={x + 10} y={y + 33} size={11} fill={muted}>
            周损失 {hours(info.weeklyLossHours)} · {rateText(info.weeklyEvents)}
          </T>
        </>
      )}
    </g>
  );
}

/** 器件底色：有状态时用状态色，否则用所属域的颜色。 */
function usePaint() {
  const { slots, active } = useContext(Topo);
  return (slot: DiagramSlot, domain: "compute" | "network" | "plain") => {
    // 器件底色按每周损失小时着色（固定色尺），越红表示在这里损失的时间越多。
    const step =
      active === "target" || !slots[slot]
        ? null
        : heatOf(slots[slot]!.weeklyLossHours);
    if (step) return { fill: step.fill, stroke: "#8c9eaf" };
    return domain === "compute"
      ? { fill: computeFill, stroke: computeStroke }
      : domain === "network"
        ? { fill: "#fff", stroke: network }
        : { fill: "#f1f4f8", stroke: "#aab6c6" };
  };
}
/** 器件上的文字：底色加深后改用深色，保证看得清。 */
function useLabelColor() {
  const { slots, active } = useContext(Topo);
  return (slot: DiagramSlot, base: string) =>
    active !== "target" && slots[slot] ? ink : base;
}
/** 交换设备：带端口刻线的小方框。 */
function Equipment({
  x,
  y,
  w,
  label,
  slot,
}: {
  x: number;
  y: number;
  w: number;
  label: string;
  slot: DiagramSlot;
}) {
  const color = usePaint()(slot, "network"),
    text = useLabelColor()(slot, network);
  return (
    <g>
      <rect x={x} y={y} width={w} height={28} rx={4} {...color} />
      <T x={x + 8} y={y + 18.5} size={11.5} weight={600} fill={text}>
        {label}
      </T>
      {[0, 1, 2, 3].map((i) => (
        <rect
          key={i}
          x={x + w - 30 + i * 6}
          y={y + 10}
          width={3}
          height={7}
          rx={1}
          fill={text}
        />
      ))}
    </g>
  );
}
function Cell({
  x,
  y,
  w,
  h,
  label,
  slot,
  size = 12,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  slot: DiagramSlot;
  size?: number;
}) {
  const paint = usePaint(),
    text = useLabelColor()(slot, compute);
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={5}
        {...paint(slot, "compute")}
      />
      <T
        x={x + w / 2}
        y={y + h / 2 + size * 0.36}
        size={size}
        weight={600}
        fill={text}
        anchor="middle"
      >
        {label}
      </T>
    </g>
  );
}

/** 用状态色或所属域颜色填充的小器件。 */
function Swatch({
  slot,
  domain,
  ...shape
}: {
  slot: DiagramSlot;
  domain: "compute" | "network" | "plain";
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
}) {
  return <rect {...shape} {...usePaint()(slot, domain)} />;
}

/** 图例：标记怎么读、圆点和底色的含义。位置固定在超节点框的右下角。 */
function Legend() {
  const { active, compare: comparing, onSelect } = useContext(Topo);
  return (
    <g>
      {/* 图例 */}
      <Box x={760} y={600} w={492} h={148} fill="#f5f7fa" stroke="#dde3ec" />
      <T x={776} y={624} size={13} weight={650}>
        图上标记怎么读
      </T>
      <T x={776} y={648} fill="#475467">
        {active === "target"
          ? "第一行：分配给该模块的目标可用度"
          : comparing
            ? "每行都是“现状 → 改进后”（改进后 = 第 3 步方案生效后）"
            : `第一行：模块${active === "design" ? "设计后" : "现状"}可用度 → 分配给它的目标`}
      </T>
      <T x={776} y={670} fill="#475467">
        {active === "target"
          ? "第二行：每周的损失预算"
          : comparing
            ? "可用度 · 每周损失小时 · 连续运行一周的故障频次"
            : "第二行：每周损失小时 · 连续运行一周的故障频次"}
      </T>
      {active === "target" ? (
        <T x={776} y={692} fill="#475467">
          目标由第 1 步的分配方法得到
        </T>
      ) : (
        <g>
          <T x={776} y={692} fill="#475467">
            {comparing ? "圆点（改进后）：" : "圆点："}
          </T>
          {(
            [
              ["good", "预算内", comparing ? 882 : 822],
              ["warn", "略超（1.2 倍内）", comparing ? 948 : 888],
              ["bad", "超预算", comparing ? 1072 : 1012],
            ] as const
          ).map(([tone, label, x]) => (
            <g key={tone}>
              <circle cx={x} cy={688} r={5} fill={toneColors[tone].dot} />
              <T x={x + 10} y={692} fill="#475467">
                {label}
              </T>
            </g>
          ))}
          <T x={776} y={715} fill="#475467">
            {comparing
              ? "器件底色：现状每周损失"
              : "器件底色：每周损失（渐变）"}
          </T>
          {[...heatSteps].reverse().map((step, i) => (
            <g key={step.label}>
              <rect
                x={936 + i * 94}
                y={704}
                width={18}
                height={14}
                rx={3}
                fill={step.fill}
                stroke="#8c9eaf"
              />
              <T x={960 + i * 94} y={715} fill="#475467" size={11.5}>
                {step.label}
              </T>
            </g>
          ))}
        </g>
      )}
      <T x={776} y={738} fill={muted} size={11.5}>
        {onSelect
          ? "点击硬件可修改故障模式；悬停查看 MTBF、单次等效损失等明细"
          : "悬停在硬件上查看 MTBF、单次等效损失等明细"}
      </T>
    </g>
  );
}

/** 图的下半部分：机房供配电、软件栈、公共开销和系统合计，两种画法共用。 */
function Footer() {
  const { model, analysis } = useWorkbench(),
    { active, compare: comparing } = useContext(Topo),
    { allocation } = analysis,
    system = (active === "design" ? analysis.design : analysis.baseline).system,
    done = analysis.design.system,
    weeklyBudget = (allocation.lossHours * 168) / model.scenario.hours,
    target = model.scenario.target;
  return (
    <g>
      {/* 机房供配电：全系统共用 */}
      <Link d="M217 760V772" color="#98a2b3" />
      <Link d="M562 760V772" color="#98a2b3" />
      <Link d="M1006 760V772" color="#98a2b3" />
      <Hit slot="site-power">
        <Box x={12} y={772} w={1256} h={72} fill="#f7f8fa" />
        <T x={28} y={796} size={14} weight={650}>
          机房供配电 · 全系统共用
        </T>
        {["市电", "UPS", "柴发"].map((name, index) => (
          <g key={name}>
            <Swatch
              x={28 + index * 62}
              y={808}
              width={54}
              height={22}
              rx={4}
              slot="site-power"
              domain="plain"
            />
            <T
              x={55 + index * 62}
              y={823}
              size={10.5}
              weight={600}
              fill="#5b6676"
              anchor="middle"
            >
              {name}
            </T>
          </g>
        ))}
        <Tag x={236} y={788} slot="site-power" w={236} />
        <T x={496} y={805} size={11.5} fill={muted}>
          向全部机柜供电，数量不随卡数增长
        </T>
        <T x={496} y={823} size={11.5} fill={muted}>
          一次失效打断全部任务并需人工恢复，所以单独指定很高的目标，不按权重分配
        </T>
      </Hit>

      {/* 软件、公共开销与系统合计 */}
      <Hit slot="software">
        <Box x={12} y={856} w={410} h={100} />
        <T x={28} y={880} size={14} weight={650}>
          软件栈 · 调度 / 框架 / 未归因
        </T>
        <Tag x={28} y={898} slot="software" />
        <T x={246} y={916} size={11.5} fill={muted}>
          运行在全部硬件之上
        </T>
        <T x={246} y={933} size={11.5} fill={muted}>
          任何一处出错都打断任务
        </T>
      </Hit>
      <g role="group" aria-label="公共开销">
        <Box x={434} y={856} w={410} h={100} dashed />
        <T x={450} y={880} size={14} weight={650}>
          {system.reserve > 0
            ? "备卡冗余与公共开销 · 容错备卡、保存检查点"
            : "公共开销 · 保存检查点与在线检测"}
        </T>
        <T x={450} y={906} fill={muted}>
          {active === "target"
            ? `与故障无关，按第 3 步方案占运行时间 ${percent(done.overhead)}` +
              (done.reserve > 0
                ? `（其中备卡冗余 ${percent(done.reserve, 1)}）`
                : "")
            : comparing
              ? `与故障无关，占运行时间 ${percent(system.overhead)} → ${percent(done.overhead)}` +
                (system.reserve > 0
                  ? `（备卡 ${percent(system.reserve, 1)} → ${percent(done.reserve, 1)}）`
                  : "")
              : `与故障无关，占运行时间 ${percent(system.overhead)}` +
                (system.reserve > 0
                  ? `（其中备卡冗余 ${percent(system.reserve, 1)}）`
                  : "")}
        </T>
        <text x={450} y={936} fontSize={15} fontWeight={700} fill={ink}>
          {active === "target"
            ? "预算 " + hours(allocation.overheadLossHours)
            : comparing
              ? `${hours(system.overheadLossHours)} → ${hours(done.overheadLossHours)}`
              : hours(system.overheadLossHours)}
          {active !== "target" && (
            <tspan fontSize={12} fontWeight={400} fill={muted}>
              {" / 预算 " + hours(allocation.overheadLossHours)}
            </tspan>
          )}
        </text>
      </g>
      <g role="group" aria-label="系统合计">
        <Box x={856} y={856} w={412} h={100} fill="#f0f4fb" stroke="#bfd0ea" />
        <T x={872} y={880} size={14} weight={650}>
          训练集群 · {scale(model.scenario.cards)}（各部分串联）
        </T>
        <text x={872} y={914} fontSize={22} fontWeight={700} fill={ink}>
          {active === "target"
            ? percent(target)
            : comparing
              ? `${percent(system.availability)} → ${percent(done.availability)}`
              : percent(system.availability)}
          <tspan fontSize={12.5} fontWeight={400} fill={muted}>
            {active === "target"
              ? "　系统目标"
              : comparing
                ? `　现状 → 改进后 · 目标 ${percent(target)}`
                : `　${viewNames[active]} → 目标 ${percent(target)}`}
          </tspan>
        </text>
        <T x={872} y={940} fill="#475467">
          {active === "target"
            ? `每周损失预算 ${hours(weeklyBudget)}`
            : comparing
              ? `周损失 ${hours(system.lossHoursPerWeek)} → ${hours(done.lossHoursPerWeek)}（预算 ${hours(weeklyBudget)}）· 频次 ${rateChange(system.rate * 168, done.rate * 168).join(" → ")}`
              : `周损失 ${hours(system.lossHoursPerWeek)} / 预算 ${hours(weeklyBudget)} · ${rateText(system.rate * 168)}`}
        </T>
      </g>
    </g>
  );
}

/** 原口径的画法：Atlas 950 代表性超节点（16 个计算柜 × 64 个模组）。 */
function AtlasDrawing() {
  const { model } = useWorkbench(),
    { active, opticalUnits } = useContext(Topo),
    supernodes = Math.ceil(model.scenario.cards / 1024);
  return (
    <svg
      viewBox="0 0 1280 968"
      role="img"
      aria-label={`系统架构图（${viewNames[active]}）`}
    >
      {/* 跨超节点网络 */}
      <Hit slot="l2">
        <Box x={12} y={12} w={846} h={92} fill="#f5f8fc" />
        <T x={28} y={40} size={15} weight={650}>
          跨超节点网络
        </T>
        <T x={28} y={62} fill={muted}>
          Leaf / Spine 交换机，经 IO 刀片与 UB 网卡接入
        </T>
        <T x={28} y={84} size={11.5} fill={muted}>
          指标与超节点内的 L2 互联合并标注
        </T>
        <Equipment x={430} y={24} w={150} label="Spine" slot="l2" />
        <Equipment x={640} y={60} w={150} label="Leaf" slot="l2" />
        <Link d="M580 38H610V74H640" />
      </Hit>
      {/* 共享存储 */}
      <Hit slot="storage">
        <Box x={874} y={12} w={394} h={92} fill="#faf8f2" stroke="#ddd5c2" />
        <T x={890} y={40} size={15} weight={650}>
          共享存储
        </T>
        <T x={890} y={62} fill={muted}>
          检查点与数据集
        </T>
        {[0, 1, 2, 3].map((i) => (
          <Swatch
            key={i}
            x={890 + i * 30}
            y={74}
            width={24}
            height={14}
            rx={3}
            slot="storage"
            domain="plain"
          />
        ))}
        <Tag x={1050} y={38} slot="storage" />
      </Hit>

      {/* 代表性超节点 */}
      <Box
        x={12}
        y={120}
        w={1256}
        h={640}
        fill="#fafcfe"
        stroke={frame}
        r={12}
      />
      <T x={28} y={146} size={16} weight={700}>
        代表性超节点 · 1024 NPU 模组
      </T>
      <T x={296} y={146} fill={muted}>
        全集群约 {count(supernodes)} 个
      </T>
      <T x={776} y={146} size={14} weight={650} fill={network}>
        超节点内互联 · 8 平面 · UB 链路
      </T>

      {/* 计算柜 */}
      <Box x={28} y={158} w={716} h={92} fill="#f3f9f6" stroke="#d5e6dc" />
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
        const x = 40 + i * 74;
        return (
          <g key={i}>
            <rect
              x={x}
              y={166}
              width={58}
              height={76}
              rx={5}
              fill="#fff"
              stroke="#9fbcb7"
            />
            {[0, 1, 2, 3, 4].map((j) => (
              <rect
                key={j}
                x={x + 7}
                y={173 + j * 10.5}
                width={44}
                height={7}
                rx={2}
                fill="#e9f4ef"
                stroke="#b9d9cd"
              />
            ))}
            <T x={x + 29} y={238} size={10} fill={compute} anchor="middle">
              {i === 7 ? "…柜16" : `柜${i + 1}`}
            </T>
          </g>
        );
      })}
      <T x={640} y={200} size={12.5} weight={600} fill={compute}>
        16 计算柜
      </T>
      <T x={640} y={219} fill={muted}>
        × 64 模组
      </T>

      {/* 计算柜展开 */}
      <Box x={28} y={262} w={716} h={486} stroke="#bed6ca" />
      <T x={44} y={286} size={13} weight={650} fill={compute}>
        计算柜展开 · 每柜 8 个节点，每节点 8 个 NPU 模组
      </T>
      <Box x={44} y={298} w={336} h={74} fill="#f5faf7" stroke="#cfe2d8" />
      <T x={56} y={318} size={12.5} weight={600} fill={compute}>
        计算板 · 8 模组
      </T>
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <Cell
          key={i}
          x={56 + i * 40}
          y={330}
          w={34}
          h={28}
          label="NPU"
          slot="npu"
          size={10}
        />
      ))}

      {/* NPU 模组内部 */}
      <Box x={44} y={382} w={336} h={250} fill="#eef7f2" stroke="#bed6ca" />
      <T x={56} y={404} size={13} weight={650} fill={compute}>
        NPU 模组内部
      </T>
      <Hit slot="aicore">
        <Cell x={56} y={416} w={96} h={42} label="AICore" slot="aicore" />
        <Tag x={162} y={417} slot="aicore" />
      </Hit>
      <Hit slot="npu">
        <Cell
          x={56}
          y={468}
          w={96}
          h={42}
          label="SRAM / 逻辑"
          slot="npu"
          size={11.5}
        />
        <Tag x={162} y={469} slot="npu" />
      </Hit>
      <Hit slot="hbm">
        <Cell x={56} y={520} w={96} h={42} label="HBM" slot="hbm" />
        <Tag x={162} y={521} slot="hbm" />
      </Hit>
      <Cell x={56} y={572} w={96} h={42} label="IO Die" slot="l1" />
      <T x={164} y={590} size={11.5} fill={muted}>
        片内互联出口
      </T>
      <T x={164} y={607} size={11.5} fill={muted}>
        与 L1 互联刀片合并标注 →
      </T>

      {/* 计算节点 */}
      <Hit slot="node">
        <Box x={44} y={642} w={336} h={96} fill="#f5faf7" stroke="#cfe2d8" />
        <T x={56} y={663} size={12.5} weight={600} fill={compute}>
          计算节点 · CPU / DDR / SSD / 板级连接
        </T>
        {["CPU", "DDR", "SSD"].map((name, i) => (
          <Cell
            key={name}
            x={56 + i * 35}
            y={686}
            w={31}
            h={22}
            label={name}
            slot="node"
            size={9.5}
          />
        ))}
        <Tag x={166} y={677} slot="node" />
      </Hit>

      {/* L1 互联刀片 */}
      <Hit slot="l1">
        <Box
          x={396}
          y={298}
          w={332}
          h={112}
          fill={networkPanel}
          stroke={networkStroke}
        />
        <T x={410} y={320} size={13} weight={650} fill={network}>
          L1 互联刀片 × 4 / 柜
        </T>
        <Equipment x={410} y={330} w={148} label="L1 · P1–P4" slot="l1" />
        <Equipment x={566} y={330} w={148} label="L1 · P5–P8" slot="l1" />
        <Tag x={410} y={364} slot="l1" />
      </Hit>
      {/* IO 刀片与网卡 */}
      <Hit slot="l2">
        <Box
          x={396}
          y={420}
          w={332}
          h={84}
          fill={networkPanel}
          stroke={networkStroke}
        />
        <T x={410} y={442} size={13} weight={650} fill={network}>
          IO 转换刀片 × 2 / 柜 · UB 网卡
        </T>
        <Equipment x={410} y={452} w={148} label="IO 1 · 网卡" slot="l2" />
        <Equipment x={566} y={452} w={148} label="IO 2 · 网卡" slot="l2" />
        <T x={410} y={496} size={11.5} fill={muted}>
          与 L2 / Leaf / Spine 合并标注
        </T>
      </Hit>
      {/* 供电与冷却 */}
      <Hit slot="power">
        <Box x={396} y={514} w={332} h={112} fill="#f7f8fa" />
        <T x={410} y={536} size={13} weight={650}>
          柜级供电与液冷
        </T>
        <Swatch
          x={410}
          y={546}
          width={70}
          height={22}
          rx={4}
          slot="power"
          domain="plain"
        />
        {[0, 1, 2, 3, 4].map((i) => (
          <rect
            key={i}
            x={420 + i * 11}
            y={551}
            width={5}
            height={12}
            rx={1}
            fill="#7c8797"
          />
        ))}
        <Swatch
          x={488}
          y={546}
          width={70}
          height={22}
          rx={4}
          slot="power"
          domain="plain"
        />
        <path
          d="M496 557q6-8 12 0t12 0 12 0 12 0"
          fill="none"
          stroke="#7c8797"
          strokeWidth={1.6}
        />
        <T x={568} y={561} size={11.5} fill={muted}>
          电源 · 冷却回路
        </T>
        <Tag x={410} y={576} slot="power" />
      </Hit>
      {/* 管理面 */}
      <Hit slot="management">
        <Box x={396} y={636} w={332} h={102} fill="#f7f8fa" />
        <T x={410} y={658} size={13} weight={650}>
          管理刀片 · BMC
        </T>
        <Swatch
          x={410}
          y={667}
          width={70}
          height={20}
          rx={4}
          slot="management"
          domain="plain"
        />
        <T
          x={445}
          y={681}
          size={10.5}
          weight={600}
          fill="#5b6676"
          anchor="middle"
        >
          BMC
        </T>
        <T x={490} y={681} size={11.5} fill={muted}>
          带外管理与监控
        </T>
        <Tag x={410} y={692} slot="management" />
      </Hit>

      {/* 互联柜与 L2 */}
      <Hit slot="l2">
        <Box x={760} y={158} w={492} h={300} stroke="#cbd6e6" />
        {[0, 1].map((cabinet) => {
          const x = 776 + cabinet * 238;
          return (
            <g key={cabinet}>
              <Box
                x={x}
                y={170}
                w={222}
                h={218}
                fill={networkPanel}
                stroke="#c2cce6"
              />
              <T x={x + 12} y={192} size={12.5} weight={650} fill={network}>
                互联柜 {cabinet + 1}
              </T>
              {[0, 1, 2, 3].map((row) => {
                const y = 204 + row * 44;
                return (
                  <g key={row}>
                    <T
                      x={x + 10}
                      y={y + 18.5}
                      size={11.5}
                      weight={600}
                      fill={network}
                    >
                      P{cabinet * 4 + row + 1}
                    </T>
                    <Equipment x={x + 40} y={y} w={84} label="L2" slot="l2" />
                    <Equipment x={x + 130} y={y} w={84} label="L2" slot="l2" />
                  </g>
                );
              })}
            </g>
          );
        })}
        <Tag x={776} y={404} slot="l2" />
        <T x={994} y={421} size={11.5} fill={muted}>
          含 L2、Leaf / Spine、
        </T>
        <T x={994} y={438} size={11.5} fill={muted}>
          IO 转换刀片与 UB 网卡
        </T>
      </Hit>
      {/* 光模块 */}
      <Hit slot="optical">
        <Box x={760} y={470} w={492} h={118} stroke="#cbd6e6" />
        <T x={776} y={492} size={13} weight={650} fill={network}>
          光模块与光链路{opticalUnits}
        </T>
        <rect
          x={776}
          y={506}
          width={46}
          height={22}
          rx={4}
          fill="#fff"
          stroke={network}
        />
        <T
          x={799}
          y={521}
          size={11}
          weight={600}
          fill={network}
          anchor="middle"
        >
          L1
        </T>
        <Swatch
          x={828}
          y={509}
          width={24}
          height={16}
          rx={3}
          slot="optical"
          domain="network"
        />
        <Link d="M852 517H932" />
        <Swatch
          x={932}
          y={509}
          width={24}
          height={16}
          rx={3}
          slot="optical"
          domain="network"
        />
        <rect
          x={962}
          y={506}
          width={46}
          height={22}
          rx={4}
          fill="#fff"
          stroke={network}
        />
        <T
          x={985}
          y={521}
          size={11}
          weight={600}
          fill={network}
          anchor="middle"
        >
          L2
        </T>
        <Tag x={1030} y={497} slot="optical" />
        <T x={776} y={554} size={11.5} fill={muted}>
          装在 L1 ↔ L2 及出口链路的两端
        </T>
        <T x={776} y={572} size={11.5} fill={muted}>
          频次含降速的亚健康（不打断任务）
        </T>
      </Hit>
      <Legend />
      {/* 连线 */}
      <Link d="M380 344H396" color={compute} />
      <Link d="M152 593h6" color={compute} />
      <Link d="M728 344H744V280H760" />
      <Link d="M728 466H752V88" dashed />
      <Link d="M1006 458V470" />
      <Link d="M1071 104V120" dashed />

      <Footer />
    </svg>
  );
}

/** 组网口径的画法：按组网参数画出集群、超节点、pod 和一张卡，数量都取自组网。 */
function TopologyDrawing() {
  const { model } = useWorkbench(),
    { active } = useContext(Topo),
    topology = model.topology!,
    counts = topologyCounts(topology),
    work = topology.cardsPerPod - topology.spareCardsPerPod,
    shownPods = Math.min(topology.podsPerSupernode, 16),
    morePods = topology.podsPerSupernode > 16,
    // 每行一个刀片；刀片数不合适时按固定列数排
    byBlade =
      topology.bladesPerPod > 0 &&
      topology.bladesPerPod <= 8 &&
      topology.cardsPerPod % topology.bladesPerPod === 0 &&
      topology.cardsPerPod / topology.bladesPerPod <= 16,
    cols = byBlade
      ? topology.cardsPerPod / topology.bladesPerPod
      : topology.cardsPerPod <= 16
        ? 4
        : topology.cardsPerPod <= 64
          ? 8
          : 12,
    shownCards = Math.min(topology.cardsPerPod, cols * 8),
    rows = Math.ceil(shownCards / cols),
    cellW = Math.min(18, Math.floor((280 - (cols - 1) * 4) / cols)),
    gridBottom = 304 + rows * 18,
    number = (value: number) => String(Number(value.toFixed(2))),
    // 英文名（如 pod）与前后的中文之间留空格
    pod = /^[\x20-\x7e]+$/.test(topology.podName)
      ? ` ${topology.podName} `
      : topology.podName,
    basis = (per: string) =>
      per === "card" ? "每卡" : per === "pod" ? `每${pod}`.trim() : "每超节点",
    clip = (text: string, max: number) =>
      text.length > max ? text.slice(0, max - 1) + "…" : text,
    outward = counts.connections.filter(
      (c) => c.scope === "cluster" && c.count > 0,
    ),
    shownLinks = counts.connections.slice(0, 4),
    parts: [string, DiagramSlot][] = [
      ["AICore", "aicore"],
      ["NPU 其余", "npu"],
      ["HBM", "hbm"],
      ["IO Die", "l1"],
      ["Hi-ONE", "hi-one"],
    ];
  return (
    <svg
      viewBox="0 0 1280 968"
      role="img"
      aria-label={`系统架构图（${viewNames[active]}）`}
    >
      {/* 跨超节点网络 */}
      <Hit slot="l2">
        <Box x={12} y={12} w={846} h={92} fill="#f5f8fc" />
        <T x={28} y={40} size={15} weight={650}>
          跨超节点网络
        </T>
        <T x={28} y={62} fill={muted}>
          全集群 {count(topology.supernodes)} 个超节点
          {outward.length > 0 &&
            `，每个超节点对外 ${count(outward.reduce((sum, c) => sum + c.perSupernode, 0))} 条链路`}
        </T>
        <T x={28} y={84} size={11.5} fill={muted}>
          交换设备的指标与超节点内的合并标注；各层连接见右侧“互联”
        </T>
        <Equipment x={560} y={24} w={130} label="交换设备" slot="l2" />
        <Equipment x={706} y={60} w={130} label="交换设备" slot="l2" />
        <Link d="M690 38H698V74H706" />
      </Hit>
      {/* 共享存储 */}
      <Hit slot="storage">
        <Box x={874} y={12} w={394} h={92} fill="#faf8f2" stroke="#ddd5c2" />
        <T x={890} y={40} size={15} weight={650}>
          共享存储
        </T>
        <T x={890} y={62} fill={muted}>
          检查点与数据集
        </T>
        {[0, 1, 2, 3].map((i) => (
          <Swatch
            key={i}
            x={890 + i * 30}
            y={74}
            width={24}
            height={14}
            rx={3}
            slot="storage"
            domain="plain"
          />
        ))}
        <Tag x={1050} y={38} slot="storage" />
      </Hit>

      {/* 代表性超节点 */}
      <Box
        x={12}
        y={120}
        w={1256}
        h={640}
        fill="#fafcfe"
        stroke={frame}
        r={12}
      />
      <T x={28} y={146} size={16} weight={700}>
        代表性超节点 · {count(counts.cardsPerSupernode)} 卡
      </T>
      <T x={300} y={146} fill={muted}>
        {count(topology.podsPerSupernode)} 个{pod} × {topology.cardsPerPod}{" "}
        卡；全集群 {count(topology.supernodes)} 个超节点、{count(counts.cards)}{" "}
        卡
      </T>

      {/* pod 一览 */}
      <Box x={28} y={158} w={716} h={92} fill="#f3f9f6" stroke="#d5e6dc" />
      {Array.from({ length: shownPods }, (_, i) => {
        const x = 40 + i * 43,
          last = morePods && i === shownPods - 1;
        return last ? (
          <T key={i} x={x + 2} y={196} size={11.5} fill={muted}>
            … 共 {topology.podsPerSupernode}
          </T>
        ) : (
          <g key={i}>
            <Swatch
              x={x}
              y={168}
              width={35}
              height={50}
              rx={5}
              slot="npu"
              domain="compute"
            />
            {i === 0 && (
              <rect
                x={x - 2}
                y={166}
                width={39}
                height={54}
                rx={7}
                fill="none"
                stroke={compute}
                strokeWidth={1.6}
              />
            )}
            <T
              x={x + 17.5}
              y={197}
              size={10.5}
              weight={600}
              fill={compute}
              anchor="middle"
            >
              {clip(topology.podName, 3)}
            </T>
          </g>
        );
      })}
      <T x={40} y={240} size={11.5} fill={muted}>
        每个超节点 {count(topology.podsPerSupernode)} 个{pod}，下面展开其中一个
      </T>

      {/* pod 展开 */}
      <Box x={28} y={262} w={716} h={486} />
      <T x={44} y={288} size={14} weight={650}>
        {pod.trimStart()}展开 · {topology.cardsPerPod} 卡
        {topology.spareCardsPerPod > 0 &&
          `（${work} 工作 + ${topology.spareCardsPerPod} 备份）`}
        {topology.bladesPerPod > 1 &&
          ` · ${topology.bladesPerPod} 个刀片或节点`}
      </T>
      <Hit slot="npu">
        {Array.from({ length: shownCards }, (_, i) => {
          const x = 44 + (i % cols) * (cellW + 4),
            y = 304 + Math.floor(i / cols) * 18,
            spare = i >= topology.cardsPerPod - topology.spareCardsPerPod;
          return spare ? (
            <rect
              key={i}
              x={x}
              y={y}
              width={cellW}
              height={14}
              rx={3}
              fill="#fff"
              stroke="#98a2b3"
              strokeDasharray="3 2"
            />
          ) : (
            <Swatch
              key={i}
              x={x}
              y={y}
              width={cellW}
              height={14}
              rx={3}
              slot="npu"
              domain="compute"
            />
          );
        })}
        <T x={44} y={gridBottom + 14} size={11.5} fill={muted}>
          一格一张卡
          {byBlade && topology.bladesPerPod > 1 && "，每行一个刀片或节点"}
          {topology.spareCardsPerPod > 0 && "，虚线为备份卡"}
          {shownCards < topology.cardsPerPod && `（只画了前 ${shownCards} 张）`}
        </T>
      </Hit>
      <Hit slot="node">
        <Box x={44} y={480} w={290} h={92} fill="#f7f8fa" />
        <T x={56} y={502} size={12.5} weight={650}>
          节点与板级 · CPU / DDR / SSD
        </T>
        <Tag x={56} y={516} slot="node" />
      </Hit>

      {/* 一张卡展开 */}
      <T x={352} y={304} size={12.5} weight={650}>
        一张卡上的部件
      </T>
      {parts.map(([label, slot], index) => {
        const y = 316 + index * 52;
        return (
          <Hit key={slot} slot={slot}>
            <Cell x={352} y={y} w={96} h={42} label={label} slot={slot} />
            <Tag x={458} y={y + 1} slot={slot} />
          </Hit>
        );
      })}

      {/* 供电冷却与管理面 */}
      <Hit slot="power">
        <Box x={44} y={588} w={336} h={148} fill="#f7f8fa" />
        <T x={56} y={612} size={13} weight={650}>
          柜级供电与冷却
        </T>
        <T x={56} y={632} size={11.5} fill={muted}>
          供电、液冷与风扇
        </T>
        <Tag x={56} y={652} slot="power" />
      </Hit>
      <Hit slot="management">
        <Box x={396} y={588} w={336} h={148} fill="#f7f8fa" />
        <T x={408} y={612} size={13} weight={650}>
          管理面
        </T>
        <T x={408} y={632} size={11.5} fill={muted}>
          管理刀片、BMC
        </T>
        <Tag x={408} y={652} slot="management" />
      </Hit>

      {/* 互联：各层连接 */}
      <Hit slot="optical">
        <Box
          x={760}
          y={158}
          w={492}
          h={206}
          fill={networkPanel}
          stroke={networkStroke}
        />
        <T x={776} y={184} size={14} weight={650} fill={network}>
          互联
        </T>
        <T x={814} y={184} size={11.5} fill={muted}>
          {clip(topology.layers, 37)}
        </T>
        {shownLinks.map((link, i) => (
          <T key={link.id} x={776} y={206 + i * 17} size={11.5} fill={muted}>
            {clip(link.name, 14)}：{linkMediumNames[link.medium]}
            {link.count > 0
              ? link.per === "supernode"
                ? `，每超节点 ${count(link.perSupernode)} 条`
                : `，${basis(link.per)} ${number(link.count)} 条、每超节点 ${count(link.perSupernode)} 条`
              : "，不单独计链路故障"}
            {link.medium === "optical" &&
              link.count > 0 &&
              (link.protected ? "，带保护" : "，无保护")}
          </T>
        ))}
        {counts.connections.length > shownLinks.length && (
          <T x={1236} y={184} size={11.5} fill={muted} anchor="end">
            共 {counts.connections.length} 层
          </T>
        )}
        <Tag x={776} y={278} slot="optical" w={236} />
        <T x={1024} y={296} size={11.5} fill={muted}>
          光链路 {count(counts.links)} 条
        </T>
        <T x={1024} y={314} size={11.5} fill={muted}>
          折合每卡 {number(counts.linksPerCard)} 条
        </T>
        <T x={776} y={354} size={11.5} fill={muted}>
          “中断”只数打断任务的次数；被接住、不打断任务的不算，性能损失计入周损失
        </T>
      </Hit>
      {/* 交换设备与网卡 */}
      <Hit slot="l2">
        <Box
          x={760}
          y={376}
          w={492}
          h={212}
          fill={networkPanel}
          stroke={networkStroke}
        />
        <T x={776} y={402} size={14} weight={650} fill={network}>
          交换设备与网卡
        </T>
        <Equipment x={776} y={416} w={150} label="交换设备" slot="l2" />
        <Equipment x={940} y={416} w={150} label="网卡" slot="l2" />
        <Tag x={776} y={462} slot="l2" />
        <T x={776} y={536} size={11.5} fill={muted}>
          含超节点内和跨超节点的交换设备
        </T>
      </Hit>
      <Legend />

      {/* 连线 */}
      <Link d="M744 204H760" />
      <Link d="M744 480H760" />
      <Link d="M435 104V120" dashed />
      <Link d="M1071 104V120" dashed />
      <Footer />
    </svg>
  );
}

/**
 * 系统架构图：按 Atlas 950 超节点的硬件拓扑绘制（计算柜、计算板、NPU 模组、
 * L1 / L2 互联、Spine / Leaf、存储、供电冷却与管理面），并把各模块的指标标注在对应硬件上。
 */
export default function ArchitectureDiagram({
  views,
  title,
  hint,
  onSelect,
  actions,
  compare = false,
}: {
  /** 在现状视图上同时标出改进后（第 3 步方案生效后）的结果。 */
  compare?: boolean;
  /** 可切换的视图；第一个为默认。 */
  views: DiagramView[];
  title: string;
  hint?: string;
  onSelect?: (moduleId: string) => void;
  actions?: ReactNode;
}) {
  const { model, analysis } = useWorkbench(),
    [view, setView] = useState<DiagramView>(views[0]),
    tooltip = useTooltip(),
    graded = !!model.topology;
  const active = views.includes(view) ? view : views[0],
    assessed = active === "design" ? analysis.design : analysis.baseline,
    // 对照只在现状视图上做：每个标记同时写现状和改进后
    comparing = compare && active === "baseline",
    { allocation } = analysis,
    // 光模块每卡折合的只数取自放在这个位置的模块，不写死
    opticalCount = model.modules
      .filter((m) => m.anchor === "optical" && m.scaling === "per-card")
      .reduce((sum, m) => sum + m.unitsPerCard, 0),
    // 数量为 1 表示按每卡等效 FIT 计，不标只数
    opticalUnits =
      opticalCount > 0 && Math.abs(opticalCount - 1) > 1e-9
        ? ` · 每卡约 ${Number(opticalCount.toFixed(1))} 只`
        : "";

  const infoOf = (ids: string[], name: string): SlotInfo | null => {
    if (!ids.length) return null;
    const parts = assessed.modules.filter((m) => ids.includes(m.id)),
      budgets = allocation.modules.filter((m) => ids.includes(m.id)),
      load = parts.reduce((sum, m) => sum + m.load, 0),
      // 组网口径的频次和 MTBF 只数打断任务的故障；单次等效损失仍按全部故障事件平均
      allRate = parts.reduce((sum, m) => sum + m.rate, 0),
      rate = graded
        ? parts.reduce((sum, m) => sum + m.interruptRate, 0)
        : allRate,
      targetLoad = budgets.reduce((sum, m) => sum + m.load, 0),
      usage = targetLoad > 0 ? load / targetLoad : load > 0 ? Infinity : 0;
    const after = (() => {
      if (!comparing) return undefined;
      const done = analysis.design.modules.filter((m) => ids.includes(m.id)),
        doneLoad = done.reduce((sum, m) => sum + m.load, 0),
        doneAll = done.reduce((sum, m) => sum + m.rate, 0),
        doneRate = graded
          ? done.reduce((sum, m) => sum + m.interruptRate, 0)
          : doneAll;
      return {
        availability: 1 / (1 + doneLoad),
        weeklyLossHours:
          (done.reduce((sum, m) => sum + m.lossHours, 0) * 168) /
          model.scenario.hours,
        weeklyEvents: doneRate * 168,
        mttrHours: doneAll > 0 ? doneLoad / doneAll : 0,
        usage:
          targetLoad > 0 ? doneLoad / targetLoad : doneLoad > 0 ? Infinity : 0,
      };
    })();
    return {
      after,
      ids,
      name,
      availability: 1 / (1 + load),
      targetAvailability: 1 / (1 + targetLoad),
      fitPerCard: parts.reduce((sum, m) => sum + m.fitPerCard, 0),
      mtbfHours: rate > 0 ? 1 / rate : Infinity,
      mttrHours: allRate > 0 ? load / allRate : 0,
      lossHours: parts.reduce((sum, m) => sum + m.lossHours, 0),
      weeklyLossHours:
        (parts.reduce((sum, m) => sum + m.lossHours, 0) * 168) /
        model.scenario.hours,
      weeklyEvents: rate * 168,
      observedEvents: graded
        ? parts.reduce(
            (sum, m) =>
              sum + (m.rate > 0 ? (m.events * m.interruptRate) / m.rate : 0),
            0,
          )
        : parts.reduce((sum, m) => sum + m.events, 0),
      budgetHours: budgets.reduce((sum, m) => sum + m.lossHours, 0),
      weeklyBudgetHours: budgets.reduce(
        (sum, m) => sum + m.lossHoursPerWeek,
        0,
      ),
      usage,
      share: parts.reduce((sum, m) => sum + m.share, 0),
      // 对照时圆点看改进后是否在预算内
      tone: active === "target" ? "idle" : toneOf(after ? after.usage : usage),
    };
  };
  const drawn = slotsOf(model),
    slots = Object.fromEntries(
      drawn.map((slot) => {
        const members = model.modules.filter((m) => m.anchor === slot);
        return [
          slot,
          infoOf(
            members.map((m) => m.id),
            members.map((m) => m.name).join("、"),
          ),
        ];
      }),
    ) as Record<DiagramSlot, SlotInfo | null>;
  const unplaced = model.modules.filter(
    (m) => !(drawn as readonly string[]).includes(m.anchor),
  );

  const describe = (info: SlotInfo) =>
    active === "target"
      ? `${info.name}，目标可用度 ${percent(info.targetAvailability)}，损失预算 ${hours(info.budgetHours)}`
      : info.after
        ? `${info.name}，可用度现状 ${percent(info.availability)}、改进后 ${percent(info.after.availability)}，目标 ${percent(info.targetAvailability)}；周损失 ${hours(info.weeklyLossHours)} → ${hours(info.after.weeklyLossHours)}；故障频次 ${rateText(info.weeklyEvents)} → ${rateText(info.after.weeklyEvents)}`
        : `${info.name}，${viewNames[active]}可用度 ${percent(info.availability)}，目标 ${percent(info.targetAvailability)}，${usageLabel(info.usage)}`;
  // 目标视图只给目标和预算：现状要到第 2 步评估才出现
  const details = (info: SlotInfo) =>
    active === "target" ? (
      <>
        <strong>{percent(info.targetAvailability)}</strong>
        <span>{info.name} · 目标可用度</span>
        <strong>{hours(info.budgetHours)}</strong>
        <span>窗口损失预算</span>
      </>
    ) : (
      <>
        <strong>{percent(info.availability)}</strong>
        <span>
          {info.name} · {active === "design" ? "设计后" : "现状"}可用度
        </span>
        <strong>{percent(info.targetAvailability)}</strong>
        <span>目标可用度</span>
        <strong>{fit(info.fitPerCard)} FIT</strong>
        <span>每卡故障率</span>
        <strong>{rateText(info.weeklyEvents)}</strong>
        <span>
          {graded
            ? "连续运行 168 小时打断任务的次数"
            : "连续运行 168 小时的故障频次"}
        </span>
        <strong>{count(info.observedEvents, 1)} 次</strong>
        <span>本窗口实际发生（已扣停机时间）</span>
        <strong>
          {hours(info.lossHours)} / {hours(info.budgetHours)}
        </strong>
        <span>窗口损失 / 预算</span>
        <strong>{duration(info.mtbfHours)}</strong>
        <span>{graded ? "MTBF（只数打断任务的）" : "MTBF"}</span>
        <strong>{duration(info.mttrHours)}</strong>
        <span>单次等效损失</span>
        <strong>
          {hours(info.lossHours)} / {hours(info.budgetHours)}
        </strong>
        <span>损失 / 预算</span>
        <strong>{usageLabel(info.usage)}</strong>
        <span>{info.after ? "现状与分配预算相比" : "与分配预算相比"}</span>
        {info.after && (
          <>
            <strong>
              {percent(info.after.availability)} ·{" "}
              {hours(info.after.weeklyLossHours)} / 周
            </strong>
            <span>改进后可用度 · 周损失</span>
            <strong>
              {rateText(info.after.weeklyEvents)} ·{" "}
              {duration(info.after.mttrHours)}
            </strong>
            <span>
              {graded
                ? "改进后中断次数 · 每次故障的等效损失"
                : "改进后故障频次 · 单次等效损失"}
            </span>
            <strong>{usageLabel(info.after.usage)}</strong>
            <span>改进后与分配预算相比</span>
          </>
        )}
      </>
    );

  const context: TopoContext = {
    slots,
    active,
    compare: comparing,
    onSelect,
    bind: tooltip.bind,
    describe,
    details,
    opticalUnits,
    graded,
  };

  return (
    <section className="rw-card rw-topo" aria-label={title}>
      <div className="rw-card-head">
        <h2>{title}</h2>
        <div className="rw-topo-tools">
          {actions}
          {views.length > 1 && (
            <div className="rw-tabs" role="tablist" aria-label="架构图显示">
              {views.map((item) => (
                <button
                  key={item}
                  role="tab"
                  aria-selected={item === active}
                  className={item === active ? "is-active" : ""}
                  onClick={() => setView(item)}
                >
                  {viewNames[item]}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {hint && <p className="rw-hint">{hint}</p>}
      {model.requirements && (
        <div className="rw-domain-strip">
          {analysis.requirements.map((d) => (
            <div key={d.id}>
              <strong>{d.name}</strong>
              {active !== "target" && (
                <span>
                  {active === "design"
                    ? "设计后 " + percent(d.design.availability, 5)
                    : "现状 " + percent(d.baseline.availability, 5)}
                </span>
              )}
              <span>
                {d.target === null
                  ? "分配目标 " + percent(d.allocatedTarget, 5)
                  : "目标 " + percent(d.target, 5)}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="rw-topo-scroll">
        <Topo.Provider value={context}>
          {model.topology ? <TopologyDrawing /> : <AtlasDrawing />}
        </Topo.Provider>
      </div>
      {unplaced.length > 0 && (
        <div className="rw-topo-extra">
          <strong>没有画在图上的模块</strong>
          {unplaced.map((module) => {
            const info = infoOf([module.id], module.name)!;
            const text =
              active === "target"
                ? `目标 ${percent(info.targetAvailability)} · 预算 ${hours(info.budgetHours)}`
                : info.after
                  ? `可用度 ${percent(info.availability)} → ${percent(info.after.availability)} · 周损失 ${hours(info.weeklyLossHours)} → ${hours(info.after.weeklyLossHours)} · 频次 ${rateChange(info.weeklyEvents, info.after.weeklyEvents).join(" → ")}（现状 → 改进后）· ${fit(info.fitPerCard)} FIT`
                  : `${percent(info.availability)} → 目标 ${percent(info.targetAvailability)} · ${fit(info.fitPerCard)} FIT · 损失 ${hours(info.lossHours)} / ${hours(info.budgetHours)}`;
            return onSelect ? (
              <button
                key={module.id}
                aria-label={describe(info)}
                onClick={() => onSelect(module.id)}
              >
                <b>{module.name}</b>
                {text}
                {active !== "target" && (
                  <Status tone={info.tone}>{usageLabel(info.usage)}</Status>
                )}
              </button>
            ) : (
              <span key={module.id} role="group" aria-label={describe(info)}>
                <b>{module.name}</b>
                {text}
                {active !== "target" && (
                  <Status tone={info.tone}>{usageLabel(info.usage)}</Status>
                )}
              </span>
            );
          })}
          <small>在“基础库配置 → 架构模块”里可以指定它们在图上的位置。</small>
        </div>
      )}
      {tooltip.node}
    </section>
  );
}
