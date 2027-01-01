import {
  evidenceStateNames,
  faultKindNames,
  levelNamesOf,
  originKindNames,
  paramNamesOf,
  quietName,
  recoveryLevels,
  type CoreModel,
  type MeasureEffect,
  type Origin,
  type OriginKind,
} from "./model";
import { presetTopology, topologyCounts, topologyPresets } from "./topology";

/**
 * 数据出处：把模型里的每个输入列出来，配上它是从哪来的。
 *
 * 出处存在模型的 origins 里，键是输入的位置；一个输入依次按下面的键查，先查到的算：
 * - scenario.cards / hours / target / targetCurve / overhead / reserve / passRatio
 * - module:<模块>.units、module:<模块>.target
 * - mode:<故障模式>.<字段> → mode:<故障模式> → modes:<hard|slow|sdc>.<字段>
 *   字段是 fit / coverage / detectHours / lateDetectHours / reworkHours / impact / quiet 或某个恢复级别
 * - measure:<措施>.<参数> → measure:<措施>
 * - 组网的各行没有登记时，取典型组网自带的资料（topology.shape、topology.part:<行>、topology.link:<行>）
 *
 * originValues 记下登记时各项的取值。当前值与它不同，说明登记之后被改过：出处对应的是原值。
 */
export const provenanceSections = [
  "scenario",
  "topology",
  "rate",
  "detect",
  "recover",
  "measure",
] as const;
export type ProvenanceSection = (typeof provenanceSections)[number];
export const provenanceSectionNames: Record<ProvenanceSection, string> = {
  scenario: "场景与目标",
  topology: "组网",
  rate: "故障率与数量",
  detect: "故障检测",
  recover: "恢复链",
  measure: "可靠性措施",
};

export interface ProvenanceRow {
  /** 输入的位置，也是登记出处时用的键。 */
  key: string;
  section: ProvenanceSection;
  /** 属于谁：场景、某个模块的某种故障、某项措施…… */
  subject: string;
  /** 哪个参数。 */
  field: string;
  /** 当前取值，给人看的写法。 */
  value: string;
  /** 当前取值，比较是否改动用。 */
  raw: string;
  /** 出处；null 表示没有登记。 */
  origin: Origin | null;
  /** 出处是按一类登记的（如“中断类故障的检出率”），不是单独登记给这一项的。 */
  shared: boolean;
  /** 登记之后取值被改过：出处对应的是原值。 */
  changed: boolean;
  /** 登记时的取值（只在改过时给出）。 */
  was?: string;
  /** 模型里随这一项带的说明（故障模式的依据、措施的理由、组网行的备注）。 */
  hint?: string;
  /** 附注：措施的启用状态与证据状态。 */
  tag?: string;
}

const trim = (value: number, digits: number) =>
  String(Number(value.toFixed(digits)));
const percentText = (value: number, digits = 2) =>
  trim(value * 100, digits) + "%";
/** 把小时数写成合适的单位。 */
export function durationText(hours: number) {
  if (hours === 0) return "0";
  const seconds = hours * 3600;
  if (seconds < 120) return trim(seconds, seconds < 10 ? 2 : 1) + " 秒";
  if (seconds < 7200) return trim(seconds / 60, 1) + " 分钟";
  if (hours < 72) return trim(hours, 1) + " 小时";
  return trim(hours / 24, 1) + " 天";
}
const fitText = (fit: number) =>
  (fit >= 100
    ? Math.round(fit).toLocaleString("en-US")
    : trim(fit, fit >= 10 ? 1 : 2)) + " FIT";
const cardsText = (cards: number) =>
  cards >= 10000 && cards % 10000 === 0
    ? cards / 10000 + " 万卡"
    : cards.toLocaleString("en-US") + " 卡";
