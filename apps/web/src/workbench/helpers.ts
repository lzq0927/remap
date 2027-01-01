import {
  applyMeasures,
  assess,
  checkpointAdvice,
  faultKindNames,
  isRatioParam,
  isScenarioParam,
  makeLadder,
  modelAtScale,
  readParam,
  recoveryLevels,
  syncTopology,
  topologyCounts,
  type CoreModel,
  type FaultMode,
  type Measure,
  type MeasureEffect,
  type MeasureParam,
  type RecoveryLevel,
} from "../../../../packages/core/src/index";
import { recoveryLevelNames, measureParamNames } from "./names";
import { duration, fit, percent, percentAgainst, scale } from "./format";

export const newId = (prefix: string) =>
  prefix +
  "-" +
  Date.now().toString(36) +
  Math.floor(Math.random() * 1296).toString(36);

/** 删除故障模式后，同步清理引用它的措施。 */
export function dropModes(draft: CoreModel, ids: Set<string>) {
  draft.modes = draft.modes.filter((mode) => !ids.has(mode.id));
  draft.measures = draft.measures
    .map((measure) => ({
      ...measure,
      modeIds: measure.modeIds.filter((id) => !ids.has(id)),
    }))
    .filter(
      (measure) =>
        measure.modeIds.length > 0 ||
        measure.effects.every((effect) => isScenarioParam(effect.param)),
    );
}

/** 删除模块及其故障模式；至少保留一个模块和一个故障模式。 */
export function dropModule(draft: CoreModel, moduleId: string) {
  const modes = new Set(
    draft.modes.filter((m) => m.moduleId === moduleId).map((m) => m.id),
  );
  if (draft.modules.length <= 1 || draft.modes.length - modes.size < 1)
    return false;
  dropModes(draft, modes);
  draft.modules = draft.modules.filter((m) => m.id !== moduleId);
  delete draft.allocation.customWeights[moduleId];
  return true;
}

export const isRatio = isRatioParam;
export const formatParam = (param: MeasureParam, value: number) =>
  param === "fit"
    ? fit(value) + " FIT"
    : isRatio(param)
      ? percent(value)
      : duration(value);

/** 措施完全适用时的目标值，再按适用比例在现值与目标值之间折算。 */
export function applyEffect(effect: MeasureEffect, base: number, share = 1) {
  if (effect.op === "set") return base + share * (effect.value - base);
  if (effect.op === "add") return base + share * effect.value;
  if (effect.op === "subtract")
    return base + share * (Math.max(0, base - effect.value) - base);
  const ratio = share * effect.value;
  return effect.param === "coverage"
    ? 1 - (1 - base) * (1 - ratio)
    : base * (1 - ratio);
}

/** 措施作用对象的现状取值；各模式不同时返回 null。 */
export function baseValue(
  model: CoreModel,
  measure: Measure,
  param: MeasureParam,
) {
  if (isScenarioParam(param)) return model.scenario[param];
  const values = model.modes
    .filter((mode) => measure.modeIds.includes(mode.id))
    .map((mode) => readParam(mode, param));
  return values.length && values.every((v) => Math.abs(v - values[0]) < 1e-12)
    ? values[0]
    : null;
}

/** 改写现状参数：把一组故障模式的某个参数（或公共开销、备卡冗余）设为新值。 */
export function writeBase(
  draft: CoreModel,
  modeIds: string[],
  param: MeasureParam,
  value: number,
) {
  if (isScenarioParam(param)) {
    draft.scenario[param] = value;
    return;
  }
  const [level, field] = param.split(".") as [
    RecoveryLevel,
    "success" | "hours" | "failHours" | "impact" | undefined,
  ];
  for (const mode of draft.modes) {
    if (!modeIds.includes(mode.id)) continue;
    if (field) mode.ladder[level][field] = value;
    else mode[param as "fit"] = value;
  }
}

export const effectText = (effect: MeasureEffect) =>
  measureParamNames[effect.param] +
  (effect.op === "reduce"
    ? (effect.param === "coverage" ? " 漏检率降低 " : " 降低 ") +
      percent(effect.value)
    : effect.op === "add"
      ? " 增加 " + formatParam(effect.param, effect.value)
      : effect.op === "subtract"
        ? " 从现状减少 " + formatParam(effect.param, effect.value)
        : " 设为 " + formatParam(effect.param, effect.value));

/** 措施作用范围的简短说明。 */
export function targetText(model: CoreModel, measure: Measure) {
  if (!measure.modeIds.length)
    return measure.effects.every((e) => e.param === "reserve")
      ? "备卡冗余（降级调度的颗粒度 ÷ 调度域规模）"
      : "公共开销";
  if (measure.modeIds.length === model.modes.length) return "全部故障模式";
  const modules = [
    ...new Set(
      model.modes
        .filter((mode) => measure.modeIds.includes(mode.id))
        .map(
          (mode) =>
            model.modules.find((m) => m.id === mode.moduleId)?.name ?? "",
        ),
    ),
  ];
  return modules.length > 3
    ? `${modules.slice(0, 2).join("、")} 等 ${modules.length} 个模块`
    : modules.join("、");
}

