import {
  faultKindNames,
  higherIsBetter,
  isRatioParam,
  levelNamesOf,
  measureParamNames,
  originKinds,
  quietName,
  recoveryLevels,
  type CoreModel,
  type OriginKind,
} from "./model";
import { applyMeasures, assess } from "./assess";
import { wilson } from "./stats";

/**
 * 输入不确定性：输入不准，结论会差多少。
 *
 * 做法（蒙特卡洛传播，JCGM 101）：每个输入乘一个随机系数，系数的浮动范围按这个输入的来源类型取——
 * 实测和给定的小，公开资料、基线库和反推的居中，假设的大；每次抽样把全部输入同时扰动，
 * 用解析模型重算现状和设计后的可用度，得到区间和达标概率。
 *
 * 浮动范围是约定，不是统计出来的：它回答的是“如果输入偏了这么多，结论还成立吗”。
 */
export type SpreadKind = OriginKind | "none";
export const spreadKinds: readonly SpreadKind[] = [...originKinds, "none"];
/** 浮动幅度 s：系数在 [1 ÷ (1 + s), 1 + s] 之间按对数均匀分布。 */
export const defaultSpreads: Record<SpreadKind, number> = {
  measured: 0.05,
  given: 0.1,
  public: 0.3,
  library: 0.3,
  derived: 0.3,
  assumed: 0.5,
  none: 0.5,
};

interface Slot {
  /** 一起浮动的一组：同一条出处登记下的同一种量。 */
  id: string;
  label: string;
  kind: SpreadKind;
  apply: (model: CoreModel, factor: number) => void;
}

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
/** 成功率、检出率这类“越高越好”的比例：浮动的是差的那部分（失败率、漏检率）。 */
const shortfall = (value: number, factor: number) =>
  value <= 0 || value >= 1 ? value : clamp(1 - (1 - value) * factor, 0, 1);
/** 影响系数、开销这类“越低越好”的比例：直接浮动，不超过 1。 */
const ratio = (value: number, factor: number) =>
  value >= 1 ? value : clamp(value * factor, 0, 1);