const num = (value: number) => String(Number(value.toPrecision(10)));
const ascii = (text: string) => /^[\x20-\x7e]+$/.test(text);
const basisText = (per: string, podName: string) =>
  per === "card"
    ? "每卡"
    : per === "pod"
      ? ascii(podName)
        ? `每 ${podName}`
        : `每${podName}`
      : "每超节点";

/** 一项措施把某个参数改成什么，一句话。 */
export function effectSummary(
  model: Pick<CoreModel, "topology">,
  effect: MeasureEffect,
) {
  const name = paramNamesOf(model)[effect.param],
    timed = /Hours$|\.hours$|\.failHours$/.test(effect.param),
    shown = (value: number) =>
      effect.param === "fit"
        ? fitText(value)
        : timed
          ? durationText(value)
          : percentText(value);
  switch (effect.op) {
    case "set":
      return `${name}：设为 ${shown(effect.value)}`;
    case "reduce":
      return effect.param === "coverage"
        ? `${name}：剩余漏检再减少 ${percentText(effect.value)}`
        : `${name}：降低 ${percentText(effect.value)}`;
    case "subtract":
      return `${name}：减少 ${shown(effect.value)}`;
    case "add":
      return `${name}：增加 ${shown(effect.value)}`;
    default:
      return `${name}：${shown(effect.value)}`;
  }
}

const familyKind = {
  given: "given",
  reference: "public",
  industry: "public",
  future: "public",
} as const;
type TopologyOf = NonNullable<CoreModel["topology"]>;
const shapeText = (topology: TopologyOf) => {
  const counts = topologyCounts(topology),
    pod = topology.podName;
  return (
    `${basisText("pod", pod)} ${topology.cardsPerPod} 卡` +
    (topology.spareCardsPerPod
      ? `（含 ${topology.spareCardsPerPod} 张备份）`
      : "") +
    `，每超节点 ${topology.podsPerSupernode} 个${ascii(pod) ? " " + pod : pod}，` +
    `${topology.supernodes} 个超节点，共 ${counts.cards.toLocaleString("en-US")} 卡`
  );
};
const shapeRaw = (t: TopologyOf) =>
  [t.cardsPerPod, t.spareCardsPerPod, t.bladesPerPod, t.podsPerSupernode].join(
    ":",
  );
const partRaw = (row: { per: string; count: number }) =>
  `${row.per}:${num(row.count)}`;
const linkRaw = (row: {
  per: string;
  count: number;
  medium: string;
  protected: boolean;
}) => `${row.medium}:${row.per}:${num(row.count)}:${row.protected ? 1 : 0}`;

