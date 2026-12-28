import {
  faultKindNames,
  isRatioParam,
  isScenarioParam,
  makeLadder,
  readParam,
  recoveryLevels,
  type CoreModel,
  type FaultMode,
  type Measure,
  type MeasureEffect,
  type MeasureParam,
  type RecoveryLevel,
} from "../../../../packages/core/src/index";
import { recoveryLevelNames, measureParamNames } from "./names";
import { duration, fit, percent } from "./format";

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
