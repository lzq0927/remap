import type { CoreModel } from "./model";
import {
  applyMeasures,
  assess,
  checkpointOverhead,
  stageLoss,
  type ResolvedParameters,
} from "./assess";

/**
 * 检查点间隔的对照：现在的保存间隔，和按 Young/Daly 一阶公式估的最优间隔。
 *
 * 模型里检查点以两个量出现：公共开销 = 保存耗时 ÷ (间隔 + 保存耗时)，回滚重算 = 间隔 ÷ 2。
 * 由这两个量反推出间隔和保存耗时；间隔越短保存开销越大，越长回滚重算越多，
 * 两者之和最小的间隔是 √(2 × 保存耗时 ÷ 回滚事件率)。这里的回滚事件率已按影响范围折算，
 * 只算真正走到回滚这一步的故障。
 */
export interface CheckpointAdvice {
  /** 现在的保存间隔与每次保存耗时（小时）。 */
  intervalHours: number;
  saveHours: number;
  /** 每运行小时、按影响范围折算后需要回滚的故障次数。 */
  rollbackRate: number;
  /** 一阶最优间隔（小时）。 */
  optimumHours: number;
  /** 保存开销与回滚重算合计占运行时间的比例：现在的间隔和最优间隔下各是多少。 */
  currentCost: number;
  optimumCost: number;
}
export function checkpointAdvice(
  model: CoreModel,
  parameters: ResolvedParameters = applyMeasures(model),
): CheckpointAdvice | null {
  const rates = new Map(
    assess(model, parameters)
      .modules.flatMap((m) => m.modes)
      .map((m) => [m.id, m.rate]),
  );
  let reworkLoad = 0,
    weighted = 0;
  for (const mode of parameters.modes) {
    const rate = rates.get(mode.id) ?? 0,
      rework = rate > 0 ? stageLoss(mode).rework : 0;
    if (rework <= 0 || mode.reworkHours <= 0) continue;
    reworkLoad += rate * rework;
    weighted += rate * rework * mode.reworkHours;
  }
  const overhead = checkpointOverhead(parameters);
  if (reworkLoad <= 0 || overhead <= 0 || overhead >= 1) return null;
  const intervalHours = (2 * weighted) / reworkLoad,
    saveHours = (intervalHours * overhead) / (1 - overhead),
    rollbackRate = (2 * reworkLoad) / intervalHours,
    optimumHours = Math.sqrt((2 * saveHours) / rollbackRate),
    cost = (interval: number) =>
      saveHours / (interval + saveHours) + (rollbackRate * interval) / 2;
  return {
    intervalHours,
    saveHours,
    rollbackRate,
    optimumHours,
    currentCost: cost(intervalHours),
    optimumCost: cost(optimumHours),
  };
}
