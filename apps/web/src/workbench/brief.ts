import {
  applyMeasures,
  assess,
  checkpointOverhead,
  createEvaluator,
  effectSweep,
  evidenceStateNames,
  faultKindNames,
  higherIsBetter,
  layerOf,
  layerPotential,
  levelNamesOf,
  loadByStage,
  measureCategoryNames,
  measureLayerNames,
  methodNotes,
  minimumDegrees,
  NEGLIGIBLE_DROP,
  necessity,
  originKindNames,
  pathStageOf,
  references,
  robustMarginOf,
  provenance,
  provenanceSections,
  provenanceSummary,
  priorityPath,
  readParam,
  recoveryRoute,
  referenceOf,
  shapleyInteractions,
  sweetRoute,
  topologyPresets,
  type Analysis,
  type CoreModel,
  type Measure,
  type ProvenanceRow,
  type Reference,
  type UncertaintyResult,
  type VerificationResult,
} from "../../../../packages/core/src/index";
import { recoveryLevelNames, measureParamNames } from "./names";
import { applyEffect, baseValue, formatParam, isRatio } from "./helpers";
import {
  count,
  duration,
  fit,
  frequency,
  hours,
  percent,
  percentAgainst,
  points,
  scale,
} from "./format";

/**
 * 汇报页的内容模型：每页是一组画在 13.333 × 7.5 英寸画布上的图元。
 * 同一份图元既输出 PPT，也输出网页，所以两种报告的数字、图和版式完全一致。
 */
export type Run = { text: string; bold?: boolean; color?: string };
export type Align = "left" | "center" | "right";
export type Cell = string | { text: string; bold?: boolean; color?: string };
export type Prim =
  | {
      t: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      fill?: string;
      line?: string;
      radius?: number;
    }
  | {
      t: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      width?: number;
      dash?: boolean;
    }
  | {
      t: "text";
      x: number;
      y: number;
      w: number;
      h: number;
      runs: Run[];
      size: number;
      bold?: boolean;
      color?: string;
      align?: Align;
      valign?: "top" | "middle" | "bottom";
    }
  | {
      t: "table";
      x: number;
      y: number;
      w: number;
      colW: number[];
      head: string[];
      rows: Cell[][];
      size: number;
      align?: Align[];
    };
export interface BriefSlide {
  title: string;
  prims: Prim[];
}
export interface Brief {
  title: string;
  subtitle: string;
  slides: BriefSlide[];
}

export const briefSize = { width: 13.333, height: 7.5 };
/** 白底配色：蓝 = 组件级（降频次），橙 = 系统级（缩短单次损失、减少备卡冗余），绿 = 目标与达标。 */
export const briefColors = {
  ink: "101828",
  ink2: "475467",
  muted: "667085",
  line: "E4E7EC",
  soft: "F4F6F9",
  accent: "1D5FD0",
  blue: "2A78D6",
  orange: "EB6834",
  green: "0E9F6E",
  greenSoft: "E7F6EC",
  grey: "B9BEC7",
  greyLight: "D9DDE4",
  bad: "C4320A",
  warn: "B54708",
  white: "FFFFFF",
};
const C = briefColors,
  LEFT = 0.6,
  RIGHT = briefSize.width - 0.6,
  WIDTH = RIGHT - LEFT,
  TOP = 1.95,
  BOTTOM = 6.85;

/** 估算文字宽度（英寸）：中文按一个字宽，数字和拉丁字母约半个字宽。 */
const textWidth = (text: string, size: number) =>
  ([...text].reduce(
    (sum, ch) => sum + (ch.charCodeAt(0) > 0x2e80 ? 1 : 0.56),
    0,
  ) *
    size) /
  72;
const lineCount = (text: string, size: number, width: number) =>
  Math.max(1, Math.ceil(textWidth(text, size) / (width * 0.94)));
const lineHeight = (size: number) => (size / 72) * 1.5;
/** 按字数截断（中文计 1，数字和拉丁字母约计半个字），超出时加省略号。 */
const clip = (text: string, limit: number) => {
  let used = 0,
    out = "";
  for (const ch of text) {
    used += ch.charCodeAt(0) > 0x2e80 ? 1 : 0.56;
    if (used > limit) return out + "…";
    out += ch;
  }
  return out;
};

/**
 * 把一段话压到不超过给定行数：保留开头能放下的完整句子；连第一句都放不下时，
 * 退到最近的一个分句处收住。不用省略号，留下的一定是完整的句子或分句。
 */
const fitText = (
  content: string,
  size: number,
  width: number,
  maxLines: number,
) => {
  if (lineCount(content, size, width) <= maxLines) return content;
  const sentences = content.match(/[^。]+。?/g) ?? [content];
  let out = "";
  for (const sentence of sentences) {
    if (lineCount(out + sentence, size, width) > maxLines) break;
    out += sentence;
  }
  if (out) return out;
  const first = sentences[0];
  // 只在分号、逗号处收，而且括号和引号要成对：不把半个括号或列举到一半的话留在页面上
  const paired = (part: string, open: string, close: string) =>
    part.split(open).length === part.split(close).length;
  for (let end = first.length - 1; end > 0; end--) {
    if (!"；，".includes(first[end])) continue;
    const part = first.slice(0, end);
    if (!paired(part, "（", "）") || !paired(part, "“", "”")) continue;
    if (lineCount(part + "。", size, width) <= maxLines) return part + "。";
  }
  return first;
};

/** 估算表格高度（英寸）：按网页版的行距算，PPT 里的行略矮一些。 */
const tableHeight = (colW: number[], rows: Cell[][], size: number) => {
  const line = (size * 1.4) / 72,
    pad = 0.12;
  return rows.reduce(
    (sum, row) =>
      sum +
      pad +
      line *
        Math.max(
          ...row.map((cell, index) =>
            lineCount(
              typeof cell === "string" ? cell : cell.text,
              size,
              colW[index] - 0.17,
            ),
          ),
        ),
    line + pad,
  );
};

/** 规模的写法：整万的写“50 万卡”；不是整千的（如 10,368 卡）写实际卡数，不凑成“1 万卡”。 */
export const scaleText = (cards: number) =>
  cards >= 10000 && cards % 1000 !== 0 ? count(cards) + " 卡" : scale(cards);
/** 不带正负号的百分点差值：写差距、余量时用。 */
export const gapPoints = (value: number) => points(Math.abs(value)).slice(1);
/** 带正负号的变化量；小到两位小数下是 0 的写“不到 0.01 pp”，不写成 +0.00 或 −0.00。 */
export const changePoints = (value: number) =>
  Math.abs(value * 100) < 0.005 ? "不到 0.01 pp" : points(value);
// ---------- 数据来源与参考资料：汇报页和网页报告的附录共用 ----------
const kindNameOf = (kind: string) =>
  kind in originKindNames
    ? originKindNames[kind as keyof typeof originKindNames]
    : "未登记";
/** 待核实的输入：出处是反推、假设或没有登记的，以及登记之后取值被改过的。 */
export interface SourceGroup {
  section: ProvenanceRow["section"];
  /** 属于谁；几项合并成一行时写成“中断类故障（共 9 项）”这样。 */
  subject: string;
  /** 这一行合并了几项输入。 */
  inputs: number;
  field: string;
  value: string;
  kind: string;
  kindName: string;
  /** 出处说明，带日期。 */
  note: string;
  /** 登记后已改动的提示（没有改过时为空）。 */
  changed: string;
  /** 出处引用的参考资料标识。 */
  refs: string[];
}
/** 把待核实的输入列成表：参数、取值和出处都相同的并成一行，表才不会太长。 */
export function sourceGroups(
  model: CoreModel,
  rows: readonly ProvenanceRow[] = provenance(model),
): SourceGroup[] {
  const weak = rows.filter(
      (row) =>
        !row.origin ||
        row.origin.kind === "derived" ||
        row.origin.kind === "assumed" ||
        row.changed,
    ),
    modeOf = (row: ProvenanceRow) =>
      row.key.startsWith("mode:")
        ? model.modes
            .filter((mode) => row.key.startsWith(`mode:${mode.id}.`))
            .sort((a, b) => b.id.length - a.id.length)[0]
        : undefined,
    merged = new Map<string, ProvenanceRow[]>();
  for (const row of weak) {
    const key = [
      row.section,
      row.field,
      row.value,
      row.origin?.kind ?? "none",
      row.origin?.note ?? "",
      row.origin?.date ?? "",
      (row.origin?.refs ?? []).join(","),
      row.changed ? (row.was ?? "") : "",
      row.changed,
    ].join("\u0001");
    merged.set(key, [...(merged.get(key) ?? []), row]);
  }
  return [...merged.values()]
    .map((group) => {
      const [first] = group,
        subjects = [...new Set(group.map((row) => row.subject))],
        modes = group.map(modeOf),
        kinds = new Set(modes.map((mode) => mode?.kind)),
        sameKind = modes[0] && kinds.size === 1 && group.every((r) => r.shared),
        note = first.origin?.note || first.hint || "",
        date = first.origin?.date;
      return {
        section: first.section,
        subject:
          subjects.length === 1
            ? subjects[0]
            : sameKind
              ? `${faultKindNames[modes[0]!.kind]}类故障（共 ${subjects.length} 项）`
              : subjects.length <= 3
                ? subjects.join("、")
                : `${subjects.slice(0, 2).join("、")} 等 ${subjects.length} 项`,
        inputs: group.length,
        field: first.field,
        value: first.value,
        kind: first.origin?.kind ?? "none",
        kindName: kindNameOf(first.origin?.kind ?? "none"),
        note:
          (note || (first.origin ? "登记时没有写说明" : "没有登记出处")) +
          (date && !note.includes(date) ? `（${date}）` : ""),
        changed: first.changed
          ? `登记后已改动（原值 ${first.was ?? "—"}）`
          : "",
        refs: first.origin?.refs ?? [],
      };
    })
    .sort(
      (a, b) =>
        provenanceSections.indexOf(a.section) -
        provenanceSections.indexOf(b.section),
    );
}
/** 各来源类型各有多少项输入，一句话。 */
export function sourceCountsText(rows: readonly ProvenanceRow[]) {
  const summary = provenanceSummary(rows);
  return (
    `共 ${count(summary.total)} 项输入：` +
    summary.kinds.map((k) => `${k.name} ${count(k.count)} 项`).join("、") +
    (summary.changed
      ? `；其中 ${count(summary.changed)} 项登记出处之后改过取值`
      : "")
  );
}
/**
 * 实际引用到的参考资料：模型各项输入的出处、所用典型组网和“口径与方法”里引用的那些，按目录顺序。
 * missing 是引用了但目录里查不到的标识。
 */
export function citedReferences(
  model: CoreModel,
  rows: readonly ProvenanceRow[] = provenance(model),
  notes: readonly { refs: readonly string[] }[] = methodNotes,
) {
  const ids = new Set<string>(),
    preset = model.topology
      ? topologyPresets.find((p) => p.preset === model.topology!.preset)
      : undefined;
  for (const row of rows) for (const id of row.origin?.refs ?? []) ids.add(id);
  for (const id of preset?.refs ?? []) ids.add(id);
  for (const note of notes) for (const id of note.refs) ids.add(id);
  return {
    list: references.filter((ref) => ids.has(ref.id)),
    missing: [...ids].filter((id) => !referenceOf(id)),
  };
}
/** 一条参考资料在哪里能找到，以及有没有打开原文核对过。 */
export const referenceLocator = (ref: Reference) => ref.url ?? ref.path ?? "";
export const referenceStatus = (ref: Reference) =>
  ref.checked
    ? `${ref.checked} 打开原文核对`
    : ref.url
      ? "按题录引用，未打开原文核对"
      : "项目内资料";

/** 输入不确定性的两句话：区间与达标概率、影响最大的几项输入。浮动范围读结果里实际用的值。 */
export function uncertaintyText(result: UncertaintyResult) {
  const bySpread = new Map<number, string[]>();
  for (const { kind } of result.byKind) {
    const spread = result.spreads[kind];
    bySpread.set(spread, [...(bySpread.get(spread) ?? []), kindNameOf(kind)]);
  }
  const spreads = [...bySpread]
      .sort((a, b) => a[0] - b[0])
      .map(([spread, names]) => `${names.join("、")} ±${percent(spread, 0)}`)
      .join("；"),
    [low, high] = result.passInterval;
  return {
    summary: `输入按来源类型浮动时（${spreads}），设计后可用度 90% 区间 ${percent(result.design.p05)}–${percent(result.design.p95)}，达标概率 ${percent(result.passProbability, 0)}（${count(result.samples)} 次抽样，95% 置信区间 ${percent(low, 0)}–${percent(high, 0)}）。`,
    drivers: result.drivers
      .slice(0, 3)
      .map(
        (d) =>
          `${d.label}（${kindNameOf(d.kind)}，±${percent(d.spread, 0)}，只动这一项时设计后可用度 ${percent(d.low)}–${percent(d.high)}）`,
      ),
  };
}

const rect = (
  x: number,
  y: number,
  w: number,
  h: number,
  fill?: string,
  line?: string,
  radius?: number,
): Prim => ({ t: "rect", x, y, w, h, fill, line, radius });
const line = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width = 1,
  dash = false,
): Prim => ({ t: "line", x1, y1, x2, y2, color, width, dash });
const text = (
  x: number,
  y: number,
  w: number,
  h: number,
  content: string | Run[],
  size: number,
  options: Partial<Extract<Prim, { t: "text" }>> = {},
): Prim => ({
  t: "text",
  x,
  y,
  w,
  h,
  runs: typeof content === "string" ? [{ text: content }] : content,
  size,
  ...options,
});

/** 每页的公共部分：标题、一句话结论、页脚。 */
function frame(title: string, lead: string, footer: string, page: number) {
  // 标题太长时缩小字号，保证一行放得下
  const size = Math.min(
    26,
    Math.max(18, Math.floor((26 * WIDTH) / (textWidth(title, 26) * 1.08))),
  );
  return [
    text(LEFT, 0.42, WIDTH, 0.62, title, size, {
      bold: true,
      color: C.ink,
      valign: "middle",
    }),
    text(LEFT, 1.08, WIDTH, 0.72, lead, 14.5, { color: C.ink2 }),
    line(LEFT, 7.02, RIGHT, 7.02, C.line),
    text(LEFT, 7.08, 8, 0.28, footer, 10, { color: C.muted }),
    text(RIGHT - 2, 7.08, 2, 0.28, String(page), 10, {
      color: C.muted,
      align: "right",
    }),
  ];
}

/** 指标卡：小标题、大数字、一行说明。 */
function kpi(
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  note: string,
  color = C.ink,
): Prim[] {
  return [
    rect(x, y, w, h, C.white, C.line, 0.08),
    text(x + 0.22, y + 0.16, w - 0.44, 0.3, label, 12, { color: C.muted }),
    text(
      x + 0.22,
      y + 0.46,
      w - 0.44,
      h - 1.0,
      value,
      // 数字太长时缩小字号，保证一行放得下（按偏宽的字体估算）
      Math.min(
        30,
        Math.max(
          16,
          Math.floor((30 * (w - 0.5)) / (textWidth(value, 30) * 1.3)),
        ),
      ),
      { bold: true, color, valign: "middle" },
    ),
    text(x + 0.22, y + h - 0.5, w - 0.44, 0.36, note, 11.5, { color: C.ink2 }),
  ];
}