/** 列出模型里的全部输入及其出处。 */
export function provenance(model: CoreModel): ProvenanceRow[] {
  const origins = model.origins ?? {},
    recorded = model.originValues ?? {},
    rows: ProvenanceRow[] = [],
    levelNames = levelNamesOf(model),
    moduleName = new Map(model.modules.map((m) => [m.id, m.name])),
    push = (
      section: ProvenanceSection,
      /** 依次查这些键；第一个是这一行自己的键。 */
      keys: string[],
      subject: string,
      field: string,
      value: string,
      raw: string,
      extra: {
        /** 都没登记时用的出处（如典型组网自带的资料），以及它对应的取值。 */
        fallback?: Origin | null;
        base?: { raw: string; text: string };
        /** 随组网自动变化的量：不检查是否改动。 */
        live?: boolean;
        hint?: string;
        tag?: string;
      } = {},
    ) => {
      const key = keys[0],
        found = keys.find((k) => origins[k]),
        origin = found ? origins[found] : (extra.fallback ?? null),
        before = found ? recorded[key] : extra.base,
        changed =
          !!origin && !extra.live && before !== undefined && before.raw !== raw;
      rows.push({
        key,
        section,
        subject,
        field,
        value,
        raw,
        origin,
        shared: !!found && found !== key,
        changed,
        ...(changed ? { was: before!.text } : {}),
        ...(extra.hint ? { hint: extra.hint } : {}),
        ...(extra.tag ? { tag: extra.tag } : {}),
      });
    };

  // ---------- 场景与目标 ----------
  const s = model.scenario,
    topology = model.topology;
  if (!topology)
    push(
      "scenario",
      ["scenario.cards"],
      "场景",
      "规模",
      cardsText(s.cards),
      num(s.cards),
    );
  push(
    "scenario",
    ["scenario.hours"],
    "场景",
    "评估窗口",
    durationText(s.hours),
    num(s.hours),
  );
  if (s.targetCurve.length)
    push(
      "scenario",
      ["scenario.targetCurve"],
      "场景",
      "规模–目标对照",
      s.targetCurve
        .map((p) => `${cardsText(p.cards)} ${percentText(p.target)}`)
        .join("，"),
      s.targetCurve.map((p) => `${p.cards}:${num(p.target)}`).join("|"),
    );
  push(
    "scenario",
    ["scenario.target", "scenario.targetCurve"],
    "场景",
    "可用度目标",
    percentText(s.target),
    num(s.target),
    // 组网口径下目标随规模档位从对照表里查，不单独检查
    { live: !!topology },
  );
  push(
    "scenario",
    ["scenario.overhead"],
    "场景",
    "公共开销（现状）",
    percentText(s.overhead),
    num(s.overhead),
  );
  push(
    "scenario",
    ["scenario.reserve"],
    "场景",
    "备卡冗余（现状）",
    percentText(s.reserve),
    num(s.reserve),
  );
  push(
    "scenario",
    ["scenario.passRatio"],
    "场景",
    "窗口达标比例要求",
    percentText(s.passRatio),
    num(s.passRatio),
  );
  for (const module of model.modules)
    if (module.fixedTarget !== null)
      push(
        "scenario",
        [`module:${module.id}.target`],
        module.name,
        "单独指定的目标",
        percentText(module.fixedTarget, 4),
        num(module.fixedTarget),
      );
  for (const domain of model.requirements?.domains ?? [])
    push(
      "scenario",
      [`domain:${domain.id}`],
      domain.name,
      "责任域的现状与目标",
      [
        domain.baselineAvailability !== null
          ? `现状 ${percentText(domain.baselineAvailability)}`
          : "",
        domain.targetAvailability !== null
          ? `目标 ${percentText(domain.targetAvailability, 4)}`
          : "",
      ]
        .filter(Boolean)
        .join("，"),
      `${domain.baselineAvailability}:${domain.targetAvailability}`,
      { hint: domain.source },
    );

  // ---------- 组网 ----------
  if (topology) {
    const preset = topologyPresets.find((p) => p.preset === topology.preset),
      pristine = preset
        ? presetTopology(
            preset.preset,
            topology.supernodes / topology.supernodesPerTier,
          )
        : null,
      presetOrigin = (rowKey: string, note: string): Origin | null =>
        preset
          ? {
              kind: preset.kinds?.[rowKey] ?? familyKind[preset.family],
              note,
              ...(preset.date ? { date: preset.date } : {}),
              refs: preset.refs ?? [],
            }
          : null;
    push(
      "topology",
      ["topology.shape"],
      topology.name,
      "集群构成",
      shapeText(topology),
      shapeRaw(topology),
      {
        fallback: presetOrigin("shape", preset?.source ?? ""),
        ...(pristine
          ? { base: { raw: shapeRaw(pristine), text: shapeText(pristine) } }
          : {}),
      },
    );
    for (const row of topology.parts) {
      const base = pristine?.parts.find((p) => p.id === row.id),
        text = (r: { per: string; count: number }) =>
          `${basisText(r.per, topology.podName)} ${num(r.count)} 个`;
      push(
        "topology",
        [`topology.part:${row.id}`],
        topology.name,
        `部件 · ${row.name}`,
        text(row),
        partRaw(row),
        {
          fallback: base
            ? presetOrigin(`part:${row.id}`, base.note || preset!.source)
            : null,
          ...(base ? { base: { raw: partRaw(base), text: text(base) } } : {}),
          hint: row.note,
        },
      );
    }
    for (const row of topology.connections) {
      const base = pristine?.connections.find((p) => p.id === row.id),
        text = (r: typeof row) =>
          (r.medium === "optical" ? "光" : "电") +
          (r.count > 0
            ? `，${basisText(r.per, topology.podName)} ${num(r.count)} 条`
            : "，不单独计链路") +
          (r.medium === "optical"
            ? r.protected
              ? "，带冗余保护"
              : "，无冗余保护"
            : "");
      push(
        "topology",
        [`topology.link:${row.id}`],
        topology.name,
        `连接 · ${row.name}`,
        text(row),
        linkRaw(row),
        {
          fallback: base
            ? presetOrigin(`link:${row.id}`, base.note || preset!.source)
            : null,
          ...(base ? { base: { raw: linkRaw(base), text: text(base) } } : {}),
          hint: row.note,
        },
      );
    }
  }

  // ---------- 部件数量 ----------
  for (const module of model.modules) {
    const key = `module:${module.id}.units`;
    if (module.unitSource === "topology")
      push(
        "rate",
        [key],
        module.name,
        "部件数量",
        `每卡 ${trim(module.unitsPerCard, 3)} 个`,
        num(module.unitsPerCard),
        {
          live: true,
          fallback: {
            kind: "given",
            note: "由组网的部件表、连接表折合到每卡后相加，随组网变化；各行的出处见“组网”",
            refs: [],
          },
        },
      );
    else if (module.unitsPerCard !== 1 || origins[key])
      push(
        "rate",
        [key],
        module.name,
        "部件数量",
        module.scaling === "fixed"
          ? `全系统 ${trim(module.unitsPerCard, 3)} 套`
          : `每卡 ${trim(module.unitsPerCard, 3)} 个`,
        num(module.unitsPerCard),
        { hint: module.note },
      );
  }

  // ---------- 故障率、检测、恢复链 ----------
  for (const mode of model.modes) {
    const subject = `${moduleName.get(mode.moduleId) ?? mode.moduleId} · ${mode.name}`,
      keys = (field: string) => [
        `mode:${mode.id}.${field}`,
        `mode:${mode.id}`,
        `modes:${mode.kind}.${field}`,
      ];
    push(
      "rate",
      keys("fit"),
      subject,
      `故障率（${faultKindNames[mode.kind]}）`,
      fitText(mode.fit),
      num(mode.fit),
      { hint: mode.evidence },
    );
    push(
      "detect",
      keys("coverage"),
      subject,
      "检出率",
      percentText(mode.coverage),
      num(mode.coverage),
    );
    if (mode.coverage > 0)
      push(
        "detect",
        keys("detectHours"),
        subject,
        "检测时间",
        durationText(mode.detectHours),
        num(mode.detectHours),
      );
    if (mode.coverage < 1)
      push(
        "detect",
        keys("lateDetectHours"),
        subject,
        "漏检后的发现时间",
        durationText(mode.lateDetectHours),
        num(mode.lateDetectHours),
      );
    if (mode.quiet && mode.quiet.success > 0)
      push(
        "recover",
        keys("quiet"),
        subject,
        quietName,
        `接住 ${percentText(mode.quiet.success)}，持续 ${durationText(mode.quiet.hours)}，期间损失 ${percentText(mode.quiet.impact)}`,
        [mode.quiet.success, mode.quiet.hours, mode.quiet.impact]
          .map(num)
          .join(":"),
      );
    let rollsBack = false;
    for (const level of recoveryLevels) {
      const step = mode.ladder[level];
      if (step.success <= 0 && !step.gate) continue;
      if (step.rollback) rollsBack = true;
      push(
        "recover",
        keys(level),
        subject,
        levelNames[level],
        `成功率 ${percentText(step.success)}，耗时 ${durationText(step.hours)}` +
          (step.failHours > 0
            ? `，失败白费 ${durationText(step.failHours)}`
            : "") +
          (step.impact < 1 ? `，期间损失 ${percentText(step.impact)}` : ""),
        [step.success, step.hours, step.failHours, step.impact]
          .map(num)
          .join(":"),
      );
    }
    if (rollsBack && mode.reworkHours > 0)
      push(
        "recover",
        keys("reworkHours"),
        subject,
        "回滚重算",
        durationText(mode.reworkHours),
        num(mode.reworkHours),
      );
    push(
      "recover",
      keys("impact"),
      subject,
      topology && mode.kind === "slow" ? "性能损失系数" : "影响系数",
      percentText(mode.impact),
      num(mode.impact),
    );
  }

  // ---------- 措施 ----------
  for (const measure of model.measures) {
    const tag = `${measure.enabled ? "已启用" : "候选"} · ${evidenceStateNames[measure.evidence]}`,
      hint = [measure.source, measure.rationale].filter(Boolean).join("："),
      seen = new Set<string>();
    for (const effect of measure.effects) {
      // 同一参数写了两条效果的情况很少见：键不能重复，后面的加上序号
      const own = `measure:${measure.id}.${effect.param}`,
        key = seen.has(own) ? `${own}#${seen.size}` : own,
        [field, ...rest] = effectSummary(model, effect).split("：");
      seen.add(own);
      push(
        "measure",
        [key, `measure:${measure.id}`],
        measure.name,
        field,
        rest.join("："),
        `${effect.op}:${num(effect.value)}`,
        { hint, tag },
      );
    }
    // 依赖冗余链路的措施，适用比例随组网自动算，不算输入
    if (measure.applicability < 1 && !measure.requires)
      push(
        "measure",
        [`measure:${measure.id}.applicability`, `measure:${measure.id}`],
        measure.name,
        "适用比例",
        percentText(measure.applicability),
        num(measure.applicability),
        { hint, tag },
      );
  }
  return rows;
}