function slotsOf(model: CoreModel): Slot[] {
  const origins = model.origins ?? {},
    slots: Slot[] = [],
    names = levelNamesOf(model),
    moduleName = new Map(model.modules.map((m) => [m.id, m.name])),
    add = (
      keys: string[],
      part: string,
      own: string,
      shared: string,
      apply: Slot["apply"],
    ) => {
      const found = keys.find((key) => origins[key]),
        common = !!found && found.startsWith("modes:");
      slots.push({
        id: `${found ?? keys[0]}#${part}`,
        label: common ? shared : own,
        kind: found ? origins[found].kind : "none",
        apply,
      });
    };
  if (model.scenario.overhead > 0)
    add(["scenario.overhead"], "v", "公共开销（现状）", "", (m, f) => {
      m.scenario.overhead = clamp(m.scenario.overhead * f, 0, 0.5);
    });
  if (model.scenario.reserve > 0)
    add(["scenario.reserve"], "v", "备卡冗余（现状）", "", (m, f) => {
      m.scenario.reserve = clamp(m.scenario.reserve * f, 0, 0.9);
    });
  model.modes.forEach((mode, index) => {
    if (mode.fit <= 0) return;
    const subject = `${moduleName.get(mode.moduleId) ?? mode.moduleId} · ${mode.name}`,
      group = `${faultKindNames[mode.kind]}类故障`,
      keys = (field: string) => [
        `mode:${mode.id}.${field}`,
        `mode:${mode.id}`,
        `modes:${mode.kind}.${field}`,
      ],
      put = (
        field: string,
        part: string,
        name: string,
        apply: (target: CoreModel["modes"][number], factor: number) => void,
      ) =>
        add(
          keys(field),
          part,
          `${subject} · ${name}`,
          `${group} · ${name}`,
          (m, f) => apply(m.modes[index], f),
        );
    put("fit", "v", "故障率", (t, f) => {
      t.fit *= f;
    });
    if (mode.coverage > 0 && mode.coverage < 1)
      put("coverage", "v", "检出率", (t, f) => {
        t.coverage = shortfall(t.coverage, f);
      });
    if (mode.coverage > 0 && mode.detectHours > 0)
      put("detectHours", "v", "检测时间", (t, f) => {
        t.detectHours *= f;
      });
    if (mode.coverage < 1 && mode.lateDetectHours > 0)
      put("lateDetectHours", "v", "漏检后的发现时间", (t, f) => {
        t.lateDetectHours *= f;
      });
    if (mode.impact < 1)
      put("impact", "v", "影响系数", (t, f) => {
        t.impact = ratio(t.impact, f);
      });
    if (mode.quiet && mode.quiet.success > 0) {
      put("quiet", "p", `${quietName}接住的比例`, (t, f) => {
        t.quiet!.success = shortfall(t.quiet!.success, f);
      });
      put("quiet", "t", `${quietName}持续时间`, (t, f) => {
        t.quiet!.hours *= f;
      });
    }
    let rollsBack = false;
    for (const level of recoveryLevels) {
      const step = mode.ladder[level];
      if (step.success <= 0 && !step.gate) continue;
      if (step.rollback) rollsBack = true;
      if (step.success > 0 && step.success < 1)
        put(level, "p", `${names[level]}成功率`, (t, f) => {
          t.ladder[level].success = shortfall(t.ladder[level].success, f);
        });
      if (step.hours > 0)
        put(level, "t", `${names[level]}耗时`, (t, f) => {
          t.ladder[level].hours *= f;
          t.ladder[level].failHours *= f;
        });
    }
    if (rollsBack && mode.reworkHours > 0)
      put("reworkHours", "v", "回滚重算", (t, f) => {
        t.reworkHours *= f;
      });
  });
  model.measures.forEach((measure, index) => {
    if (!measure.enabled) return;
    measure.effects.forEach((effect, at) => {
      if (effect.value <= 0) return;
      const param = effect.param,
        paramName = measureParamNames[param] ?? param,
        // 措施和它改的恢复级别同名时（如“进程重调度”），不重复写两遍
        name = paramName.startsWith(measure.name)
          ? paramName
          : `${measure.name} · ${paramName}`;
      add(
        [`measure:${measure.id}.${param}`, `measure:${measure.id}`],
        param,
        name,
        name,
        (m, f) => {
          const target = m.measures[index].effects[at];
          target.value =
            // 按比例降低：浮动的是“降不掉的那部分”
            effect.op === "reduce"
              ? shortfall(target.value, f)
              : effect.op === "set" && isRatioParam(param)
                ? higherIsBetter(param)
                  ? shortfall(target.value, f)
                  : ratio(target.value, f)
                : target.value * f;
        },
      );
    });
  });
  return slots;
}