/** 要点列表：小方块做项目符号，可带加粗的小标题。 */
function bullets(
  x: number,
  y: number,
  w: number,
  items: { head?: string; text: string }[],
  size = 14,
  gap = 0.17,
) {
  const prims: Prim[] = [];
  let top = y;
  for (const item of items) {
    const full = (item.head ?? "") + item.text,
      height = lineCount(full, size, w - 0.28) * lineHeight(size);
    prims.push(
      rect(x, top + lineHeight(size) / 2 - 0.045, 0.09, 0.09, C.accent),
      text(
        x + 0.28,
        top,
        w - 0.28,
        height,
        [
          ...(item.head ? [{ text: item.head, bold: true, color: C.ink }] : []),
          { text: item.text },
        ],
        size,
        { color: C.ink2 },
      ),
    );
    top += height + gap;
  }
  return { prims, bottom: top };
}

/** 图例：色块加文字，横向排开。 */
function legend(x: number, y: number, items: [string, string][]) {
  const prims: Prim[] = [];
  let left = x;
  for (const [color, name] of items) {
    prims.push(
      rect(left, y + 0.06, 0.16, 0.16, color, undefined, 0.02),
      text(left + 0.22, y, textWidth(name, 11) + 0.2, 0.28, name, 11, {
        color: C.ink2,
        valign: "middle",
      }),
    );
    left += 0.22 + textWidth(name, 11) + 0.36;
  }
  return prims;
}

interface BarRow {
  name: string;
  value: number;
  label: string;
  color: string;
  /** 浅色的延伸段（如做到极限）。 */
  extra?: number;
  /** 行内的参考竖线（如预算）。 */
  mark?: number;
  sub?: string;
}
/** 横向条形图：名称在左，数值写在条的右边。 */
function hbars(
  x: number,
  y: number,
  w: number,
  h: number,
  rows: BarRow[],
  options: {
    nameW?: number;
    labelW?: number;
    max?: number;
    /** 横轴起点；默认从 0 开始。 */
    min?: number;
    /** 每行的最大高度。 */
    rowH?: number;
    target?: number;
    targetLabel?: string;
    /** 横轴不从 0 起时，在图下注明起点。 */
    axisNote?: boolean;
  } = {},
) {
  const prims: Prim[] = [],
    nameW = options.nameW ?? 2.6,
    labelW = options.labelW ?? 1.5,
    trackX = x + nameW + 0.12,
    trackW = w - nameW - labelW - 0.24,
    max =
      options.max ??
      Math.max(
        1e-12,
        ...rows.map((r) => Math.max(r.value, r.extra ?? 0, r.mark ?? 0)),
        options.target ?? 0,
      ),
    rowH = Math.min(options.rowH ?? 0.52, h / Math.max(rows.length, 1)),
    barH = Math.min(options.rowH ? 0.34 : 0.24, rowH * 0.5),
    min = options.min ?? 0,
    // 名称栏一行能放下的字数
    nameRoom = Math.floor((nameW * 0.94) / (11.5 / 72)),
    at = (value: number) =>
      Math.min(1, Math.max(0, (value - min) / (max - min || 1))) * trackW;
  rows.forEach((row, index) => {
    const top = y + index * rowH,
      mid = top + rowH / 2;
    prims.push(
      // 名称放不下一行时，行高够就折成两行，不截断
      text(
        x,
        top,
        nameW,
        rowH,
        clip(
          row.name,
          Math.max(18, nameRoom * Math.floor(rowH / lineHeight(11.5)) - 1),
        ),
        11.5,
        {
          color: C.ink,
          valign: "middle",
          align: "right",
        },
      ),
      rect(trackX, mid - barH / 2, trackW, barH, C.soft),
    );
    if (row.extra !== undefined && row.extra > row.value)
      prims.push(
        rect(trackX, mid - barH / 2, at(row.extra), barH, C.greyLight),
      );
    if (row.value > min)
      prims.push(
        rect(
          trackX,
          mid - barH / 2,
          Math.max(at(row.value), 0.02),
          barH,
          row.color,
        ),
      );
    if (row.mark !== undefined)
      prims.push(
        line(
          trackX + at(row.mark),
          mid - barH / 2 - 0.05,
          trackX + at(row.mark),
          mid + barH / 2 + 0.05,
          C.ink,
          1.5,
        ),
      );
    prims.push(
      text(trackX + trackW + 0.12, top, labelW, rowH, row.label, 11.5, {
        color: C.ink,
        bold: true,
        valign: "middle",
      }),
    );
  });
  if (options.target !== undefined) {
    const tx = trackX + at(options.target);
    prims.push(
      line(tx, y - 0.08, tx, y + rows.length * rowH + 0.04, C.green, 1.5, true),
      text(tx - 1.5, y - 0.36, 3, 0.28, options.targetLabel ?? "目标", 11, {
        color: C.green,
        bold: true,
        align: "center",
      }),
    );
  }
  if (options.axisNote && min > 0)
    prims.push(
      text(
        trackX,
        y + rows.length * rowH + 0.06,
        trackW + labelW,
        0.26,
        `横轴从 ${ratioText(min)} 起，只放大显示差别`,
        10,
        { color: C.muted },
      ),
    );
  return { prims, bottom: y + rows.length * rowH };
}

/**
 * 可用度横条的放大刻度：各行的值和目标往往只差零点几个百分点，从 0 画起看不出差别。
 * 起点取在最小值下方一点（留出最短那根条的长度），终点略高于最大值。
 */
function zoomAxis(values: number[], target: number) {
  const low = Math.min(target, ...values),
    high = Math.max(target, ...values),
    span = Math.max(high - low, 0.002),
    step =
      [0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001, 0.0005].find(
        (s) => s <= span / 4,
      ) ?? 0.0002,
    min = Math.max(0, Math.floor((low - span * 0.2) / step + 1e-9) * step);
  return { min, max: Math.min(1, high + span * 0.06) };
}

const layerColors = { component: C.blue, system: C.orange };
const layerColor = (measure: { category: Measure["category"] }) =>
  layerColors[layerOf(measure.category)];
const layerName = (measure: { category: Measure["category"] }) => {
  const layer = layerOf(measure.category);
  return layer === "component"
    ? "组件级"
    : "系统级·" + measureCategoryNames[measure.category];
};
const ratioText = (value: number) => Number((value * 100).toFixed(2)) + "%";
const paramText = (
  param: Measure["effects"][number]["param"],
  value: number,
) => (isRatio(param) ? ratioText(value) : formatParam(param, value));

/** “a → b”：两边单位相同时只在后面写一次单位；百分号两边都写。 */
function fromTo(a: string, b: string) {
  const unit = (text: string) => text.replace(/^[\d.,\s]+/, "");
  return unit(a) && unit(a) !== "%" && unit(a) === unit(b)
    ? `${a.slice(0, a.length - unit(a).length).trim()} → ${b}`
    : `${a} → ${b}`;
}

/** 措施主要参数“现状 → 计划”的写法。 */
export function effectSummary(model: CoreModel, measure: Measure) {
  const effect = measure.effects[0],
    name = measureParamNames[effect.param]
      .replace(" · ", "")
      .replace(" FIT", "");
  if (effect.op === "reduce")
    return `${effect.param === "coverage" ? "漏检率" : name.replace(" FIT", "")}降低 ${percent(effect.value, 0)}`;
  if (effect.op === "subtract")
    return `${name}减少 ${paramText(effect.param, effect.value)}`;
  if (effect.op === "add")
    return `${name}增加 ${paramText(effect.param, effect.value)}`;
  const base = baseValue(model, measure, effect.param);
  if (base !== null) {
    const next = applyEffect(effect, base, measure.applicability);
    // 取值和现状相同的措施（如一直在用、参数不改进的进程重调度）：写“保持”而不是“a → a”
    if (Math.abs(next - base) < 1e-12)
      return `${name}保持 ${paramText(effect.param, base)}`;
    return `${name} ${paramText(effect.param, base)} → ${paramText(effect.param, next)}`;
  }
  const values = model.modes
      .filter((mode) => measure.modeIds.includes(mode.id))
      .map((mode) => readParam(mode, effect.param)),
    worst = higherIsBetter(effect.param)
      ? Math.min(...values)
      : Math.max(...values);
  return `${name} ${paramText(effect.param, worst)} → ${paramText(effect.param, effect.value)}`;
}

/** 组合路径瀑布：每一行是加入一项措施后可用度从哪里到哪里。 */
function waterfall(
  x: number,
  y: number,
  w: number,
  h: number,
  base: number,
  rows: {
    name: string;
    sub: string;
    from: number;
    to: number;
    color: string;
  }[],
  target: number,
) {
  const prims: Prim[] = [],
    nameW = 3.5,
    valueW = 2.3,
    trackX = x + nameW + 0.15,
    trackW = w - nameW - valueW - 0.3,
    // 留出图下“目标”和横轴说明两行字的位置
    rowH = Math.min(0.46, (h - 0.35 - 0.5) / (rows.length + 1)),
    barH = Math.min(0.22, rowH * 0.5),
    top = y + 0.35,
    // 横轴不从 0 起：各步只差几个甚至零点几个百分点，从 0 画起看不出来
    axis = zoomAxis([base, ...rows.flatMap((r) => [r.from, r.to])], target),
    tickStep =
      [0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001, 0.0005].find(
        (s) => s <= (axis.max - axis.min) / 4,
      ) ?? 0.0002,
    tickDigits = tickStep >= 0.01 ? 0 : tickStep >= 0.001 ? 1 : 2,
    at = (value: number) =>
      trackX +
      Math.min(
        1,
        Math.max(0, (value - axis.min) / (axis.max - axis.min || 1)),
      ) *
        trackW;
  for (
    let tick = Math.ceil(axis.min / tickStep - 1e-9) * tickStep;
    tick <= axis.max + 1e-9;
    tick += tickStep
  ) {
    prims.push(
      line(
        at(tick),
        top - 0.04,
        at(tick),
        top + (rows.length + 1) * rowH,
        C.line,
      ),
      text(at(tick) - 0.5, y, 1, 0.28, percent(tick, tickDigits), 10, {
        color: C.muted,
        align: "center",
      }),
    );
  }
  const all = [
    {
      name: "现状",
      sub: "不做任何措施",
      from: axis.min,
      to: base,
      color: C.grey,
    },
    ...rows,
  ];
  all.forEach((row, index) => {
    const rowTop = top + index * rowH,
      mid = rowTop + rowH / 2;
    prims.push(
      text(
        x,
        rowTop,
        nameW,
        rowH,
        [
          {
            text: (index === 0 ? "" : index + "  ") + clip(row.name, 16),
            bold: true,
            color: C.ink,
          },
          { text: "  " + row.sub, color: C.muted },
        ],
        11,
        { valign: "middle" },
      ),
      rect(
        // 负收益的一步向左画
        Math.min(at(row.from), at(row.to)),
        mid - barH / 2,
        Math.max(Math.abs(at(row.to) - at(row.from)), 0.03),
        barH,
        row.color,
        undefined,
        0.02,
      ),
      text(
        trackX + trackW + 0.15,
        rowTop,
        valueW,
        rowH,
        [
          {
            text: index === 0 ? "" : changePoints(row.to - row.from) + "  ",
            bold: true,
            color: C.ink,
          },
          { text: "→ " + percent(row.to), color: C.ink2 },
        ],
        11,
        { valign: "middle" },
      ),
    );
    if (index > 0)
      prims.push(
        line(
          at(row.from),
          rowTop - rowH / 2 + barH / 2,
          at(row.from),
          mid - barH / 2,
          C.grey,
          0.75,
        ),
      );
  });
  prims.push(
    line(
      at(target),
      top - 0.04,
      at(target),
      top + all.length * rowH,
      C.green,
      1.75,
      true,
    ),
    text(
      at(target) - 1.3,
      top + all.length * rowH + 0.02,
      2.6,
      0.28,
      "目标 " + percent(target),
      11,
      {
        color: C.green,
        bold: true,
        align: "center",
      },
    ),
    ...(axis.min > 0
      ? [
          text(
            x,
            top + all.length * rowH + 0.02,
            nameW,
            0.28,
            `横轴从 ${ratioText(axis.min)} 起，只放大显示差别`,
            10,
            { color: C.muted },
          ),
        ]
      : []),
  );
  return prims;
}

/** “是预算的几倍”：与第 2 步界面同一种写法。 */
const multipleText = (value: number) =>
  value >= 100
    ? count(value) + "×"
    : value >= 10
      ? value.toFixed(1) + "×"
      : value.toFixed(2) + "×";

/** 差距从哪边补：每个模块三根横条（只降频次、只缩短单次损失、两边都做），对数刻度。 */
function leverChart(
  x: number,
  y: number,
  w: number,
  h: number,
  rows: {
    name: string;
    now: number;
    component: number;
    system: number;
    both: number;
    verdict: string;
    tone: string;
  }[],
) {
  const prims: Prim[] = [],
    nameW = 2.5,
    verdictW = 2.7,
    trackX = x + nameW + 0.15,
    trackW = w - nameW - verdictW - 0.3,
    values = rows
      .flatMap((r) => [r.now, r.component, r.system, r.both])
      .filter((v) => v > 0),
    low = Math.floor(Math.log10(Math.max(0.01, Math.min(0.5, ...values)))),
    high = Math.log10(Math.max(2, ...values)) + 0.35,
    at = (value: number) =>
      trackX +
      ((Math.log10(Math.max(value, 10 ** low)) - low) / (high - low)) * trackW,
    top = y + 0.32,
    rowH = Math.min(0.5, (h - 0.32) / Math.max(rows.length, 1)),
    barH = Math.min(0.085, rowH / 5.2),
    multiple = multipleText;
  prims.push(
    rect(trackX, top, at(1) - trackX, rows.length * rowH, C.greenSoft),
  );
  for (let power = low; power <= Math.floor(high); power++) {
    const tick = 10 ** power;
    prims.push(
      line(
        at(tick),
        top,
        at(tick),
        top + rows.length * rowH,
        tick === 1 ? C.green : C.line,
        tick === 1 ? 1.75 : 1,
      ),
      text(
        at(tick) - 0.7,
        y,
        1.4,
        0.28,
        tick === 1 ? "预算 1×" : (tick >= 1 ? count(tick) : String(tick)) + "×",
        10,
        {
          color: tick === 1 ? C.green : C.muted,
          bold: tick === 1,
          align: "center",
        },
      ),
    );
  }
  rows.forEach((row, index) => {
    const rowTop = top + index * rowH,
      lanes: [number, string][] = [
        [row.component, C.blue],
        [row.system, C.orange],
        [row.both, C.green],
      ];
    prims.push(
      text(x, rowTop, nameW, rowH, clip(row.name, 16), 11.5, {
        color: C.ink,
        bold: true,
        valign: "middle",
        align: "right",
      }),
    );
    lanes.forEach(([to, color], lane) => {
      if (row.now - to < row.now * 0.005) return;
      prims.push(
        rect(
          at(to),
          rowTop + rowH / 2 + (lane - 1.5) * barH * 1.35,
          Math.max(at(row.now) - at(to), 0.03),
          barH,
          color,
          undefined,
          0.02,
        ),
      );
    });
    prims.push(
      line(
        at(row.now),
        rowTop + rowH * 0.12,
        at(row.now),
        rowTop + rowH * 0.88,
        C.ink,
        1.5,
      ),
      text(at(row.now) + 0.06, rowTop, 0.9, rowH, multiple(row.now), 10, {
        color: C.ink,
        bold: true,
        valign: "middle",
      }),
      text(trackX + trackW + 0.15, rowTop, verdictW, rowH, row.verdict, 11, {
        color: row.tone,
        bold: true,
        valign: "middle",
      }),
    );
    if (index > 0) prims.push(line(x, rowTop, x + w, rowTop, C.line, 0.5));
  });
  return prims;
}