/**
 * 记下当前各项输入的取值，作为“登记出处时的取值”。场景搭好之后调用一次；
 * 之后再改数，provenance() 就能指出哪些出处对应的已经不是当前值。
 */
export function bindOrigins(model: CoreModel): CoreModel {
  if (!model.origins) return model;
  delete model.originValues;
  model.originValues = Object.fromEntries(
    provenance(model)
      .filter((row) => row.origin)
      .map((row) => [row.key, { raw: row.raw, text: row.value }]),
  );
  return model;
}

/** 给某一项输入登记（或改写）出处，并把当前取值记为登记时的取值。就地修改。 */
export function setOrigin(model: CoreModel, key: string, origin: Origin) {
  const row = provenance(model).find((r) => r.key === key);
  model.origins = { ...(model.origins ?? {}), [key]: origin };
  if (row)
    model.originValues = {
      ...(model.originValues ?? {}),
      [key]: { raw: row.raw, text: row.value },
    };
  return model;
}

/** 按出处类别统计有多少项输入；没有登记的单列。 */
export function provenanceSummary(rows: readonly ProvenanceRow[]) {
  const counts = new Map<OriginKind | "none", number>();
  for (const row of rows) {
    const kind = row.origin?.kind ?? "none";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return {
    total: rows.length,
    changed: rows.filter((r) => r.changed).length,
    kinds: [...counts]
      .map(([kind, count]) => ({
        kind,
        name: kind === "none" ? "未登记" : originKindNames[kind],
        count,
      }))
      .sort((a, b) => b.count - a.count),
  };
}

/** 方便场景里写出处。 */
export const origin = (
  kind: OriginKind,
  note: string,
  date?: string,
  refs: string[] = [],
): Origin => ({ kind, note, ...(date ? { date } : {}), refs });