/** 措施对哪些对象、哪些故障模式生效：一行短说明。 */
export function scopeText(model: CoreModel, measure: Measure) {
  if (!measure.modeIds.length)
    return measure.effects.every((e) => e.param === "reserve")
      ? "全系统：降级调度的颗粒度"
      : "全系统：公共开销";
  const target = targetText(model, measure),
    modes = model.modes.filter((mode) => measure.modeIds.includes(mode.id)),
    kinds = (["hard", "sdc", "slow"] as const).filter((kind) =>
      modes.some((mode) => mode.kind === kind),
    );
  return (
    target +
    "：" +
    (modes.length <= 2
      ? modes.map((mode) => mode.name).join("、")
      : `${kinds.map((kind) => faultKindNames[kind]).join("、")}故障 ${modes.length} 种`)
  );
}

/** 新故障模式的默认参数：取默认场景中断类故障的检测与恢复链。 */
export const blankMode = (moduleId: string) => ({
  id: newId("mode"),
  moduleId,
  name: "新故障模式",
  kind: "hard" as const,
  fit: 100,
  coverage: 1,
  detectHours: 10 / 3600,
  lateDetectHours: 60 / 3600,
  reworkHours: 300 / 3600,
  ladder: makeLadder({
    restart: { success: 0.99, hours: 600 / 3600, failHours: 600 / 3600 },
    manual: { success: 1, hours: 4 },
  }),
  impact: 1,
  evidence: "",
});
export const blankModule = (groupId: string) => ({
  id: newId("module"),
  groupId,
  name: "新模块",
  unitsPerCard: 1,
  scaling: "per-card" as const,
  fixedTarget: null,
  importance: 1,
  complexity: null,
  anchor: "",
  note: "",
});

/** 恢复链的一行摘要：只列链上的级别及其成功率，最后一级兜底。 */
export const ladderText = (mode: FaultMode) => {
  const used = recoveryLevels.filter(
    (level) => mode.ladder[level].success > 0 || mode.ladder[level].gate,
  );
  return used
    .map(
      (level, index) =>
        recoveryLevelNames[level] +
        (mode.ladder[level].success <= 0
          ? "（不具备）"
          : index === used.length - 1
            ? ""
            : " " + percent(mode.ladder[level].success, 0)),
    )
    .join(" → ");
};

/**
 * 检查点间隔的对照：现在的保存间隔与 Young/Daly 一阶最优相差两成以上时给一句话，否则不说。
 * state 取“现状”或“改进后”（第 3 步方案生效后）的故障率和恢复参数。
 */
export function checkpointNote(
  model: CoreModel,
  state: "baseline" | "design" = "design",
) {
  const advice = checkpointAdvice(
    model,
    state === "baseline" ? applyMeasures(model, new Set()) : undefined,
  );
  if (!advice) return null;
  const { intervalHours: now, optimumHours: best } = advice;
  if (!(now > 0) || !(best > 0) || Math.max(now / best, best / now) <= 1.2)
    return null;
  return `按 Young/Daly 一阶公式，这个故障率下开销最小的保存间隔约 ${duration(best)}；现在是 ${duration(now)}（保存开销与回滚重算合计 ${percent(advice.currentCost)} → ${percent(advice.optimumCost)}）。`;
}

/**
 * 同一套故障库和所选方案放到“规模—目标”对照里的其他规模档，各自的现状、改进后和目标。
 * 组网口径按档位换超节点数；其余按卡数换规模。只用已有的评估函数，不另设算法。
 */
export function otherTiers(model: CoreModel) {
  const current = model.topology
    ? topologyCounts(model.topology).nominalCards
    : model.scenario.cards;
  return [...model.scenario.targetCurve]
    .filter((point) => point.cards !== current)
    .sort((a, b) => a.cards - b.cards)
    .map((point) => {
      let scaled: CoreModel;
      if (model.topology) {
        scaled = structuredClone(model);
        scaled.topology!.supernodes = Math.max(
          1,
          Math.round(
            (scaled.topology!.supernodesPerTier * point.cards) / 10000,
          ),
        );
        syncTopology(scaled);
      } else scaled = modelAtScale(model, point.cards);
      const target = scaled.scenario.target,
        baseline = assess(scaled, applyMeasures(scaled, new Set())).system
          .availability,
        design = assess(scaled).system.availability;
      return {
        cards: point.cards,
        name: scale(point.cards) + (model.topology ? "档" : ""),
        target,
        baseline,
        design,
        met: design >= target,
      };
    });
}
/** 所选方案在哪些其他规模档没有达标：一句话；都达标时返回 null。 */
export function otherTierNote(model: CoreModel) {
  const missed = otherTiers(model).filter((tier) => !tier.met);
  return missed.length
    ? `同一套方案放到其他规模档还不达标：${missed
        .map(
          (tier) =>
            `${tier.name}改进后 ${percentAgainst(tier.design, tier.target)}，目标 ${percent(tier.target)}`,
        )
        .join("；")}。`
    : null;
}