/** 两行百分比堆叠条：单次故障的损失由哪些时间构成，改进前后对比。 */
function stageBars(
  x: number,
  y: number,
  w: number,
  rows: {
    name: string;
    total: string;
    parts: { name: string; share: number }[];
  }[],
  colors: Map<string, string>,
) {
  const prims: Prim[] = [],
    nameW = 1.2,
    totalW = 1.7,
    trackX = x + nameW,
    trackW = w - nameW - totalW,
    rowH = 0.62;
  rows.forEach((row, index) => {
    const top = y + index * rowH;
    let left = trackX;
    prims.push(
      text(x, top, nameW - 0.1, 0.4, row.name, 12, {
        color: C.ink,
        bold: true,
        valign: "middle",
      }),
    );
    for (const part of row.parts) {
      const width = part.share * trackW;
      if (width < 0.01) continue;
      prims.push(
        rect(left, top + 0.04, width, 0.32, colors.get(part.name) ?? C.grey),
      );
      if (width > 0.75)
        prims.push(
          text(left, top + 0.04, width, 0.32, percent(part.share, 0), 10, {
            color: C.white,
            bold: true,
            align: "center",
            valign: "middle",
          }),
        );
      left += width;
    }
    prims.push(
      text(trackX + trackW + 0.12, top, totalW, 0.4, row.total, 12, {
        color: C.ink,
        bold: true,
        valign: "middle",
      }),
    );
  });
  return { prims, bottom: y + rows.length * rowH };
}

const stagePalette = [
  "2A78D6",
  "EB6834",
  "0E9F6E",
  "EDA100",
  "9B6AD6",
  "5B7083",
  "D15B8A",
  "8C99A8",
];

/** 参数名里的字段部分：“进程重调度 · 成功率”取“成功率”。 */
const fieldName = (param: Measure["effects"][number]["param"]) =>
  measureParamNames[param].split(" · ").pop()!.replace(" FIT", "");
/** 把扫描点取整到便于阅读的值：比例按 5% 或 1%，时长按 30 秒、1 分钟等。 */
function niceValue(
  effect: Measure["effects"][number],
  value: number,
  span: number,
) {
  if (effect.op === "reduce" || isRatio(effect.param)) {
    const step =
      Math.abs(span) >= 0.3 ? 0.05 : Math.abs(span) >= 0.06 ? 0.01 : 0.001;
    return Number((Math.round(value / step) * step).toFixed(6));
  }
  if (effect.param === "fit") return Number(value.toPrecision(2));
  const range = Math.abs(span) * 3600,
    step =
      range >= 6 * 3600
        ? 1800
        : range >= 1200
          ? 60
          : range >= 120
            ? 30
            : range >= 20
              ? 5
              : 1;
  return (Math.round((value * 3600) / step) * step) / 3600;
}
const effectText = (effect: Measure["effects"][number], value: number) =>
  effect.op === "reduce"
    ? "降低 " + percent(value, 0)
    : effect.op === "subtract"
      ? "减少 " + paramText(effect.param, value)
      : paramText(effect.param, value);

/** “只调参数”建议的一句话写法：措施 参数 原值 → 新值。 */
const tuneText = (moves: Analysis["recommendation"]["tune"]) =>
  moves
    .map((move) => {
      const effect = { param: move.param!, op: move.op!, value: move.to! };
      return `${move.name}${fieldName(move.param!)} ${effectText(effect, move.from!)} → ${effectText(effect, move.to!)}`;
    })
    .join("；");

/** 在一组候选里找数量最少、能把可用度推到目标的补充组合；找不到返回 null。 */
function smallestReaching(
  evaluate: (ids: Set<string>) => number,
  base: string[],
  pool: Measure[],
  target: number,
) {
  if (pool.length > 12) return null;
  let best: { picked: Measure[]; value: number } | null = null;
  for (let mask = 1; mask < 1 << pool.length; mask++) {
    const picked = pool.filter((_, i) => mask & (1 << i));
    if (best && picked.length > best.picked.length) continue;
    const value = evaluate(new Set([...base, ...picked.map((m) => m.id)]));
    if (value < target) continue;
    if (!best || picked.length < best.picked.length || value > best.value)
      best = { picked, value };
  }
  return best;
}

/** 画汇报页用的图元工具：定制或追加页面时复用，保证与内置页面同一套版式。 */
export const briefKit = {
  frame,
  rect,
  line,
  text,
  kpi,
  bullets,
  legend,
  hbars,
  content: { left: LEFT, right: RIGHT, width: WIDTH, top: TOP, bottom: BOTTOM },
};

/**
 * 生成立项汇报：结论、差距、改进方向、方案、组合收益、关键指标、验证、风险与下一步。
 * “方案”指当前已启用的措施；数字与界面取自同一份解析结果。
 */