function mulberry(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface UncertaintyBand {
  /** 输入取原值时的结果。 */
  nominal: number;
  mean: number;
  p05: number;
  p50: number;
  p95: number;
}
export interface UncertaintyDriver {
  id: string;
  label: string;
  kind: SpreadKind;
  /** 浮动幅度 s。 */
  spread: number;
  /** 只把这一项推到浮动范围两端时，设计后可用度的最低和最高值。 */
  low: number;
  high: number;
}
export interface UncertaintyResult {
  samples: number;
  seed: number;
  spreads: Record<SpreadKind, number>;
  /** 一起浮动的输入组数。 */
  inputs: number;
  target: number;
  baseline: UncertaintyBand;
  design: UncertaintyBand;
  /** 设计后达到目标的抽样占比，及其 95% 置信区间（Wilson）。 */
  passProbability: number;
  passInterval: [number, number];
  /** 对设计后可用度影响最大的输入（逐项推到两端，其余取原值）。 */
  drivers: UncertaintyDriver[];
  /** 设计后可用度的波动里，各来源类型的输入各占多少（逐项影响的平方和之比）。 */
  byKind: Array<{ kind: SpreadKind; share: number; inputs: number }>;
}

export const uncertaintyLimits = { minSamples: 200, maxSamples: 20000 };

export function propagateUncertainty(
  model: CoreModel,
  options: {
    samples?: number;
    seed?: number;
    spreads?: Partial<Record<SpreadKind, number>>;
  } = {},
): UncertaintyResult {
  const samples = Math.round(
      clamp(
        options.samples ?? 2000,
        uncertaintyLimits.minSamples,
        uncertaintyLimits.maxSamples,
      ),
    ),
    seed = (options.seed ?? 20270101) >>> 0,
    spreads = { ...defaultSpreads, ...options.spreads },
    slots = slotsOf(model),
    ids = [...new Set(slots.map((slot) => slot.id))],
    kindOf = new Map(slots.map((slot) => [slot.id, slot.kind])),
    labelOf = new Map<string, string>(),
    target = model.scenario.target,
    random = mulberry(seed);
  for (const slot of slots)
    if (!labelOf.has(slot.id)) labelOf.set(slot.id, slot.label);
  const evaluate = (factor: (id: string) => number) => {
    // 只有场景、故障模式和措施会被扰动，其余部分共用
    const copy: CoreModel = {
      ...model,
      scenario: structuredClone(model.scenario),
      modes: structuredClone(model.modes),
      measures: structuredClone(model.measures),
    };
    for (const slot of slots) {
      const f = factor(slot.id);
      if (f !== 1) slot.apply(copy, f);
    }
    return {
      baseline: assess(copy, applyMeasures(copy, new Set())).system
        .availability,
      design: assess(copy, applyMeasures(copy)).system.availability,
    };
  };
  const nominal = evaluate(() => 1),
    baseline = new Float64Array(samples),
    design = new Float64Array(samples),
    drawn = new Map<string, number>();
  let passed = 0;
  for (let i = 0; i < samples; i++) {
    for (const id of ids) {
      const s = spreads[kindOf.get(id)!];
      drawn.set(id, Math.exp((random() * 2 - 1) * Math.log(1 + s)));
    }
    const value = evaluate((id) => drawn.get(id)!);
    baseline[i] = value.baseline;
    design[i] = value.design;
    if (value.design >= target) passed++;
  }
  const band = (values: Float64Array, at: number): UncertaintyBand => {
    const sorted = Float64Array.from(values).sort(),
      quantile = (q: number) => {
        const position = q * (samples - 1),
          low = Math.floor(position),
          high = Math.ceil(position);
        return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
      };
    return {
      nominal: at,
      mean: values.reduce((sum, v) => sum + v, 0) / samples,
      p05: quantile(0.05),
      p50: quantile(0.5),
      p95: quantile(0.95),
    };
  };
  const all: UncertaintyDriver[] = ids.map((id) => {
    const spread = spreads[kindOf.get(id)!],
      up = evaluate((other) => (other === id ? 1 + spread : 1)).design,
      down = evaluate((other) => (other === id ? 1 / (1 + spread) : 1)).design;
    return {
      id,
      label: labelOf.get(id)!,
      kind: kindOf.get(id)!,
      spread,
      low: Math.min(up, down),
      high: Math.max(up, down),
    };
  });
  const swing = (d: UncertaintyDriver) => d.high - d.low,
    total = all.reduce((sum, d) => sum + swing(d) ** 2, 0);
  return {
    samples,
    seed,
    spreads,
    inputs: ids.length,
    target,
    baseline: band(baseline, nominal.baseline),
    design: band(design, nominal.design),
    passProbability: passed / samples,
    passInterval: wilson(passed / samples, samples),
    drivers: [...all].sort((a, b) => swing(b) - swing(a)).slice(0, 10),
    byKind: spreadKinds
      .map((kind) => {
        const own = all.filter((d) => d.kind === kind);
        return {
          kind,
          inputs: own.length,
          share:
            total > 0
              ? own.reduce((sum, d) => sum + swing(d) ** 2, 0) / total
              : 0,
        };
      })
      .filter((row) => row.inputs > 0),
  };
}