export function buildBrief(
  title: string,
  model: CoreModel,
  analysis: Analysis,
  verification: VerificationResult | null,
): Brief {
  const { scenario } = model,
    {
      baseline,
      design,
      baselineGaps,
      designGaps,
      contributions,
      recommendation,
    } = analysis,
    target = scenario.target,
    before = baseline.system,
    after = design.system,
    met = after.availability >= target && recommendation.kind === "met",
    enabled = model.measures.filter((m) => m.enabled),
    enabledIds = new Set(enabled.map((m) => m.id)),
    component = enabled.filter((m) => layerOf(m.category) === "component"),
    system = enabled.filter((m) => layerOf(m.category) === "system"),
    // 系统级措施里有没有改备卡冗余的（如容错组网）
    reserveCut = enabled.some((m) => m.category === "tolerate"),
    share = new Map(contributions.items.map((c) => [c.id, c] as const)),
    byShare = [...enabled].sort(
      (a, b) => share.get(b.id)!.shapley - share.get(a.id)!.shapley,
    ),
    // 先算组件级措施（升 MTBF），再算系统级措施（降 MTTR、减少备卡冗余）：段内各项不分先后，平等分摊这一段的提升
    path = priorityPath(model, 30, enabledIds, "equal"),
    evaluateIds = createEvaluator(model),
    // 每项措施在所在那一段里分摊到的提升
    sequence = (() => {
      const chosen = new Set<string>(),
        gains = new Map<string, number>();
      for (const step of path.steps) {
        gains.set(step.id, step.gain);
        chosen.add(step.id);
      }
      for (const m of enabled) {
        if (chosen.has(m.id)) continue;
        const start = evaluateIds(chosen);
        chosen.add(m.id);
        gains.set(m.id, evaluateIds(chosen) - start);
      }
      return gains;
    })(),
    seqGain = (list: Measure[]) =>
      list.reduce((sum, m) => sum + (sequence.get(m.id) ?? 0), 0),
    // 组件级措施做完时的状态：两段的分界
    afterComponent = assess(
      model,
      applyMeasures(model, new Set(component.map((m) => m.id))),
    ).system,
    stageGain = {
      component: afterComponent.availability - before.availability,
      system: after.availability - afterComponent.availability,
    },
    stageText = `组件级 ${points(stageGain.component)}，系统级 ${points(stageGain.system)}`,
    // 系统级这一段里备卡冗余的变化
    // 方案里单列了只改检查点公共开销的措施时，把开销的变化也写出来
    reserveText = [
      reserveCut
        ? `备卡冗余 ${percent(afterComponent.reserve)} → ${percent(after.reserve)}`
        : "",
      enabled.some((m) => pathStageOf(m) === "overhead")
        ? `检查点公共开销 ${percent(checkpointOverhead(afterComponent))} → ${percent(checkpointOverhead(after))}`
        : "",
    ]
      .filter(Boolean)
      .join("，"),
    minimum = minimumDegrees(model, [...enabledIds]),
    // 稳健余量全篇只用一个值，与界面同一条规则（robustMarginOf）：
    // “哪些必须做”和“设计甜点”对照的是同一个稳健目标。
    { margin, source: marginFrom } = robustMarginOf(model, verification),
    marginSource = {
      custom: "手动设定",
      default: "允许损失的 20%、不超过 1 pp",
      window: "取自仿真：窗口波动需要这么多",
      inputs: "取自仿真：输入不确定性需要这么多",
    }[marginFrom],
    // 逐项“只去掉这一项、其余照做”重新评估，得到哪些必须做
    need = new Map(
      necessity(model, [...enabledIds], margin).map((n) => [n.id, n]),
    ),
    mustList = byShare.filter((m) => need.get(m.id)?.must),
    // 去掉后仍达标、但留不足稳健余量的
    thinList = mustList.filter((m) => need.get(m.id)!.reason === "robust"),
    marginText = gapPoints(margin),
    // 去掉后可用度反而更高的已启用措施：多半是把“中断”换成了“降级运行”，可用度略降、中断变少
    harmful = enabled.filter(
      (m) => (need.get(m.id)?.drop ?? 0) < -NEGLIGIBLE_DROP,
    ),
    tradeOf = (m: Measure) => {
      const rest = new Set(enabledIds);
      rest.delete(m.id);
      const without = assess(model, applyMeasures(model, rest)).system;
      return {
        rise: without.availability - after.availability,
        mtbf: without.mtbfHours,
        fewer: without.mtbfHours < after.mtbfHours * (1 - 1e-6),
      };
    },
    tradeText = (m: Measure) => {
      const trade = tradeOf(m);
      return trade.fewer
        ? `去掉后可用度高 ${gapPoints(trade.rise)}，但中断间隔（MTBF）从 ${duration(after.mtbfHours)} 缩短到 ${duration(trade.mtbf)}：它把中断换成降级运行`
        : `去掉后可用度高 ${gapPoints(trade.rise)}，中断间隔（MTBF）不变：需要核对它的参数或作用方式`;
    },
    potential = layerPotential(model),
    nameOf = (id: string) =>
      model.measures.find((m) => m.id === id)?.name ?? id,
    footer = `${title} · ${scaleText(scenario.cards)} · 窗口 ${scenario.hours} 小时 · ReMAP 可靠性建模与分析`,
    slides: BriefSlide[] = [],
    add = (heading: string, lead: string, prims: Prim[]) =>
      slides.push({
        title: heading,
        prims: [...frame(heading, lead, footer, slides.length + 1), ...prims],
      });
  const gapText = met
      ? `高于目标 ${points(after.availability - target).replace("+", "")}`
      : `距目标还差 ${gapPoints(target - after.availability)}`,
    totalGain = after.availability - before.availability,
    worst = [...baseline.modules].sort(
      (a, b) => b.lossHoursPerWeek - a.lossHoursPerWeek,
    ),
    simulated = verification
      ? `仿真均值 ${percent(verification.design.mean)}，${percent(verification.design.passRatio, 1)} 的窗口达到目标`
      : "尚未运行仿真验证";

  // ---------- 1 封面 ----------
  slides.push({
    title,
    prims: [
      rect(0, 0, briefSize.width, 0.16, C.accent),
      text(LEFT, 1.55, WIDTH, 0.4, "立项汇报 · 可用度提升方案", 16, {
        color: C.accent,
        bold: true,
      }),
      text(LEFT, 2.05, WIDTH, 1.3, title, 40, {
        bold: true,
        color: C.ink,
        valign: "middle",
      }),
      text(
        LEFT,
        3.4,
        WIDTH,
        0.5,
        `${scaleText(scenario.cards)}集群 · 评估窗口 ${scenario.hours} 小时 · 可用度目标 ${percent(target)}`,
        16,
        { color: C.ink2 },
      ),
      ...kpi(
        LEFT,
        4.35,
        3.85,
        1.75,
        "现状可用度",
        percent(before.availability),
        `每周损失 ${hours(before.lossHoursPerWeek)}`,
        C.bad,
      ),
      ...kpi(
        LEFT + 4.14,
        4.35,
        3.85,
        1.75,
        "方案后可用度（解析）",
        percent(after.availability),
        gapText,
        met ? C.green : C.warn,
      ),
      ...kpi(
        LEFT + 8.28,
        4.35,
        3.85,
        1.75,
        "可用度目标",
        percent(target),
        `允许每周损失 ${hours(168 * (1 - target))}`,
        C.ink,
      ),
      line(LEFT, 7.02, RIGHT, 7.02, C.line),
      text(
        LEFT,
        7.08,
        9,
        0.28,
        "ReMAP 可靠性建模与分析平台 · 四步工作台：目标分配 → 可用度评估 → 机制设计 → 机制验证",
        10,
        { color: C.muted },
      ),
      text(
        RIGHT - 3,
        7.08,
        3,
        0.28,
        new Date().toISOString().slice(0, 10),
        10,
        { color: C.muted, align: "right" },
      ),
    ],
  });

  // ---------- 2 结论 ----------
  {
    const items = [
      {
        head: "差距：",
        text: `现状可用度 ${percent(before.availability)}，每连续运行一周发生 ${frequency(before.ratePerWeek).replace(" 次/周", "")} 次故障，单次等效损失 ${duration(before.mttrHours)}；目标 ${percent(target)} 只允许每周损失 ${hours(168 * (1 - target))}。`,
      },
      {
        head: "方案：",
        text: `${enabled.length} 项措施（${measureLayerNames.component} ${component.length} 项、${measureLayerNames.system} ${system.length} 项），把可用度从 ${percent(before.availability)} 提到 ${percent(after.availability)}，${gapText}。`,
      },
      ...(component.length && system.length
        ? [
            {
              head: "先升 MTBF：",
              text: `${measureLayerNames.component} ${component.length} 项把 MTBF 从 ${duration(before.mtbfHours)} 提到 ${duration(afterComponent.mtbfHours)}，可用度到 ${percent(afterComponent.availability)}（${points(stageGain.component)}）。`,
            },
            {
              head: reserveCut ? "再降 MTTR、减备卡：" : "再降 MTTR：",
              text: `${measureLayerNames.system} ${system.length} 项把单次等效损失从 ${duration(afterComponent.mttrHours)} 缩到 ${duration(after.mttrHours)}${reserveText ? `，${reserveText}` : ""}，可用度到 ${percent(after.availability)}（${points(stageGain.system)}）。`,
            },
          ]
        : []),
      {
        head: "验证：",
        text: simulated + "。",
      },
      ...(!met && recommendation.kind !== "met"
        ? [
            {
              head: "还差：",
              text:
                recommendation.kind === "tune"
                  ? `不用再加机制，调整 ${recommendation.tune.length} 个参数可达 ${percent(recommendation.availability)}：${tuneText(recommendation.tune)}。`
                  : recommendation.kind === "add"
                    ? `再启用 ${recommendation.add.map(nameOf).join("、")} 可达 ${percent(recommendation.availability)}。`
                    : `措施库里参与设计的措施全部做足只到 ${percent(recommendation.ceiling)}，需要加码参数或新增措施。`,
            },
          ]
        : []),
    ];
    add(
      met
        ? `结论：${enabled.length} 项措施可把可用度从 ${percent(before.availability)} 提到 ${percent(after.availability)}，达到目标`
        : `结论：当前方案可到 ${percent(after.availability)}，${gapText}`,
      `每周损失从 ${hours(before.lossHoursPerWeek)} 降到 ${hours(after.lossHoursPerWeek)}；故障频次 ${frequency(before.ratePerWeek)} → ${frequency(after.ratePerWeek)}，单次等效损失 ${duration(before.mttrHours)} → ${duration(after.mttrHours)}。`,
      [
        ...kpi(
          LEFT,
          TOP,
          2.85,
          1.6,
          "现状",
          percent(before.availability),
          `MTBF ${duration(before.mtbfHours)}`,
          C.bad,
        ),
        ...kpi(
          LEFT + 3.09,
          TOP,
          2.85,
          1.6,
          "方案后（解析）",
          percent(after.availability),
          gapText,
          met ? C.green : C.warn,
        ),
        ...kpi(
          LEFT + 6.18,
          TOP,
          2.85,
          1.6,
          "方案后（仿真）",
          verification ? percent(verification.design.mean) : "—",
          verification
            ? `窗口达标 ${percent(verification.design.passRatio, 1)}`
            : "待运行仿真验证",
          C.ink,
        ),
        ...kpi(
          LEFT + 9.27,
          TOP,
          2.86,
          1.6,
          "目标",
          percent(target),
          `${scaleText(scenario.cards)} · ${scenario.hours} h 窗口`,
          C.ink,
        ),
        // 条数多（不达标时多一条“还差”）就把字号和行距收一点，保证不压到页脚
        ...(
          [
            [14.5, 0.17],
            [13.5, 0.14],
            [12.5, 0.12],
          ] as const
        )
          .map(([size, gap]) => ({
            gap,
            list: bullets(LEFT, TOP + 1.95, WIDTH, items, size, gap),
          }))
          .find(
            ({ list, gap }, index, all) =>
              // 7.0 是页脚横线上沿
              list.bottom - gap <= 7.0 || index === all.length - 1,
          )!.list.prims,
      ],
    );
  }

  // ---------- 路线与关键措施：先算公共量 ----------
  const evaluate = createEvaluator(model),
    idSet = (list: Measure[]) => new Set(list.map((m) => m.id)),
    heldList = model.measures.filter((m) => m.hold && !m.enabled),
    // 关键措施：有“暂不优化”的机制时看它（做了值多少）；否则看去掉后跌得最多的那一项
    keyMeasure: Measure | undefined = heldList.length
      ? [...heldList].sort((a, b) => {
          const top = (m: Measure) =>
            effectSweep(model, m.id, 0, 1)?.points[1].availability ?? 0;
          return top(b) - top(a);
        })[0]
      : [...enabled].sort(
          (a, b) => share.get(b.id)!.marginal - share.get(a.id)!.marginal,
        )[0],
    // 关键措施保持现状、措施库其余参与设计的措施全部做足能到多少
    restIds = keyMeasure
      ? new Set(
          model.measures
            .filter((m) => m.id !== keyMeasure.id && !(m.hold && !m.enabled))
            .map((m) => m.id),
        )
      : new Set<string>(),
    restPath = keyMeasure ? priorityPath(model, 40, restIds) : null,
    restCeiling = restPath
      ? (restPath.steps[restPath.steps.length - 1]?.availability ??
        restPath.base)
      : before.availability,
    restStages = restPath
      ? loadByStage(
          assess(
            model,
            applyMeasures(model, new Set(restPath.steps.map((s) => s.id))),
          ),
          levelNamesOf(model),
        )
      : [];

  // ---------- 路线：分几步走到目标 ----------
  {
    const firm = enabled.filter((m) => m.evidence !== "assumed"),
      soft = enabled.filter((m) => m.evidence === "assumed"),
      split = firm.length > 0 && soft.length > 0,
      firmValue = split ? evaluate(idSet(firm)) : null,
      reaches = after.availability >= target,
      minimal =
        reaches && split && firmValue! < target
          ? smallestReaching(
              evaluate,
              firm.map((m) => m.id),
              soft,
              target,
            )
          : null,
      showMinimal = minimal !== null && minimal.picked.length < soft.length,
      keyNeeded =
        reaches && keyMeasure?.enabled === true && restCeiling < target,
      rows: (BarRow & { note: string })[] = [
        {
          name: "现状",
          value: before.availability,
          color: C.grey,
          note: "",
          label: "",
        },
      ],
      notes: { head: string; text: string }[] = [],
      gap = (value: number) =>
        value >= target
          ? `高于目标 ${gapPoints(value - target)}`
          : `距目标还差 ${gapPoints(target - value)}`;
    if (split) {
      rows.push({
        name: `已有证据或已立项的 ${firm.length} 项`,
        value: firmValue!,
        color: C.blue,
        note: firmValue! >= target ? "已达标" : "",
        label: "",
      });
      notes.push({
        head: `已有证据或已立项的 ${firm.length} 项：`,
        text: `把可用度从 ${percent(before.availability)} 提到 ${percent(firmValue!)}，${gap(firmValue!)}。`,
      });
    }
    if (keyNeeded) {
      rows.push({
        name: `“${keyMeasure!.name}”不动，措施库其余全做`,
        value: restCeiling,
        color: C.warn,
        note: "上限",
        label: "",
      });
      notes.push({
        head: `“${keyMeasure!.name}”不能不做：`,
        text: `它保持现状时，措施库里其余 ${restPath!.steps.length} 项有提升的措施全部做足也只到 ${percent(restCeiling)}，${gap(restCeiling)}。`,
      });
    }
    if (showMinimal) {
      rows.push({
        name: `＋${minimal!.picked.length} 项（共 ${firm.length + minimal!.picked.length} 项）`,
        value: minimal!.value,
        color: C.green,
        note: "刚好达标",
        label: "",
      });
      notes.push({
        head: `再加 ${minimal!.picked.length} 项达标：`,
        text: `${minimal!.picked.map((m) => m.name).join("、")}，到 ${percent(minimal!.value)}，余量只有 ${gapPoints(minimal!.value - target)}；均值刚过线时，窗口波动会让一部分周不达标。`,
      });
    }
    rows.push({
      name: reaches
        ? `全部方案 ${enabled.length} 项`
        : `当前方案 ${enabled.length} 项`,
      value: after.availability,
      color: reaches ? C.green : C.orange,
      note: reaches ? "达标" : "",
      label: "",
    });
    notes.push({
      head: reaches
        ? `全部 ${enabled.length} 项：`
        : `当前方案 ${enabled.length} 项：`,
      text:
        `到 ${percent(after.availability)}，${gap(after.availability)}` +
        (verification
          ? `；仿真里 ${percent(verification.design.passRatio, 1)} 的窗口达到目标。`
          : "。"),
    });
    if (!reaches && recommendation.kind === "tune") {
      rows.push({
        name: `＋调整 ${recommendation.tune.length} 个参数`,
        value: recommendation.availability,
        color: C.green,
        note: "达标",
        label: "",
      });
      notes.push({
        head: `不加机制，调 ${recommendation.tune.length} 个参数达标：`,
        text: `${tuneText(recommendation.tune)}，到 ${percent(recommendation.availability)}。加码后的取值超出原计划，要先确认做得到。`,
      });
    }
    if (!reaches && recommendation.kind === "add") {
      rows.push({
        name: `＋推荐的 ${recommendation.add.length} 项`,
        value: recommendation.availability,
        color: C.green,
        note: "达标",
        label: "",
      });
      notes.push({
        head: `再启用 ${recommendation.add.length} 项达标：`,
        text: `${recommendation.add.map(nameOf).join("、")}，到 ${percent(recommendation.availability)}。`,
      });
    }
    if (!reaches && recommendation.kind === "short") {
      rows.push({
        name: "措施库里参与设计的全部做足",
        value: recommendation.ceiling,
        color: C.warn,
        note: "上限",
        label: "",
      });
      notes.push({
        head: "措施库的上限：",
        text:
          `参与设计的措施全部做足也只到 ${percent(recommendation.ceiling)}，${gap(recommendation.ceiling)}` +
          (heldList.length
            ? `；“${heldList.map((m) => m.name).join("、")}”标为暂不优化，没有计入。`
            : "，需要加码参数或新增措施。"),
      });
    }
    for (const row of rows)
      row.label = `${percent(row.value)}${row.note ? "　" + row.note : ""}`;
    if (rows.length >= 3)
      add(
        reaches && split && firmValue! < target
          ? `路线：已有证据或已立项的 ${firm.length} 项只到 ${percent(firmValue!)}，补上 ${soft.length} 项后达到 ${percent(after.availability)}`
          : reaches
            ? `路线：${enabled.length} 项措施把可用度从 ${percent(before.availability)} 带到 ${percent(after.availability)}`
            : recommendation.kind === "tune"
              ? `路线：当前方案到 ${percent(after.availability)}，不加机制、调整 ${recommendation.tune.length} 个参数可达标`
              : recommendation.kind === "add"
                ? `路线：当前方案到 ${percent(after.availability)}，再启用 ${recommendation.add.length} 项可达标`
                : `路线：当前方案到 ${percent(after.availability)}，措施库全做也只到 ${percent(recommendation.ceiling)}`,
        "横条是系统可用度，虚线是目标。按措施参数的把握程度分步：先看已有实测证据或已立项的措施能到哪里，再看还要补什么、补到什么程度才稳。",
        [
          ...hbars(LEFT, TOP + 0.55, WIDTH * 0.62, 3.9, rows, {
            nameW: 3.6,
            labelW: 2.3,
            rowH: 0.8,
            ...zoomAxis(
              rows.map((r) => r.value),
              target,
            ),
            target,
            targetLabel: "目标 " + percent(target),
            axisNote: true,
          }).prims,
          ...bullets(LEFT + WIDTH * 0.66, TOP + 0.2, WIDTH * 0.34, notes, 12.5)
            .prims,
        ],
      );
  }

  // ---------- 关键措施的指标要求：两个参数 × 系统可用度 ----------
  if (keyMeasure) {
    const key = keyMeasure,
      active = new Set([...enabledIds, key.id]),
      ranges = key.effects.map((effect, index) => {
        const sweep = effectSweep(model, key.id, index, 1);
        if (!sweep) return null;
        const moved = Math.abs(sweep.planned - sweep.start) > 1e-12,
          hi = moved ? sweep.planned : sweep.limit;
        return {
          effect,
          index,
          lo: sweep.start,
          hi,
          limit: sweep.limit,
          moved,
        };
      }),
      a = ranges[0],
      // 第二个轴：下一个有调整范围的参数；与它同级、同取值的“失败耗时”跟着一起变
      b = ranges.find((r, i) => i > 0 && r !== null) ?? null,
      level = (param: string) => param.split(".")[0],
      tied = b
        ? key.effects
            .map((effect, index) => ({ effect, index }))
            .filter(
              ({ effect, index }) =>
                index !== a?.index &&
                index !== b.index &&
                effect.op === b.effect.op &&
                effect.value === b.effect.value &&
                effect.param.includes(".") &&
                level(effect.param) === level(b.effect.param) &&
                /hours$/i.test(effect.param) &&
                /hours$/i.test(b.effect.param),
            )
            .map(({ index }) => index)
        : [],
      at = (va: number, vb: number | null) =>
        createEvaluator({
          ...model,
          measures: model.measures.map((m) =>
            m.id !== key.id
              ? m
              : {
                  ...m,
                  effects: m.effects.map((effect, index) =>
                    index === a?.index
                      ? { ...effect, value: va }
                      : vb !== null &&
                          (index === b?.index || tied.includes(index))
                        ? { ...effect, value: vb }
                        : effect,
                  ),
                },
          ),
        })(active);
    if (a) {
      const values = (
          range: NonNullable<typeof a>,
          fractions: number[],
          beyond: boolean,
        ) => {
          const span = range.hi - range.lo,
            list = fractions.map((f) =>
              f === 0
                ? range.lo
                : f === 1
                  ? range.hi
                  : niceValue(range.effect, range.lo + f * span, span),
            );
          if (beyond && range.moved && Math.abs(range.limit - range.hi) > 1e-12)
            list.push(
              niceValue(
                range.effect,
                range.hi + 0.5 * (range.limit - range.hi),
                range.limit - range.hi,
              ),
            );
          return list.filter(
            (v, i) => list.findIndex((w) => Math.abs(w - v) < 1e-9) === i,
          );
        },
        rowValues = values(a, [0, 0.3, 0.6, 0.8, 0.9, 1], false),
        colValues = b ? values(b, [0, 1 / 3, 2 / 3, 1], true) : [],
        planA = a.moved ? a.hi : a.lo,
        planB = b ? (b.moved ? b.hi : b.lo) : null,
        // 另一个参数按计划时，这个参数最少要做到多少才达标
        threshold = (
          range: NonNullable<typeof a>,
          value: (v: number) => number,
        ): { kind: "none" | "free" | "value"; value: number } => {
          if (value(range.hi) < target)
            return { kind: "none", value: range.hi };
          if (value(range.lo) >= target)
            return { kind: "free", value: range.lo };
          let bad = range.lo,
            good = range.hi;
          for (let i = 0; i < 30; i++) {
            const middle = (bad + good) / 2;
            if (value(middle) >= target) good = middle;
            else bad = middle;
          }
          return { kind: "value", value: good };
        },
        needA = threshold(a, (v) => at(v, planB)),
        needB = b ? threshold(b, (v) => at(planA, v)) : null,
        planValue = at(planA, planB),
        bestValue = at(a.hi, b ? b.hi : null),
        nameA = fieldName(a.effect.param),
        nameB = b ? fieldName(b.effect.param) : "",
        bound = (range: NonNullable<typeof a>) =>
          range.effect.op === "reduce" || higherIsBetter(range.effect.param)
            ? "不低于"
            : "不超过",
        // 达标线的写法。比例与界面“至少兑现”一栏、“关键措施与指标要求”一页用同一个格式（两位小数），
        // 同一条线在各处是同一个数；时长和 FIT 往计划一侧取整到 1 秒、1 FIT，写出来的数一定够用。
        limitText = (range: NonNullable<typeof a>, value: number) => {
          if (range.effect.op === "reduce") return "降低 " + percent(value);
          if (isRatio(range.effect.param))
            return formatParam(range.effect.param, value);
          const step = range.effect.param === "fit" ? 1 : 1 / 3600,
            scaled = value / step;
          return effectText(
            range.effect,
            (range.hi > range.lo
              ? Math.ceil(scaled - 1e-9)
              : Math.floor(scaled + 1e-9)) * step,
          );
        },
        needText = (
          range: NonNullable<typeof a>,
          need: typeof needA,
          name: string,
        ) =>
          need.kind === "free"
            ? `${name}保持现状即可`
            : need.kind === "none"
              ? `${name}做到 ${effectText(range.effect, range.hi)} 也不够`
              : `${name}${bound(range)} ${limitText(range, need.value)}`,
        prims: Prim[] = [],
        gx = LEFT,
        headW = 1.9,
        gridW = 7.3,
        colW = b ? Math.min(1.18, (gridW - headW) / colValues.length) : 0,
        rowH = 0.5,
        gy = TOP + 0.95,
        cellStyle = (value: number, current: boolean) => {
          const ok = value >= target,
            edge = !ok && value >= target - 0.0005;
          return {
            fill: ok
              ? C.green
              : edge
                ? C.greenSoft
                : current
                  ? C.greyLight
                  : C.soft,
            line: edge ? C.green : undefined,
            color: ok ? C.white : edge ? C.green : C.ink,
            bold: ok || edge || current,
          };
        };
      if (b) {
        prims.push(
          text(
            gx,
            TOP - 0.02,
            gridW,
            0.3,
            `${key.name}：${nameA} × ${nameB} → 系统可用度（其余措施按当前方案）`,
            12.5,
            { bold: true, color: C.ink },
          ),
          text(gx + headW, gy - 0.72, colW * colValues.length, 0.3, nameB, 11, {
            color: C.muted,
            align: "center",
          }),
        );
        colValues.forEach((vb, j) =>
          prims.push(
            text(
              gx + headW + j * colW,
              gy - 0.42,
              colW,
              0.36,
              effectText(b.effect, vb),
              12,
              { bold: true, color: C.ink, align: "center", valign: "middle" },
            ),
          ),
        );
        rowValues.forEach((va, i) => {
          prims.push(
            text(
              gx,
              gy + i * rowH,
              headW - 0.12,
              rowH,
              `${nameA} ${effectText(a.effect, va)}`,
              12,
              { bold: true, color: C.ink, align: "right", valign: "middle" },
            ),
          );
          colValues.forEach((vb, j) => {
            const value = at(va, vb),
              style = cellStyle(
                value,
                Math.abs(va - a.lo) < 1e-9 && Math.abs(vb - b.lo) < 1e-9,
              ),
              planned =
                Math.abs(va - planA) < 1e-9 && Math.abs(vb - planB!) < 1e-9;
            prims.push(
              rect(
                gx + headW + j * colW + 0.03,
                gy + i * rowH + 0.03,
                colW - 0.06,
                rowH - 0.06,
                style.fill,
                planned ? C.ink : style.line,
                0.04,
              ),
              text(
                gx + headW + j * colW,
                gy + i * rowH,
                colW,
                rowH,
                percent(value),
                12,
                {
                  bold: style.bold,
                  color: style.color,
                  align: "center",
                  valign: "middle",
                },
              ),
            );
          });
        });
        prims.push(
          ...legend(gx + headW, gy + rowValues.length * rowH + 0.15, [
            [C.green, "达到目标"],
            [C.greenSoft, "刚好压线"],
            [C.greyLight, "现状参数"],
          ]),
          text(
            gx + headW,
            gy + rowValues.length * rowH + 0.5,
            gridW - headW,
            0.3,
            "黑框是计划取值。",
            10.5,
            { color: C.muted },
          ),
        );
      } else {
        const singleRows = rowValues.map((va) => {
          const value = at(va, null);
          return {
            name: `${nameA} ${effectText(a.effect, va)}`,
            value,
            // 和目标只差一点时多写一位，看得出在线上还是线下
            label: percentAgainst(value, target),
            color: value >= target ? C.green : C.bad,
          };
        });
        prims.push(
          text(
            gx,
            TOP - 0.02,
            gridW,
            0.3,
            `${key.name}：${nameA}取不同值时的系统可用度（其余措施按当前方案）`,
            12.5,
            { bold: true, color: C.ink },
          ),
          ...hbars(gx, TOP + 0.75, gridW, 4, singleRows, {
            nameW: 2.6,
            labelW: 1.2,
            rowH: 0.6,
            ...zoomAxis(
              singleRows.map((r) => r.value),
              target,
            ),
            target,
            targetLabel: "目标 " + percent(target),
            axisNote: true,
          }).prims,
        );
      }
      const reachable =
          needA.kind !== "none" && (!needB || needB.kind !== "none"),
        spare = at(a.lo, b ? b.lo : null) >= target,
        stageLead = restStages
          .slice(0, 2)
          .map((s) => `${percent(s.share, 0)} 是${s.what}`)
          .join("、");
      add(
        spare
          ? `关键措施：“${key.name}”保持现状也能达标，优化它提供的是余量`
          : reachable
            ? `关键立项点：“${key.name}”` +
              (b ? `${nameB} ${effectText(b.effect, planB!)}时，` : "的") +
              needText(a, needA, nameA)
            : `关键立项点：只把“${key.name}”做到头也只到 ${percent(bestValue)}，还要配合其他措施`,
        `“${key.name}”保持现状时，措施库里其余措施全部做足只到 ${percent(restCeiling)}${stageLead ? `；那时剩余故障损失的 ${stageLead}` : ""}。`,
        [
          ...prims,
          ...bullets(
            LEFT + 7.9,
            TOP + 0.1,
            WIDTH - 7.9,
            [
              {
                head: "不优化的上限：",
                text: `其余 ${restPath?.steps.length ?? 0} 项有提升的措施全部做足，系统可用度到 ${percent(restCeiling)}，${restCeiling >= target ? "已经达标，这一项是余量" : "到不了目标"}。`,
              },
              {
                head: "指标要求：",
                text: b
                  ? `${nameB}按计划（${effectText(b.effect, planB!)}）时，${needText(a, needA, nameA)}；${nameA}按计划（${effectText(a.effect, planA)}）时，${needText(b, needB!, nameB)}。`
                  : `${needText(a, needA, nameA)}。`,
              },
              {
                head: "按计划做到：",
                text: `系统可用度 ${percent(planValue)}，${planValue >= target ? `比目标高 ${gapPoints(planValue - target)}` : `距目标还差 ${gapPoints(target - planValue)}`}${key.enabled ? "" : "（这项措施目前没有启用，表里按启用它来算）"}。`,
              },
              {
                head: "怎么读这张表：",
                text: b
                  ? `每一格是${nameA}和${nameB}取这组值时的系统可用度，其余措施按当前方案。绿色是达到目标的组合；只动一个参数往往不够，要两个一起做。`
                  : `每一行是${nameA}取这个值时的系统可用度，其余措施按当前方案；越过虚线即达到目标。`,
              },
            ],
            12.5,
          ).prims,
        ],
      );
    }
  }

  // ---------- 3 现状与差距 ----------
  {
    const allowed = Math.max(168 * (1 - target), 1e-9),
      ratio = before.lossHoursPerWeek / allowed,
      // 不到 10 倍时多写一位：1.8 倍不能写成 2 倍
      overTimes = count(ratio, ratio >= 10 ? 0 : 1);
    const rows = worst.slice(0, 8).map((m) => {
      const gap = baselineGaps.find((g) => g.id === m.id)!,
        budget = (gap.budgetHours * 168) / scenario.hours;
      return {
        name: m.name,
        value: m.lossHoursPerWeek,
        mark: budget,
        label: `${hours(m.lossHoursPerWeek)}（预算 ${hours(budget)}）`,
        color: C.grey,
      };
    });
    add(
      `现状：每周损失 ${hours(before.lossHoursPerWeek)}，是目标允许值的 ${overTimes} 倍`,
      `每周损失 = 故障频次 × 单次等效损失 × 运行时间占比。损失最大的是 ${worst
        .slice(0, 3)
        .map((m) => m.name)
        .join("、")}；竖线是分配给各模块的预算。`,
      [
        ...kpi(
          LEFT,
          TOP,
          3.0,
          1.45,
          "故障频次（连续运行一周）",
          frequency(before.ratePerWeek),
          `MTBF ${duration(before.mtbfHours)}`,
        ),
        ...kpi(
          LEFT,
          TOP + 1.62,
          3.0,
          1.45,
          "单次等效损失",
          duration(before.mttrHours),
          "检测 + 恢复链 + 回滚重算",
        ),
        ...kpi(
          LEFT,
          TOP + 3.24,
          3.0,
          1.45,
          "现状可用度",
          percent(before.availability),
          `运行时间占 ${percent(before.runShare, 0)}`,
          C.bad,
        ),
        text(
          LEFT + 3.4,
          TOP - 0.02,
          8.7,
          0.3,
          "各模块现状每周损失（小时）与预算",
          12.5,
          { bold: true, color: C.ink },
        ),
        ...hbars(LEFT + 3.4, TOP + 0.4, 8.73, 4.3, rows, {
          nameW: 2.5,
          labelW: 2.5,
        }).prims,
      ],
    );
  }

  // ---------- 4 差距从哪边补 ----------
  {
    const multiple = multipleText;
    // 超预算的模块：与第 2 步界面同一个口径（现状损失 ÷ 预算 > 1），先数全，再取倍数最大的几个画图
    const over = baselineGaps
      .filter((gap) => Number.isFinite(gap.usage) && gap.usage > 1)
      .sort((a, b) => b.usage - a.usage)
      .map((gap) => {
        const reach = potential.get(gap.id) ?? {
            component: 0,
            system: 0,
            both: 0,
          },
          now = gap.usage,
          c = now * (1 - reach.component),
          s = now * (1 - reach.system),
          both = now * (1 - reach.both);
        return {
          name: gap.name,
          now,
          component: c,
          system: s,
          both,
          cut: reach,
          verdict:
            s <= 1 && c <= 1
              ? "任选一边都能达标"
              : s <= 1
                ? "缩短单次损失即可达标"
                : c <= 1
                  ? "降低频次即可达标"
                  : both <= 1
                    ? "两边都做才达标"
                    : `两边都做仍是预算的 ${multiple(both)}`,
          tone: s <= 1 || c <= 1 ? C.green : both <= 1 ? C.warn : C.bad,
        };
      });
    const rows = over.slice(0, 9),
      systemFirst = over.filter((r) => r.cut.system >= r.cut.component).length,
      reached = over.filter((r) => r.both <= 1).length;
    if (rows.length)
      add(
        `差距从哪边补：${systemFirst >= over.length - systemFirst ? "主要靠缩短单次损失，降频次补其余" : "主要靠降低频次，缩短单次损失补其余"}`,
        // 只留两行：读图方法和结论；“图里画的是前几个”写在图例那一行的右边
        `三根横条从现状（竖线）向左画到这一边的措施全部做足能压到的位置，进入绿色区域即回到预算以内。现状超预算的 ${over.length} 个模块里${over.length < baselineGaps.length ? `（共 ${baselineGaps.length} 个模块）` : ""}，${systemFirst} 个主要靠缩短单次损失，${over.length - systemFirst} 个主要靠降低频次；两边都做之后 ${reached} 个能回到预算以内。`,
        [
          ...legend(LEFT, TOP - 0.1, [
            [C.blue, "只降频次（组件级措施全做）"],
            [C.orange, "只缩短单次损失（系统级措施全做）"],
            [C.green, "两边都做"],
          ]),
          ...(over.length > rows.length
            ? [
                text(
                  RIGHT - 5,
                  TOP - 0.1,
                  5,
                  0.28,
                  `图中是超预算倍数最大的前 ${rows.length} 个，共 ${over.length} 个`,
                  11,
                  { color: C.ink2, align: "right", valign: "middle" },
                ),
              ]
            : []),
          ...leverChart(LEFT, TOP + 0.3, WIDTH, BOTTOM - TOP - 0.3, rows),
        ],
      );
  }

  // ---------- 5 恢复链改进前后 ----------
  {
    const designed = applyMeasures(model),
      modeLoads = baseline.modules
        .flatMap((m) => m.modes)
        .sort((a, b) => b.load - a.load),
      pick = modeLoads.find((m) => m.kind === "hard") ?? modeLoads[0],
      beforeMode = model.modes.find((m) => m.id === pick.id)!,
      afterMode = designed.modes.find((m) => m.id === pick.id)!,
      levels = [
        ...new Set([
          ...recoveryRoute(beforeMode.ladder).map((s) => s.level),
          ...recoveryRoute(afterMode.ladder).map((s) => s.level),
        ]),
      ],
      ordered = (
        ["replay", "process", "elastic", "restart", "manual"] as const
      ).filter((l) => levels.includes(l)),
      cell = (mode: typeof beforeMode, level: (typeof ordered)[number]) => {
        const step = mode.ladder[level],
          used = step.success > 0 || step.gate;
        return !used || step.success <= 0
          ? "不具备"
          : `${level === "manual" ? "兜底" : "成功率 " + percent(step.success, 0)} · ${duration(step.hours)}`;
      },
      rows: Cell[][] = [
        ...ordered.map((level): Cell[] => {
          const a = cell(beforeMode, level),
            b = cell(afterMode, level);
          return [
            recoveryLevelNames[level],
            a,
            a === b
              ? { text: b, color: C.muted }
              : { text: b, bold: true, color: C.accent },
          ];
        }),
        [
          "回滚重算",
          duration(beforeMode.reworkHours),
          beforeMode.reworkHours === afterMode.reworkHours
            ? { text: duration(afterMode.reworkHours), color: C.muted }
            : {
                text: duration(afterMode.reworkHours),
                bold: true,
                color: C.accent,
              },
        ],
      ],
      stagesBefore = loadByStage(baseline, levelNamesOf(model)),
      stagesAfter = loadByStage(design, levelNamesOf(model)),
      names = [
        ...new Set([...stagesBefore, ...stagesAfter].map((s) => s.name)),
      ],
      colors = new Map(
        names.map(
          (name, i) => [name, stagePalette[i % stagePalette.length]] as const,
        ),
      ),
      partsOf = (stages: typeof stagesBefore) =>
        names.map((name) => ({
          name,
          share: stages.find((s) => s.name === name)?.share ?? 0,
        }));
    const bars = stageBars(
      LEFT + 6.5,
      TOP + 0.75,
      WIDTH - 6.5,
      [
        {
          name: "改进前",
          total: `单次 ${duration(before.mttrHours)}`,
          parts: partsOf(stagesBefore),
        },
        {
          name: "改进后",
          total: `单次 ${duration(after.mttrHours)}`,
          parts: partsOf(stagesAfter),
        },
      ],
      colors,
    );
    const legendRows: Prim[] = [];
    names.forEach((name, index) => {
      const col = index % 3,
        row = Math.floor(index / 3);
      legendRows.push(
        rect(
          LEFT + 6.5 + col * 1.9,
          bars.bottom + 0.2 + row * 0.32,
          0.16,
          0.16,
          colors.get(name)!,
        ),
        text(
          LEFT + 6.72 + col * 1.9,
          bars.bottom + 0.14 + row * 0.32,
          1.65,
          0.28,
          name,
          11,
          { color: C.ink2, valign: "middle" },
        ),
      );
    });
    const legendBottom = bars.bottom + 0.2 + Math.ceil(names.length / 3) * 0.32,
      topAfter = stagesAfter.slice(0, 2);
    add(
      `恢复链：单次故障损失从 ${duration(before.mttrHours)} 缩到 ${duration(after.mttrHours)}`,
      `故障沿恢复链从小到大逐级尝试：${ordered.map((l) => recoveryLevelNames[l]).join(" → ")}。左表以损失最大的“${pick.name}”为例，右图是全系统单次损失的构成。`,
      [
        text(
          LEFT,
          TOP - 0.02,
          6.1,
          0.3,
          `各环节改进前后（${clip(pick.name, 14)}）`,
          12.5,
          { bold: true, color: C.ink },
        ),
        {
          t: "table",
          x: LEFT,
          y: TOP + 0.38,
          w: 6.1,
          colW: [1.5, 2.3, 2.3],
          head: ["环节", "改进前", "改进后"],
          rows,
          size: 11.5,
        },
        text(
          LEFT + 6.5,
          TOP - 0.02,
          WIDTH - 6.5,
          0.3,
          "单次故障的损失由哪些时间构成",
          12.5,
          { bold: true, color: C.ink },
        ),
        text(
          LEFT + 6.5,
          TOP + 0.34,
          WIDTH - 6.5,
          0.3,
          "按损失负荷占比；每一段是这一级恢复本身要用的时间",
          10.5,
          { color: C.muted },
        ),
        ...bars.prims,
        ...legendRows,
        ...bullets(
          LEFT + 6.5,
          legendBottom + 0.25,
          WIDTH - 6.5,
          [
            {
              head: "改进后剩下的损失：",
              text:
                topAfter
                  .map((s) => `${s.what}占 ${percent(s.share, 0)}`)
                  .join("，") + "，继续提升要把这几项再压小。",
            },
          ],
          12.5,
        ).prims,
      ],
    );
  }

  // ---------- 6 方案总览 ----------
  {
    const column = (
      x: number,
      w: number,
      heading: string,
      goal: string,
      color: string,
      list: Measure[],
    ) => {
      const prims: Prim[] = [
          rect(x, TOP - 0.05, w, 0.62, C.soft, undefined, 0.06),
          rect(x + 0.18, TOP + 0.16, 0.2, 0.2, color, undefined, 0.02),
          text(
            x + 0.48,
            TOP - 0.05,
            w - 0.6,
            0.62,
            [
              { text: heading, bold: true, color: C.ink },
              {
                text: `  ${goal} · ${list.length} 项 · ${points(stageGain[layerOf(list[0]?.category ?? "prevent")])}`,
                color: C.ink2,
              },
            ],
            13,
            { valign: "middle" },
          ),
        ],
        sorted = [...list].sort(
          (a, b) => (sequence.get(b.id) ?? 0) - (sequence.get(a.id) ?? 0),
        ),
        shown = sorted.slice(0, 9),
        rowH = Math.min(0.5, (BOTTOM - TOP - 0.75) / Math.max(shown.length, 1));
      shown.forEach((m, index) => {
        const top = TOP + 0.7 + index * rowH;
        prims.push(
          text(
            x + 0.1,
            top,
            w - 1.45,
            rowH,
            [
              { text: clip(m.name, 15), bold: true, color: C.ink },
              { text: "  " + clip(effectSummary(model, m), 30), color: C.ink2 },
            ],
            11,
            { valign: "middle" },
          ),
          text(
            x + w - 1.3,
            top,
            1.2,
            rowH,
            changePoints(sequence.get(m.id) ?? 0),
            11.5,
            {
              bold: true,
              color: (sequence.get(m.id) ?? 0) < -0.0005 ? C.bad : C.ink,
              align: "right",
              valign: "middle",
            },
          ),
          line(x, top + rowH, x + w, top + rowH, C.line, 0.5),
        );
      });
      if (sorted.length > shown.length)
        prims.push(
          text(
            x + 0.1,
            TOP + 0.7 + shown.length * rowH,
            w,
            0.3,
            `另有 ${sorted.length - shown.length} 项，合计 ${points(seqGain(sorted.slice(shown.length)))}`,
            10.5,
            { color: C.muted },
          ),
        );
      return prims;
    };
    const half = (WIDTH - 0.3) / 2;
    add(
      reserveCut
        ? `方案：${enabled.length} 项措施，先升 MTBF，再降 MTTR、减少备卡冗余`
        : `方案：${enabled.length} 项措施，先升 MTBF，再降 MTTR`,
      `${measureLayerNames.component}让故障更少发生（提升 MTBF）；${measureLayerNames.system}让每次故障的损失更小（降低 MTTR）${reserveCut ? "，并缩小降级调度的颗粒度、少留备卡" : ""}。右侧数字是每一项在所在那一段里分摊到的可用度提升（段内各项不分先后），合计 ${points(totalGain)}。`,
      [
        ...column(
          LEFT,
          half,
          measureLayerNames.component,
          "降低故障频次",
          C.blue,
          component,
        ),
        ...column(
          LEFT + half + 0.3,
          half,
          measureLayerNames.system,
          reserveCut ? "缩短单次损失、减少备卡冗余" : "缩短单次损失",
          C.orange,
          system,
        ),
      ],
    );
  }

  // ---------- 先升 MTBF，再降 MTTR：两段各拿到多少 ----------
  if (component.length && system.length) {
    const rows = [
        {
          name: "现状",
          value: before.availability,
          color: C.grey,
          label: percent(before.availability),
        },
        {
          name: `先做${measureLayerNames.component}（${component.length} 项）`,
          value: afterComponent.availability,
          color: C.blue,
          label: `${percent(afterComponent.availability)}（${points(stageGain.component)}）`,
        },
        {
          name: `再做${measureLayerNames.system}（${system.length} 项）`,
          value: after.availability,
          color: C.orange,
          label: `${percent(after.availability)}（${points(stageGain.system)}）`,
        },
      ],
      // 组件级措施去掉的多是恢复较快的故障，剩下的故障平均单次损失可能反而变长
      mixShift = afterComponent.mttrHours > before.mttrHours * 1.05,
      // 系统级措施一般不改 MTBF；把故障接住、不再打断任务的（如无感恢复）会让它变长
      mtbfSame =
        Math.abs(after.mtbfHours - afterComponent.mtbfHours) <
        afterComponent.mtbfHours * 0.005;
    add(
      `先升 MTBF 再降 MTTR：${stageText}`,
      `组件级措施把 MTBF 从 ${duration(before.mtbfHours)} 提到 ${duration(afterComponent.mtbfHours)}，可用度到 ${percent(afterComponent.availability)}；在此基础上系统级措施把单次等效损失从 ${duration(afterComponent.mttrHours)} 缩到 ${duration(after.mttrHours)}${reserveText ? `、${reserveText}` : ""}，可用度到 ${percent(after.availability)}。`,
      [
        ...hbars(LEFT, TOP + 0.6, WIDTH * 0.6, 2.55, rows, {
          nameW: 3.3,
          labelW: 2.5,
          rowH: 0.85,
          ...zoomAxis(
            rows.map((r) => r.value),
            target,
          ),
          target,
          targetLabel: "目标 " + percent(target),
          axisNote: true,
        }).prims,
        ...kpi(
          LEFT,
          TOP + 3.55,
          2.35,
          1.3,
          "MTBF",
          fromTo(
            duration(before.mtbfHours),
            duration(afterComponent.mtbfHours),
          ),
          "组件级措施",
          C.blue,
        ),
        ...kpi(
          LEFT + 2.5,
          TOP + 3.55,
          2.35,
          1.3,
          "故障频次（每周）",
          `${frequency(before.ratePerWeek).replace(" 次/周", "")} → ${frequency(after.ratePerWeek).replace(" 次/周", "")}`,
          "连续运行一周的次数",
          C.blue,
        ),
        ...kpi(
          LEFT + 5.0,
          TOP + 3.55,
          2.35,
          1.3,
          "单次等效损失",
          fromTo(duration(afterComponent.mttrHours), duration(after.mttrHours)),
          "系统级措施",
          C.orange,
        ),
        ...bullets(
          LEFT + WIDTH * 0.64,
          TOP + 0.3,
          WIDTH * 0.36,
          [
            {
              head: `第一段 · ${measureLayerNames.component}（升 MTBF）：`,
              text: `${component.map((m) => m.name).join("、")}。每卡 FIT 从 ${fit(before.fitPerCard)} 降到 ${fit(afterComponent.fitPerCard)}，MTBF ${duration(before.mtbfHours)} → ${duration(afterComponent.mtbfHours)}，可用度 ${points(stageGain.component)}。`,
            },
            {
              head: `第二段 · ${measureLayerNames.system}（${reserveCut ? "降 MTTR、减少备卡冗余" : "降 MTTR"}）：`,
              text: `检测、恢复、隔离与弹性、检查点${reserveCut ? "、备卡冗余" : ""}共 ${system.length} 项，${mtbfSame ? "MTBF 不变" : `MTBF ${duration(afterComponent.mtbfHours)} → ${duration(after.mtbfHours)}（被接住、不再打断任务的故障不算中断）`}，单次等效损失 ${duration(afterComponent.mttrHours)} → ${duration(after.mttrHours)}${reserveText ? `，${reserveText}` : ""}，可用度 ${points(stageGain.system)}。`,
            },
            ...(mixShift
              ? [
                  {
                    head: "为什么第一段之后单次损失变长：",
                    text: `组件级措施去掉的主要是恢复较快的中断类故障，剩下的故障里静默故障等长尾的占比变大，平均单次损失从 ${duration(before.mttrHours)} 变成 ${duration(afterComponent.mttrHours)}；每一次故障本身并没有变慢。`,
                  },
                ]
              : []),
            {
              head: "到目标还要多少：",
              text: `MTBF ${duration(after.mtbfHours)}、与故障无关的损耗（公共开销${after.reserve ? "和备卡冗余" : ""}）${percent(after.overhead)} 时，${percent(target)} 允许的单次等效损失是 ${duration(((1 - after.overhead) / target - 1) * after.mtbfHours)}；方案做到 ${duration(after.mttrHours)}。`,
            },
          ],
          12,
          0.13,
        ).prims,
      ],
    );
  }

  // ---------- 7 组合收益 ----------
  if (path.steps.length) {
    // 路径里没有排进去的已启用措施（正常情况下没有）接在最后，保证瀑布的终点就是方案的可用度
    const chosen = new Set(path.steps.map((s) => s.id)),
      extra: { name: string; category: Measure["category"]; gain: number }[] =
        [];
    for (const m of enabled) {
      if (chosen.has(m.id)) continue;
      const before = evaluate(chosen);
      chosen.add(m.id);
      extra.push({
        name: m.name,
        category: m.category,
        gain: evaluate(chosen) - before,
      });
    }
    // 每一段里提升大的逐项画；其余的（包括提升不足 0.05 pp 的）并成这一段末尾的一根“其余 N 项”，
    // 不丢任何一项：每一行的累计值都是做到这里的可用度，最后一行就是方案的可用度。
    const steps = [
        ...path.steps.map((s) => ({
          name: s.name,
          category: s.category,
          gain: s.gain,
          stage: pathStageOf(model.measures.find((m) => m.id === s.id)!),
        })),
        ...extra.map((s) => ({ ...s, stage: "extra" as const })),
      ],
      negative = steps.filter((s) => s.gain < -NEGLIGIBLE_DROP),
      // 单独画的门槛：0.5 pp；总提升本身只有一两个百分点时按总提升的 5% 算，不然整段都并成一根
      floor = Math.max(NEGLIGIBLE_DROP, Math.min(0.005, totalGain * 0.05)),
      // 单独画的：组件级里看得出提升的，和提升不低于门槛的；太多时只留提升最大的 10 项
      major = new Set(
        steps
          .filter(
            (s) =>
              s.gain >= floor ||
              (s.gain >= NEGLIGIBLE_DROP &&
                layerOf(s.category) === "component"),
          )
          .sort((x, y) => y.gain - x.gain)
          .slice(0, 10),
      ),
      rows: {
        name: string;
        sub: string;
        from: number;
        to: number;
        color: string;
      }[] = [];
    let level = path.base;
    const push = (name: string, sub: string, gain: number, color: string) => {
      rows.push({ name, sub, from: level, to: level + gain, color });
      level += gain;
    };
    for (const stage of [...new Set(steps.map((s) => s.stage))]) {
      const group = steps.filter((s) => s.stage === stage),
        rest = group.filter((s) => !major.has(s) && !negative.includes(s));
      for (const s of group)
        if (major.has(s)) push(s.name, layerName(s), s.gain, layerColor(s));
        else if (negative.includes(s))
          push(s.name, "在这组措施里是负收益", s.gain, C.bad);
      if (rest.length)
        push(
          `其余 ${rest.length} 项`,
          (layerOf(rest[0].category) === "component" ? "组件级" : "系统级") +
            (rest.every((s) => s.gain < floor)
              ? `，每项不到 ${Number((floor * 100).toFixed(2))} pp`
              : "，提升排在后面的"),
          rest.reduce((sum, s) => sum + s.gain, 0),
          C.grey,
        );
    }
    add(
      `组合收益：${stageText}，逐项叠加到 ${percent(level)}`,
      `先做组件级措施（升 MTBF），再做系统级措施（降 MTTR${reserveCut ? "、减少备卡冗余" : ""}）；每一段内各项不分先后，这一段的提升在段内各项之间平等分摊，已扣除措施之间的重叠。${
        negative.length
          ? `${negative.map((s) => `“${s.name}”`).join("、")}在这组措施里是负收益（合计 ${points(negative.reduce((sum, s) => sum + s.gain, 0))}）。`
          : ""
      }`,
      [
        ...legend(LEFT, TOP - 0.12, [
          [C.blue, "组件级（降频次）"],
          [
            C.orange,
            reserveCut
              ? "系统级（缩短单次损失、减少备卡冗余）"
              : "系统级（缩短单次损失）",
          ],
          [C.grey, "现状 / 小项合计"],
          ...(negative.length
            ? ([[C.bad, "负收益"]] as [string, string][])
            : []),
        ]),
        ...waterfall(
          LEFT,
          TOP + 0.25,
          WIDTH,
          BOTTOM - TOP - 0.45,
          path.base,
          rows,
          target,
        ),
      ],
    );
  }

  // ---------- 8 缺一不可 ----------
  if (byShare.length) {
    const shown = byShare.slice(0, 9),
      shapleyRows = shown.map((m) => ({
        name: m.name,
        value: share.get(m.id)!.shapley,
        label: changePoints(share.get(m.id)!.shapley),
        color: layerColor(m),
      })),
      critical = [...enabled]
        .sort((a, b) => share.get(b.id)!.marginal - share.get(a.id)!.marginal)
        .slice(0, 9),
      dropRows = critical.map((m) => {
        const without = after.availability - share.get(m.id)!.marginal;
        return {
          name: m.name,
          value: without,
          label: `${percentAgainst(without, target)}（${changePoints(-share.get(m.id)!.marginal)}）`,
          // 低于目标的红色；仍达标但留不足稳健余量的橙色；其余绿色
          color:
            without < target ? C.bad : need.get(m.id)?.must ? C.warn : C.green,
        };
      }),
      // 右图的差别往往只有零点几个百分点：多给它一些宽度
      leftW = 5.0,
      rightX = LEFT + leftW + 0.4,
      rightW = WIDTH - leftW - 0.4,
      dropBars = hbars(
        rightX,
        TOP + 0.75,
        rightW,
        BOTTOM - TOP - 1.5,
        dropRows,
        {
          nameW: 2.5,
          labelW: 2.15,
          // 横轴不从 0 起，才看得出各项之间的差别
          ...zoomAxis(
            [...dropRows.map((r) => r.value), after.availability],
            target,
          ),
          target,
          targetLabel: "目标 " + percent(target),
          axisNote: true,
        },
      ),
      robust = Math.min(0.999999, target + margin),
      // 方案本身有没有高出稳健目标
      spare = after.availability >= robust,
      basis = `对照稳健目标 ${percentAgainst(robust, target)}（目标 ${percent(target)} 之上留 ${marginText} 余量，${marginSource}）判断：`;
    add(
      !mustList.length
        ? "各措施的贡献，以及去掉任何一项的后果"
        : met
          ? thinList.length
            ? spare
              ? `哪些必须做：这 ${mustList.length} 项去掉任何一项，都会跌破目标或留不足稳健余量`
              : `哪些必须做：方案 ${percent(after.availability)} 没有多余的稳健余量，这 ${mustList.length} 项缺一不可`
            : `哪些必须做：去掉这 ${mustList.length} 项中的任何一项都会跌破目标`
          : `哪些必须做：方案没有余量，去掉这 ${mustList.length} 项中的任何一项差距都会拉大`,
      // 两张图各画什么写在图的小标题里，这里只留判断的依据（两行以内）
      met
        ? basis +
            (!mustList.length
              ? "单独去掉任何一项都仍留有稳健余量。"
              : thinList.length
                ? (mustList.length > thinList.length
                    ? `${mustList.length - thinList.length} 项去掉后跌破目标，${thinList.length} 项去掉后虽然达标、但留不足稳健余量，都必须做`
                    : "去掉其中任何一项都留不足稳健余量") +
                  (spare ? "。" : "（下降不到 0.05 pp 的不算）。")
                : "去掉后跌破目标的必须做。")
        : mustList.length
          ? `当前方案 ${percent(after.availability)}，本身还差 ${gapPoints(target - after.availability)}，去掉后可用度会下降的都必须做（下降不到 0.05 pp 的不算）。`
          : "左图是各项措施分摊到的提升，右图是只去掉一项、其余照做时系统可用度会掉到多少。",
      [
        text(
          LEFT,
          TOP - 0.02,
          leftW,
          0.3,
          `总提升 ${points(totalGain)} 按 Shapley 值分摊到各项`,
          12.5,
          {
            bold: true,
            color: C.ink,
          },
        ),
        ...hbars(LEFT, TOP + 0.4, leftW, BOTTOM - TOP - 0.5, shapleyRows, {
          nameW: 2.5,
          labelW: 1.1,
        }).prims,
        text(
          rightX,
          TOP - 0.02,
          rightW,
          0.3,
          "只去掉这一项、其余照做时的系统可用度",
          12.5,
          {
            bold: true,
            color: C.ink,
          },
        ),
        ...dropBars.prims,
        ...legend(rightX, dropBars.bottom + 0.36, [
          [C.bad, "低于目标"],
          [C.warn, "达标但留不足稳健余量"],
          [C.green, "其余"],
        ]),
      ],
    );
  }

  // ---------- 9 关键指标要求 ----------
  if (byShare.length) {
    const rows: Cell[][] = byShare.slice(0, 10).map((m, index) => {
      const degree = minimum.get(m.id),
        effect = m.effects[0],
        base = baseValue(model, m, effect.param),
        floor = harmful.includes(m)
          ? ((trade) =>
              trade.fewer
                ? `去掉后可用度高 ${gapPoints(trade.rise)}，但 MTBF ${fromTo(duration(after.mtbfHours), duration(trade.mtbf))}：它把中断换成降级运行`
                : `去掉后可用度高 ${gapPoints(trade.rise)}，需核对参数`)(
              tradeOf(m),
            )
          : degree === null || degree === undefined
            ? need.get(m.id)?.must
              ? `必须做（去掉后 ${points(-need.get(m.id)!.drop)}）`
              : "去掉后几乎不变"
            : degree <= 1e-6
              ? need.get(m.id)?.must
                ? `必须做（去掉后 ${points(-need.get(m.id)!.drop)}，留不足稳健余量）`
                : need.get(m.id)?.reason === "none"
                  ? "去掉后几乎不变"
                  : "可作为余量"
              : `必须做，兑现 ≥ ${percent(degree, 0)}` +
                (base !== null && effect.op !== "add"
                  ? `（${higherIsBetter(effect.param) ? "≥" : "≤"} ${formatParam(effect.param, applyEffect(effect, base, m.applicability * degree))}）`
                  : "");
      return [
        String(index + 1),
        { text: m.name, bold: true },
        layerName(m),
        effectSummary(model, m) +
          (m.effects.length > 1 ? ` 等 ${m.effects.length} 项` : ""),
        (degree !== null && degree !== undefined && degree > 0.9) ||
        ((degree === null || degree === undefined || degree <= 1e-6) &&
          need.get(m.id)?.must)
          ? { text: floor, bold: true, color: C.bad }
          : floor,
        changePoints(share.get(m.id)!.shapley),
        evidenceStateNames[m.evidence],
      ];
    });
    const tight = byShare.filter((m) => (minimum.get(m.id) ?? 0) > 0.9);
    add(
      "关键措施与指标要求：每一项要做到什么程度",
      tight.length
        ? `“最低要求”是其余各项按计划兑现时，这一项至少要兑现多少仍能达标。${tight
            .slice(0, 3)
            .map((m) => `“${m.name}”`)
            .join("、")}几乎没有打折余地，是立项后要重点保证的指标。`
        : met
          ? "“最低要求”是其余各项按计划兑现时，这一项至少要兑现多少仍能达标；比例越接近 100%，越没有打折的余地。"
          : `当前方案做足也还差 ${gapPoints(target - after.availability)}，没有余量：逐项去掉重新评估，去掉后可用度会下降的 ${mustList.length} 项都必须做足。`,
      [
        {
          t: "table",
          x: LEFT,
          y: TOP,
          w: WIDTH,
          colW: [0.55, 2.35, 1.45, 3.15, 2.6, 0.95, 1.08],
          head: ["#", "措施", "层级", "计划做到", "是否必须做", "贡献", "证据"],
          rows,
          size: 10.5,
          align: ["center", "left", "left", "left", "left", "right", "left"],
        },
      ],
    );
  }

  // ---------- 设计甜点 ----------
  if (enabled.length) {
    const route = sweetRoute(model, margin),
      kinds = {
        add: "启用",
        release: "纳入设计",
        tighten: "加码",
        remove: "去掉",
        relax: "放宽",
      } as const,
      moveCount = (kind: keyof typeof kinds) =>
        route.moves.filter((m) => m.kind === kind).length,
      summary = [
        moveCount("add") && `启用 ${moveCount("add")} 项`,
        moveCount("release") &&
          `把 ${moveCount("release")} 项暂不优化的措施纳入设计`,
        moveCount("tighten") && `加码 ${moveCount("tighten")} 个参数`,
        moveCount("remove") && `去掉 ${moveCount("remove")} 项`,
        moveCount("relax") && `放宽 ${moveCount("relax")} 个参数`,
      ]
        .filter(Boolean)
        .join("、"),
      valueText = (move: (typeof route.moves)[number], value: number) =>
        effectText({ param: move.param!, op: move.op!, value }, value),
      // 路线里“去掉后可用度反而升高”的一步要说清代价，不能只当成白得的提升
      tradeMoves = harmful.filter((m) =>
        route.moves.some((move) => move.kind === "remove" && move.id === m.id),
      ),
      pairs = shapleyInteractions(model).pairs,
      overlap = pairs.find((p) => p.value < -0.002),
      synergy = pairs.find((p) => p.value > 0.002),
      interact = [
        overlap &&
          `重叠最大的是“${nameOf(overlap.a)}”和“${nameOf(overlap.b)}”（${points(overlap.value)}），两项省的是同一段损失`,
        synergy &&
          `互补最强的是“${nameOf(synergy.a)}”和“${nameOf(synergy.b)}”（${points(synergy.value)}）`,
      ]
        .filter(Boolean)
        .join("；"),
      // 稳健目标和方案往往只差零点几个百分点：可用度一律写两位小数
      robustText = percentAgainst(route.robust, target),
      notes = [
        ...(interact
          ? [{ head: "措施之间的相互作用：", text: interact + "。" }]
          : []),
        ...(tradeMoves.length
          ? [
              {
                head: "去掉后可用度升高的一步：",
                text:
                  tradeMoves
                    .map((m) => `“${m.name}”${tradeText(m)}`)
                    .join("；") +
                  "。去不去掉要看更看重可用度还是中断次数，不是白得的提升。",
              },
            ]
          : []),
        {
          head: "怎么用这条路线：",
          text:
            route.direction === "up"
              ? "每个参数不越过措施里写明的上限；没有写上限的，最多在计划值的基础上再走完剩余改进空间的一半。加码后的取值超出了原计划，立项前要确认技术上做得到；各参数“再走 10%”被当作同样的一步，没有计入实现成本，这是一条可行路线，不是唯一解。"
              : "去掉和放宽省下的是投入；可以按实际成本换成别的组合，只要仍不低于稳健目标。",
        },
      ],
      notesHeight = notes.reduce(
        (sum, item) =>
          sum +
          lineCount(item.head + item.text, 11.5, WIDTH - 0.28) *
            lineHeight(11.5) +
          0.1,
        0,
      ),
      // 表格能放几行：页面高度减去下面几条说明，每行约 0.33 英寸，再去掉表头
      room = Math.max(
        3,
        Math.min(10, Math.floor((BOTTOM - TOP - 0.2 - notesHeight) / 0.33) - 1),
      ),
      limit = route.moves.length > room ? room - 1 : room,
      shown = route.moves.slice(0, limit);
    let running = route.from;
    const rows: Cell[][] = shown.map((move, index) => {
      running += move.gain;
      return [
        String(index + 1),
        {
          text: kinds[move.kind],
          bold: true,
          color:
            move.kind === "tighten"
              ? C.accent
              : move.kind === "remove" || move.kind === "relax"
                ? C.warn
                : C.green,
        },
        { text: move.name, bold: true },
        move.param ? fieldName(move.param) : "—",
        move.param && move.from !== undefined
          ? fromTo(valueText(move, move.from), valueText(move, move.to!))
          : move.kind === "remove"
            ? "不做"
            : move.kind === "release"
              ? "解除“暂不优化”，按计划值启用"
              : "按计划值启用",
        changePoints(move.gain),
        percent(running),
      ];
    });
    if (route.moves.length > limit)
      rows.push([
        "",
        "",
        `其余 ${route.moves.length - limit} 步（共 ${route.moves.length} 步，完整路线见工具第 3 步）`,
        "",
        "",
        changePoints(route.availability - running),
        percent(route.availability),
      ]);
    add(
      route.direction === "up"
        ? route.reached
          ? `设计甜点：${summary}，可从 ${percent(route.from)} 提到 ${percent(route.availability)}，达到稳健目标`
          : `设计甜点：措施库做足并加码也只到 ${percent(route.availability)}，离稳健目标还差 ${gapPoints(route.robust - route.availability)}`
        : route.direction === "down"
          ? route.moves.length
            ? `设计甜点：方案比稳健目标高 ${gapPoints(route.from - route.robust)}，可以${summary}`
            : `设计甜点：方案比稳健目标高 ${gapPoints(route.from - route.robust)}，余量不大，不需要调整`
          : `设计甜点：方案正好落在稳健目标 ${robustText} 上`,
      `稳健目标 ${robustText} = 目标 ${percent(target)} + 余量 ${marginText}（${marginSource}；与“哪些必须做”一页是同一个余量）。` +
        (route.direction === "up"
          ? "先不加机制，只把已启用措施的参数加码，够了就停；不够再补措施。"
          : route.direction === "down"
            ? "先去掉证据最弱的措施，再放宽损失最小的参数，余量用完为止。"
            : ""),
      [
        ...(rows.length
          ? [
              {
                t: "table" as const,
                x: LEFT,
                y: TOP,
                w: WIDTH,
                colW: [0.5, 1.0, 3.3, 1.75, 3.3, 1.15, 1.13],
                head: [
                  "#",
                  "动作",
                  "措施",
                  "参数",
                  "取值",
                  "可用度变化",
                  "累计",
                ],
                rows,
                size: 10.5,
                align: [
                  "center",
                  "left",
                  "left",
                  "left",
                  "left",
                  "right",
                  "right",
                ] as Align[],
              },
            ]
          : []),
        ...bullets(
          LEFT,
          rows.length ? TOP + 0.33 * (rows.length + 1) + 0.2 : TOP + 0.2,
          WIDTH,
          notes,
          11.5,
          0.1,
        ).prims,
      ],
    );
  }

  // ---------- 10 验证 ----------
  if (verification) {
    const stateText = { pass: "通过", warn: "待确认", fail: "未通过" } as const,
      stateColor = { pass: C.green, warn: C.warn, fail: C.bad } as const,
      { design: simulated } = verification,
      uncertainty = verification.uncertainty
        ? uncertaintyText(verification.uncertainty)
        : null,
      notes = uncertainty
        ? [
            { head: "输入不准时：", text: uncertainty.summary },
            {
              head: "影响最大的输入：",
              text: uncertainty.drivers.join("；") + "。",
            },
          ]
        : [],
      noteList = bullets(LEFT, TOP + 1.78, WIDTH, notes, 12, 0.12),
      colW = [2.6, 1.0, 8.53],
      // 判定说明原样写全，放不下就折行或换页，不截断
      checkRows = verification.checks.map((c): Cell[] => [
        { text: c.title, bold: true },
        { text: stateText[c.state], bold: true, color: stateColor[c.state] },
        c.detail,
      ]),
      checkTable = (y: number, rows: Cell[][]): Prim => ({
        t: "table",
        x: LEFT,
        y,
        w: WIDTH,
        colW,
        head: ["判定", "结果", "说明"],
        rows,
        size: 10.5,
      }),
      tableTop = notes.length ? noteList.bottom + 0.05 : TOP + 1.8,
      onePage = tableTop + tableHeight(colW, checkRows, 10.5) <= BOTTOM + 0.05,
      tally = (["pass", "warn", "fail"] as const)
        .map((state) => ({
          state,
          n: verification.checks.filter((c) => c.state === state).length,
        }))
        .filter((item) => item.n > 0)
        .map((item) => `${item.n} 项${stateText[item.state]}`)
        .join("、");
    add(
      `仿真验证：均值 ${percent(simulated.mean)}，${verification.verdict === "pass" ? "全部判定通过" : verification.verdict === "warn" ? "数值达标，仍有待确认项" : "有判定未通过"}`,
      `用事件仿真逐次抽样复算：${count(verification.trials)} 个窗口，随机种子 ${verification.seed}。仿真校核的是公式有没有算错和窗口之间的波动（verification）；模型与现网是否相符（validation）要靠实测数据，目前还没有做。`,
      [
        ...kpi(
          LEFT,
          TOP,
          2.85,
          1.5,
          "仿真均值",
          percent(simulated.mean),
          `解析 ${percent(verification.analytic.design)}`,
          simulated.mean >= target ? C.green : C.bad,
        ),
        ...kpi(
          LEFT + 3.09,
          TOP,
          2.85,
          1.5,
          "均值的 95% 置信区间",
          `${percent(simulated.interval[0])}–${percent(simulated.interval[1])}`,
          "只反映抽样误差",
        ),
        ...kpi(
          LEFT + 6.18,
          TOP,
          2.85,
          1.5,
          `达标窗口（要求 ≥ ${percent(scenario.passRatio, 0)}）`,
          percent(simulated.passRatio, 1),
          simulated.passInterval
            ? `95% 置信区间 ${percent(simulated.passInterval[0], 1)}–${percent(simulated.passInterval[1], 1)}`
            : `第 5 百分位窗口 ${percent(simulated.p05)}`,
          simulated.passRatio >= scenario.passRatio ? C.green : C.bad,
        ),
        ...kpi(
          LEFT + 9.27,
          TOP,
          2.86,
          1.5,
          "现状（仿真）",
          percent(verification.baseline.mean),
          `解析 ${percent(verification.analytic.baseline)}`,
        ),
        ...noteList.prims,
        ...(onePage ? [checkTable(tableTop, checkRows)] : []),
      ],
    );
    if (!onePage) {
      // 判定表单独成页；一页放不下时接着排
      const pages: Cell[][][] = [[]];
      for (const row of checkRows) {
        const page = pages[pages.length - 1];
        if (
          page.length &&
          TOP + tableHeight(colW, [...page, row], 10.5) > BOTTOM + 0.05
        )
          pages.push([row]);
        else page.push(row);
      }
      pages.forEach((rows, index) =>
        add(
          `仿真验证：${verification.checks.length} 项判定，${tally}` +
            (pages.length > 1 ? `（${index + 1} / ${pages.length}）` : ""),
          "逐项判定的依据。置信区间只反映抽样误差；标为“设计假设”“已立项待验证”的措施，参数还要工程实测确认。",
          [checkTable(TOP, rows)],
        ),
      );
    }
  } else
    add(
      "验证：方案数值来自解析评估，仿真验证待运行",
      "第 4 步用事件仿真逐次抽样复算方案，并检查窗口波动、各模块预算和措施证据；立项前建议先运行一次。",
      bullets(
        LEFT,
        TOP + 0.1,
        WIDTH,
        [
          {
            head: "均值：",
            text: "仿真得到的窗口可用度均值及其置信区间是否不低于目标。",
          },
          {
            head: "窗口波动：",
            text: `达到目标的窗口比例是否不低于 ${percent(scenario.passRatio, 0)}，避免“平均达标、多数窗口不达标”。`,
          },
          {
            head: "一致性：",
            text: "仿真与解析评估的差是否在抽样误差之内，校核公式和实现有没有算错。",
          },
          {
            head: "模块预算：",
            text: "每个模块的仿真损失是否在分配给它的预算内。",
          },
          {
            head: "证据：",
            text: "标为“设计假设”“已立项待验证”的措施参数，需要工程实测确认。",
          },
          {
            head: "校核的范围：",
            text: "仿真校核的是公式有没有算错和窗口之间的波动（verification）；模型与现网是否相符（validation）要靠实测数据，目前还没有做。",
          },
        ],
        14.5,
      ).prims,
    );

  // ---------- 11 风险与下一步 ----------
  {
    const byEvidence = (state: Measure["evidence"]) =>
        enabled.filter((m) => m.evidence === state),
      assumed = byEvidence("assumed"),
      planned = byEvidence("planned"),
      verified = byEvidence("verified"),
      tight = byShare.filter((m) => (minimum.get(m.id) ?? 0) > 0.9).slice(0, 4),
      over = designGaps.filter((g) => g.status === "over" || g.usage > 1),
      held = model.measures.filter((m) => m.hold && !m.enabled),
      keyChecks = tight.length ? tight : byShare.slice(0, 3),
      risks = [
        {
          head: "参数证据：",
          text: `${enabled.length} 项措施里已有实测证据 ${verified.length} 项、已立项待验证 ${planned.length} 项、设计假设 ${assumed.length} 项${
            assumed.length
              ? `（${assumed
                  .slice(0, 3)
                  .map((m) => m.name)
                  .join("、")}${assumed.length > 3 ? " 等" : ""}）`
              : ""
          }；未实测的参数若打折，结果相应下降。`,
        },
        ...(tight.length
          ? [
              {
                head: "没有余量的指标：",
                text: `${tight.map((m) => `“${m.name}”`).join("、")}至少要兑现计划的九成以上，任何一项不到位都会低于目标。`,
              },
            ]
          : []),
        ...(over.length
          ? [
              {
                head: "仍超预算的模块：",
                text: `${over
                  .slice(0, 4)
                  .map((g) => g.name)
                  .join(
                    "、",
                  )}${over.length > 4 ? ` 等 ${over.length} 个` : ""}在方案后仍高于分配预算，系统靠其他模块的余量达标。`,
              },
            ]
          : []),
        ...(harmful.length
          ? [
              {
                head: "去掉后可用度反而更高的措施：",
                text:
                  harmful.map((m) => `“${m.name}”${tradeText(m)}`).join("；") +
                  "。留不留要看更看重可用度还是中断次数。",
              },
            ]
          : []),
        ...(held.length
          ? [
              {
                head: "暂不优化的机制：",
                text: `${held.map((m) => m.name).join("、")}保持现状，未计入方案。`,
              },
            ]
          : []),
        {
          head: "模型边界：",
          text: "解析评估是稳态均值；窗口波动、参数不确定性和共因失效需结合仿真与工程数据判断。各项输入的出处、哪些是反推和假设，见附录“数据来源与假设”。",
        },
      ],
      next = [
        {
          head: "立项范围：",
          text: `按贡献排序落实 ${byShare
            .slice(0, 5)
            .map((m) => m.name)
            .join(
              "、",
            )}${byShare.length > 5 ? " 等" : ""}，明确各项的指标要求和责任方。`,
        },
        {
          head: "先验证关键参数：",
          // 每一项按它现在的证据状态写，不把“已立项待验证”的说成“设计假设”
          text: (() => {
            const quoted = (list: Measure[]) =>
                list.map((m) => `“${m.name}”`).join("、"),
              action = {
                assumed: `是“${evidenceStateNames.assumed}”，先做原型或现网实测拿到数据`,
                planned: `是“${evidenceStateNames.planned}”，按立项计划完成验证后才算“${evidenceStateNames.verified}”`,
                verified: `是“${evidenceStateNames.verified}”，继续用现网数据跟踪`,
              },
              states = (["assumed", "planned", "verified"] as const).filter(
                (state) => keyChecks.some((m) => m.evidence === state),
              );
            return states.length === 1
              ? `优先坐实${quoted(keyChecks)}的参数：${keyChecks.length > 1 ? "它们都" : "它"}${action[states[0]]}。`
              : `优先坐实${quoted(keyChecks)}的参数：${states
                  .map(
                    (state) =>
                      quoted(keyChecks.filter((m) => m.evidence === state)) +
                      action[state],
                  )
                  .join("；")}。`;
          })(),
        },
        {
          head: "跟踪口径：",
          text: "以周为粒度跟踪故障频次、单次等效损失和每周损失，与本方案的分模块预算逐项对照。",
        },
        {
          head: "滚动更新：",
          text: "实测数据回填 ReMAP 后重新评估与验证，按新的差距调整措施和参数。",
        },
      ],
      half = (WIDTH - 0.5) / 2;
    add(
      "风险与下一步",
      "方案的数值建立在措施参数能够兑现的前提上；立项后先把贡献最大、余量最小的几项参数用实测坐实。",
      [
        text(LEFT, TOP - 0.02, half, 0.34, "主要风险", 15, {
          bold: true,
          color: C.ink,
        }),
        line(LEFT, TOP + 0.38, LEFT + half, TOP + 0.38, C.line),
        ...bullets(LEFT, TOP + 0.55, half, risks, 12.5, 0.14).prims,
        text(LEFT + half + 0.5, TOP - 0.02, half, 0.34, "下一步", 15, {
          bold: true,
          color: C.ink,
        }),
        line(LEFT + half + 0.5, TOP + 0.38, RIGHT, TOP + 0.38, C.line),
        ...bullets(LEFT + half + 0.5, TOP + 0.55, half, next, 12.5, 0.14).prims,
      ],
    );
  }

  // ---------- 附录：数据来源与假设 ----------
  const sourceRows = provenance(model);
  {
    const groups = sourceGroups(model, sourceRows),
      weakInputs = groups.reduce((sum, g) => sum + g.inputs, 0),
      colW = [2.5, 1.9, 1.9, 0.85, 4.98],
      size = 10,
      // 先列一行顶多项输入的（如“中断类故障共 9 项”），同样多时按场景、故障、措施的顺序
      ordered = [...groups].sort((a, b) => b.inputs - a.inputs),
      cells = (g: SourceGroup): Cell[] => [
        { text: g.subject, bold: true },
        g.field,
        g.value,
        g.kindName,
        // 说明压到两行以内的完整句子；全文在网页报告附录和工具里
        fitText(
          (g.changed ? g.changed + "；" : "") + g.note,
          size,
          colW[4] - 0.17,
          2,
        ),
      ],
      rows: Cell[][] = [];
    for (const group of ordered) {
      const next = [...rows, cells(group)];
      if (TOP + tableHeight(colW, next, size) > BOTTOM - 0.4) break;
      rows.push(next[next.length - 1]);
    }
    add(
      "附录：数据来源与假设",
      `${sourceCountsText(sourceRows)}。` +
        (groups.length
          ? "下表是出处为反推、假设或没有登记的输入，以及登记后改过取值的；参数、取值和出处都相同的并成一行。"
          : "没有出处为反推、假设或未登记的输入。"),
      groups.length
        ? [
            {
              t: "table",
              x: LEFT,
              y: TOP,
              w: WIDTH,
              colW,
              head: ["属于谁", "参数", "取值", "来源类型", "说明"],
              rows,
              size,
            },
            text(
              LEFT,
              BOTTOM - 0.3,
              WIDTH,
              0.3,
              (rows.length < groups.length
                ? `以上是前 ${rows.length} 行；`
                : "") +
                `待核实的输入共 ${count(weakInputs)} 项（合并为 ${groups.length} 行），完整清单见工具内“基础库配置 → 数据来源”和网页报告附录。`,
              10.5,
              { color: C.muted, valign: "bottom" },
            ),
          ]
        : [
            text(
              LEFT,
              TOP,
              WIDTH,
              0.4,
              "逐项输入的出处见工具内“基础库配置 → 数据来源”。",
              12,
              { color: C.ink2 },
            ),
          ],
    );
  }

  // ---------- 附录：口径与参考资料 ----------
  {
    const definition = methodNotes.find((note) => note.id === "availability"),
      cited = citedReferences(model, sourceRows),
      // 先列模型输入和组网直接引用的，再列“可用度”定义引用的
      direct = citedReferences(model, sourceRows, []).list,
      listed = [
        ...direct,
        ...(definition?.refs ?? [])
          .map(referenceOf)
          .filter((ref): ref is Reference => !!ref && !direct.includes(ref)),
      ],
      leftW = 4.7,
      rightX = LEFT + leftW + 0.4,
      rightW = WIDTH - leftW - 0.4,
      colW = [rightW - 2.6, 2.6],
      size = 10,
      cells = (ref: Reference): Cell[] => [
        `${ref.title}（${ref.by}${ref.year ? "，" + ref.year : ""}）`,
        referenceStatus(ref) + (ref.path ? `：${ref.path}` : ""),
      ],
      rows: Cell[][] = [];
    for (const ref of listed) {
      const next = [...rows, cells(ref)];
      if (TOP + 0.4 + tableHeight(colW, next, size) > BOTTOM - 0.4) break;
      rows.push(next[next.length - 1]);
    }
    add(
      "附录：口径与参考资料",
      `指标怎么定义、算法出自哪里。全部 ${methodNotes.length} 条口径说明和 ${cited.list.length} 条参考资料（含链接和用途）见网页报告附录。`,
      [
        ...(definition
          ? [
              text(LEFT, TOP - 0.02, leftW, 0.3, definition.title, 12.5, {
                bold: true,
                color: C.ink,
              }),
              text(
                LEFT,
                TOP + 0.4,
                leftW,
                BOTTOM - TOP - 0.4,
                definition.text,
                11,
                { color: C.ink2 },
              ),
            ]
          : []),
        text(rightX, TOP - 0.02, rightW, 0.3, "参考资料", 12.5, {
          bold: true,
          color: C.ink,
        }),
        {
          t: "table",
          x: rightX,
          y: TOP + 0.4,
          w: rightW,
          colW,
          head: ["资料", "出处与核对"],
          rows,
          size,
        },
        text(
          rightX,
          BOTTOM - 0.3,
          rightW,
          0.3,
          rows.length < cited.list.length
            ? `以上 ${rows.length} 条；本报告引用的参考资料共 ${cited.list.length} 条，完整清单见网页报告“参考资料”。`
            : `本报告引用的参考资料共 ${cited.list.length} 条。`,
          10.5,
          { color: C.muted, valign: "bottom" },
        ),
      ],
    );
  }

  return {
    title,
    subtitle: `${scaleText(scenario.cards)} · 目标 ${percent(target)}`,
    slides,
  };
}
