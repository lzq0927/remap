import {
  Fragment,
  useCallback,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ChevronDown,
  Lightbulb,
  Pencil,
  Plus,
  Timer,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  applyMeasures,
  assess,
  auditLibraryMeasures,
  checkpointOverhead,
  correctLibraryMeasures,
  createEvaluator,
  doseResponse,
  effectSweep,
  evidenceStateNames,
  higherIsBetter,
  jointSweet,
  layerOf,
  levelNamesOf,
  loadByStage,
  measureCategoryNames,
  measureLayerNames,
  measureLayers,
  minimumDegrees,
  NEGLIGIBLE_DROP,
  necessity,
  measureGroupNames,
  measureGroupOf,
  measureGroups,
  pathStageNames,
  pathStageOf,
  pathStages,
  robustMarginOf,
  type RobustMargin,
  type Necessity,
  priorityPath,
  readParam,
  shapley,
  shapleyInteractions,
  sweetRoute,
  solveEffect,
  sweetSpots,
  systemStageValues,
  targetFromCurve,
  type DoseResponse,
  type Measure,
  type MeasureCategory,
  type MeasureContribution,
  type MeasureEffect,
  type MeasureLayer,
  type MeasureParam,
  type PathOrder,
  type MeasureGroup,
  type PathStage,
  type SweetMove,
  type SweetSpot,
} from "../../../../packages/core/src/index";
import { measureParamNames, wording } from "./names";
import RecoveryMixCard from "./RecoveryMixCard";
import { useWorkbench } from "./Workbench";
import { usageText } from "./StepAssess";
import MeasureDialog from "./MeasureDialog";
import MeasureScaleCharts from "./MeasureScaleCharts";
import RecoveryChain, { ComputationTrace } from "./RecoveryChain";
import { LineChart, chartInk, chartNeutral, seriesColors } from "./Charts";
import {
  applyEffect,
  baseValue,
  formatParam,
  isRatio,
  scopeText,
  targetText,
  writeBase,
} from "./helpers";
import {
  confirmAction,
  duration,
  hours,
  percent,
  percentAgainst,
  points,
  ratio,
  scale,
} from "./format";
import {
  Disclosure,
  Fold,
  DurationField,
  Formula,
  NumberField,
  Status,
  Toggle,
  useTooltip,
  type Tone,
} from "./ui";

const layers: readonly MeasureLayer[] = measureLayers;
const layerInfo: Record<
  MeasureLayer,
  {
    goal: string;
    hint: string;
    icon: typeof Timer;
    tone: "mtbf" | "mttr";
    categories: MeasureCategory[];
  }
> = {
  component: {
    goal: "降低故障频次",
    hint: "让故障更少发生（提升 MTBF）：对着失效率高的器件，筛除薄弱个体、增加纠错与冗余、换用更可靠的器件。",
    icon: TrendingUp,
    tone: "mtbf",
    categories: ["prevent"],
  },
  system: {
    goal: "缩短单次损失、减少备卡冗余",
    hint: "故障发生后让每次损失更小（降低 MTTR）：更快更全地检出，尽量用小粒度的恢复解决，把影响限制在故障域内，少回滚；再加上缩小降级调度的颗粒度，少留备卡。按恢复链的先后分为五类。",
    icon: Timer,
    tone: "mttr",
    categories: ["detect", "recover", "contain", "checkpoint", "tolerate"],
  },
};
/** 组网口径：系统级措施按故障检测和六类恢复方式分组。 */
const systemGroups = measureGroups.filter((g) => g !== "component");
const groupHints: Partial<Record<MeasureGroup, string>> = {
  detect: "提高检出率、缩短检测时间、兜底发现漏检",
  quiet: "故障被冗余、纠错、重传接住，任务不中断，只有性能损失",
  replay: "只重做出错的这一个 step，不退出、不回滚",
  process: "隔离并替换故障资源，从当前 step 继续",
  elastic: "只重新拉起出错的进程",
  restart: "整个任务从检查点恢复并重算",
  manual: "自动手段都失败后由人处理",
  other: "不属于某一种恢复方式的系统级措施",
};
const categoryHints: Record<MeasureCategory, string> = {
  prevent: "按器件降低失效率",
  detect: "提高检出率、缩短检测时间、兜底发现漏检",
  recover: "就地恢复、进程重调度、CKPT 回滚、人工恢复，粒度从小到大",
  contain: "只恢复故障域，其余部分继续运行",
  checkpoint: "缩短回滚重算，降低保存开销",
  tolerate:
    "缩小降级调度的颗粒度，少留备卡；改的是可用度公式里“1 − 备卡冗余”这一项",
};
const layerTone = (category: MeasureCategory) =>
  layerInfo[layerOf(category)].tone;

/** 措施主要参数某个取值的写法：按比例降低的写“降低 x%”，其余写参数值。 */
const valueText = (measure: Measure, value: number) => {
  const effect = measure.effects[0];
  return effect.op === "reduce"
    ? (effect.param === "coverage" ? "漏检率降低 " : "降低 ") + ratio(value)
    : effect.op === "subtract"
      ? "减少 " + formatParam(effect.param, value)
      : formatParam(effect.param, value);
};

function LayerChip({ category }: { category: MeasureCategory }) {
  return (
    <span className={"rw-chip is-" + layerTone(category)}>
      {layerOf(category) === "component"
        ? "组件级"
        : "系统级 · " + measureCategoryNames[category]}
    </span>
  );
}

export default function StepDesign() {
  const { model, analysis, update } = useWorkbench(),
    {
      recommendation,
      contributions,
      baseline,
      design,
      allocation,
      designGaps,
      baselineGaps,
    } = analysis,
    graded = !!model.topology,
    [adding, setAdding] = useState<MeasureCategory>(),
    [editing, setEditing] = useState<string>(),
    target = model.scenario.target,
    nameOf = (id: string) =>
      model.measures.find((m) => m.id === id)?.name ?? id,
    editingMeasure = model.measures.find((m) => m.id === editing),
    // 早期措施库把阶段节省写成了整段恢复时间，需要显式修正
    legacyIssues = auditLibraryMeasures(model);
  // 推荐的组合做完之后，剩余故障损失是什么时间：不达标时指出该把哪一项再压小
  const residual = useMemo(() => {
    if (recommendation.kind !== "short") return [];
    const ids = new Set([
      ...model.measures.filter((m) => m.enabled).map((m) => m.id),
      ...recommendation.add,
    ]);
    return loadByStage(
      assess(model, applyMeasures(model, ids)),
      levelNamesOf(model),
    ).slice(0, 2);
  }, [model, recommendation]);
  const enable = (ids: string[]) =>
    update((d) => {
      for (const measure of d.measures)
        if (ids.includes(measure.id)) measure.enabled = true;
    });
  // 采用“只调参数”的建议：把建议里的参数取值写回方案，不改启用状态
  const adoptTune = () =>
    update((d) => {
      for (const move of recommendation.tune) {
        const measure = d.measures.find((m) => m.id === move.id);
        if (measure && move.effectIndex !== undefined && move.to !== undefined)
          measure.effects[move.effectIndex].value = move.to;
      }
    });
  const locked = model.measures.filter((m) => m.enabled && m.hold);
  const scaleMax = Math.max(
    ...baseline.modules.map((m) => m.lossHours),
    ...allocation.modules.map((m) => m.lossHours),
    1e-9,
  );
  const gainOf = (m: Measure) =>
    contributions.items.find((c) => c.id === m.id)!;

  return (
    <div className="rw-stack">
      {legacyIssues.length > 0 && (
        <section className="rw-advice is-warn" aria-label="恢复参数口径待修正">
          <div>
            <strong>
              旧版措施库有 {legacyIssues.length} 项把阶段节省误写成恢复总时长。
            </strong>
            <p>
              在已校准现状下会高估收益。修正后仅减少相应阶段耗时，保留其余恢复段；旧验证需重新运行，历史快照保留。手动改过的参数不自动替换。
            </p>
          </div>
          <button
            className="rw-button"
            onClick={() =>
              update((d) => {
                d.measures = correctLibraryMeasures(d).measures;
              })
            }
          >
            修正阶段节省口径
          </button>
        </section>
      )}
      <section
        className={
          "rw-advice is-" +
          (recommendation.kind === "met"
            ? "good"
            : recommendation.kind === "add" || recommendation.kind === "tune"
              ? "info"
              : "warn")
        }
        aria-label="推荐方案"
      >
        <Lightbulb size={20} aria-hidden />
        {recommendation.kind === "met" && (
          <div>
            <strong>
              当前设计已达标：设计后 {percent(design.system.availability)}，余量{" "}
              {points(design.system.availability - target)}。
            </strong>
            <p>
              {recommendation.removable.length
                ? ""
                : "已启用的措施缺一不可，去掉任何一项都会低于目标。　"}
              下一步用仿真验证。
            </p>
          </div>
        )}
        {recommendation.kind === "tune" && (
          <>
            <div>
              <strong>
                当前设计 {percent(design.system.availability)}，距目标还差{" "}
                {(
                  Math.max(0, target - design.system.availability) * 100
                ).toFixed(2)}{" "}
                pp；不用再加机制，调整 {recommendation.tune.length}{" "}
                个参数即可达到 {percent(recommendation.availability)}。
              </strong>
              <ul className="rw-tune-list" aria-label="建议调整的参数">
                {recommendation.tune.map((move) => (
                  <li key={move.id + move.effectIndex}>
                    <b>{move.name}</b> ·{" "}
                    {move.param &&
                      measureParamNames[move.param].replace(" FIT", "")}
                    ：{moveValueText(move, move.from!)} →{" "}
                    <b>{moveValueText(move, move.to!)}</b>
                    <small>　{points(move.gain)}</small>
                  </li>
                ))}
              </ul>
              <p>
                只动已启用措施的参数，每个参数不越过措施里写的“最多做到”（如静默故障检出率最多
                95%、在线压测最多
                10%）；没写上限的最多在计划值上再走完“计划值到理想极限”的一半
                {locked.length > 0 &&
                  `；${locked.map((m) => m.name).join("、")}标了“参数不改进”，不动`}
                。加码后的取值超出了原计划，采纳前要确认技术上做得到；也可以在下面逐项改成别的组合。
              </p>
            </div>
            <button className="rw-button is-primary" onClick={adoptTune}>
              采用建议
            </button>
          </>
        )}
        {recommendation.kind === "add" && (
          <>
            <div>
              <strong>
                当前设计 {percent(design.system.availability)}，距目标还差{" "}
                {(
                  Math.max(0, target - design.system.availability) * 100
                ).toFixed(2)}{" "}
                pp。
              </strong>
              <p>
                在已启用措施的基础上，
                {recommendation.minimal ? "最少再启用" : "建议再启用"}{" "}
                <b>{recommendation.add.map(nameOf).join("、")}</b>
                （共 {recommendation.add.length} 项），可达到{" "}
                {percent(recommendation.availability)}。
                {!recommendation.minimal &&
                  "这组措施按提升大小逐步选出，每一项都不可少，但不保证数量最少。"}
              </p>
            </div>
            <button
              className="rw-button is-primary"
              onClick={() => enable(recommendation.add)}
            >
              采用建议
            </button>
          </>
        )}
        {recommendation.kind === "short" && (
          <>
            <div>
              <strong>
                当前搜索到的组合为 {percent(recommendation.ceiling)}，距目标还差{" "}
                {(recommendation.shortfall * 100).toFixed(2)} pp。
              </strong>
              <p>
                仅按系统均值估算，还需把所有故障率或所有单次损失再降低{" "}
                <b>{percent(recommendation.furtherReduction, 0)}</b>。
                {residual.length > 0 && (
                  <>
                    这组措施已经把故障损失压下来，剩下的主要是{" "}
                    <b>
                      {residual
                        .map(
                          (s) =>
                            `${s.what}（${percent(s.share, 0)}${
                              s.top && s.top.share >= 0.5
                                ? `，主要来自${s.top.name}`
                                : ""
                            }）`,
                        )
                        .join("和")}
                    </b>
                    ，要达标得把这{residual.length > 1 ? "两" : "一"}
                    项再压小。
                  </>
                )}
                {recommendation.held.length > 0 && (
                  <>
                    {" "}
                    标为“暂不优化”的{" "}
                    <b>{recommendation.held.map(nameOf).join("、")}</b> 没有计入
                    {recommendation.heldGain > 0.0005
                      ? `，按它现在的参数也做，可再提升 ${points(recommendation.heldGain)}。`
                      : "；展开它可以看参数做到多少值多少。"}
                  </>
                )}
              </p>
            </div>
            {recommendation.add.length > 0 && (
              <button
                className="rw-button"
                onClick={() => enable(recommendation.add)}
              >
                启用这 {recommendation.add.length} 项
              </button>
            )}
          </>
        )}
      </section>

      {model.requirements && (
        <p className="rw-alert is-info">
          推荐同时检查整系统 {percent(target)} 及固定域目标。
          {analysis.requirements
            .filter((d) => !d.met)
            .map((d) => `${d.name}尚未达到 ${percent(d.target!, 5)}`)
            .join("；") || "固定域目标当前均满足。"}{" "}
          推荐依据解析均值；窗口波动、局部预算及工程条件需在第四步核验。
        </p>
      )}

      {/* 组网口径：降单次损失的措施按恢复级别归类，看各级接住多少故障 */}
      <RecoveryMixCard />

      <div className="rw-grid is-design">
        <div className="rw-stack">
          {layers.map((layer) => {
            const info = layerInfo[layer],
              Icon = info.icon,
              items = model.measures.filter(
                (m) => layerOf(m.category) === layer,
              ),
              enabled = items.filter((m) => m.enabled).length;
            return (
              <section
                key={layer}
                className="rw-card"
                aria-label={measureLayerNames[layer]}
              >
                <div className="rw-card-head">
                  <h2 className={"rw-direction is-" + info.tone}>
                    <Icon size={18} aria-hidden />
                    {measureLayerNames[layer]}
                    <small>
                      {info.goal} · 已启用 {enabled} / {items.length}
                    </small>
                  </h2>
                  <button
                    className="rw-button"
                    onClick={() => setAdding(info.categories[0])}
                  >
                    <Plus size={15} aria-hidden />
                    添加措施
                  </button>
                </div>
                <p className="rw-hint">
                  {info.hint}
                  {layer === measureLayers[0] &&
                    "卡片里的“改进前”就是第 2 步的现状参数，在这里改会同步到现状评估；“改进后”是这项措施要做到的值。"}
                </p>
                {(graded && layer === "system"
                  ? systemGroups.map((key) => ({
                      key: key as string,
                      title: measureGroupNames[key],
                      hint: groupHints[key] ?? "",
                      group: items.filter((m) => measureGroupOf(m) === key),
                    }))
                  : info.categories.map((category) => ({
                      key: category as string,
                      title: measureCategoryNames[category],
                      hint: categoryHints[category],
                      group: items.filter((m) => m.category === category),
                    }))
                )
                  .filter((section) => !graded || section.group.length > 0)
                  .map(({ key: category, title, hint, group }) => {
                    const on = group.filter((m) => m.enabled),
                      off = group
                        .filter((m) => !m.enabled && !m.hold)
                        .sort(
                          (a, b) => gainOf(b).marginal - gainOf(a).marginal,
                        ),
                      held = group.filter((m) => !m.enabled && m.hold),
                      card = (measure: Measure) => (
                        <MeasureCard
                          key={measure.id}
                          measure={measure}
                          contribution={gainOf(measure)}
                          onEdit={() => setEditing(measure.id)}
                        />
                      );
                    return (
                      <div key={category} className="rw-measure-group">
                        {info.categories.length > 1 && (
                          <h3 className="rw-subhead">
                            {title}
                            <small>
                              {hint} · 已启用 {on.length} / {group.length}
                            </small>
                          </h3>
                        )}
                        {group.length === 0 && (
                          <p className="rw-empty">这一类还没有措施。</p>
                        )}
                        {on.length > 0 && (
                          <div className="rw-measures">{on.map(card)}</div>
                        )}
                        {held.length > 0 && (
                          <>
                            <h4 className="rw-candidate-head">
                              暂不优化 {held.length} 项
                              <small>保持现状，不进入推荐方案和组合排序</small>
                            </h4>
                            <div className="rw-candidates">
                              {held.map(card)}
                            </div>
                          </>
                        )}
                        <Candidates items={off} render={card} />
                      </div>
                    );
                  })}
              </section>
            );
          })}
        </div>

        <aside className="rw-stack rw-sticky">
          <section className="rw-card" aria-label="各措施的贡献">
            <h2>各措施的贡献</h2>
            <ContributionChart
              items={contributions.items.filter((c) => c.enabled)}
            />
            <p className="rw-hint">
              贡献按 Shapley 值分摊：各项相加恰好等于设计后相对现状的提升{" "}
              <b>
                {points(
                  design.system.availability - baseline.system.availability,
                )}
              </b>
              ，与措施的排列顺序无关。
              {!contributions.exact && "（措施较多，采用固定种子的抽样估计。）"}
            </p>
            <OrderNote />
          </section>
        </aside>
      </div>

      <PathSection />
      <FocusSection />
      <RecoveryChain compare />

      {/* 以下是展开看的分析：默认折叠，点开才计算和渲染 */}
      <Fold
        multi
        title="各措施和恢复链各环节值多少：按计划、做到极限，做到多少才划算"
      >
        <BenefitSection />
        <StageValueSection />
      </Fold>
      <Fold multi title="相互作用与设计甜点：谁和谁重叠，每个参数做到哪里合适">
        <InteractionSection />
        <SweetSection />
      </Fold>
      {/* 五个规模下每项措施单独值多少：域级约束研究里默认展开，其余场景按需展开 */}
      {model.requirements ? (
        <>
          <MeasureScaleCharts />
          <ScaleCurves />
        </>
      ) : (
        <Fold
          multi
          title="不同规模下的结果：现状与设计后，以及每项措施单独值多少"
        >
          <ScaleCurves plain />
          <MeasureScaleCharts />
        </Fold>
      )}
      <Fold multi title="计算过程与依据：从参数到可用度，各模块明细，设计方法">
        <ComputationTrace views={["design", "baseline"]} />
        <section className="rw-card" aria-label="各模块设计前后明细">
          <div className="rw-card-head">
            <h2>各模块设计前后明细</h2>
            <span className="rw-legend">
              <span className="rw-key is-before" />
              现状
              <span className="rw-key is-after" />
              设计后
              <span className="rw-key is-tick" />
              预算
            </span>
          </div>
          <div className="rw-table-wrap">
            <table className="rw-table">
              <thead>
                <tr>
                  <th>模块</th>
                  <th>损失时间</th>
                  <th className="is-num">现状</th>
                  <th className="is-num">设计后</th>
                  <th className="is-num">预算</th>
                  <th className="is-num">可用度</th>
                  <th>设计后与预算</th>
                </tr>
              </thead>
              <tbody>
                {baseline.modules.map((before) => {
                  const after = design.modules.find((m) => m.id === before.id)!,
                    budget = allocation.modules.find(
                      (m) => m.id === before.id,
                    )!,
                    gap = designGaps.find((g) => g.id === before.id)!,
                    was = baselineGaps.find((g) => g.id === before.id)!,
                    tone: Tone =
                      gap.status === "met"
                        ? "good"
                        : gap.status === "near"
                          ? "warn"
                          : "bad";
                  return (
                    <tr key={before.id}>
                      <td>{before.name}</td>
                      <td>
                        <span
                          className="rw-twinbar"
                          role="img"
                          aria-label={`${before.name}：现状 ${hours(before.lossHours)}，设计后 ${hours(after.lossHours)}，预算 ${hours(budget.lossHours)}`}
                        >
                          <span
                            className="is-before"
                            style={{
                              width: (before.lossHours / scaleMax) * 100 + "%",
                            }}
                          />
                          <span
                            className="is-after"
                            style={{
                              width: (after.lossHours / scaleMax) * 100 + "%",
                            }}
                          />
                          <i
                            style={{
                              left: (budget.lossHours / scaleMax) * 100 + "%",
                            }}
                          />
                        </span>
                      </td>
                      <td className="is-num">{hours(before.lossHours)}</td>
                      <td className="is-num is-strong">
                        {hours(after.lossHours)}
                      </td>
                      <td className="is-num">{hours(budget.lossHours)}</td>
                      <td className="is-num">
                        {percent(before.availability)} →{" "}
                        <b>{percent(after.availability)}</b>
                      </td>
                      <td>
                        <Status tone={tone}>{usageText(gap)}</Status>
                        {was.status !== "met" && gap.status === "met" && (
                          <span className="rw-muted">　已补齐</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="rw-hint">
            没有加措施的模块，损失小时会略有增加：系统停机少了、运行时间变长，同样的故障率在窗口内发生的次数就更多。是否超预算按损失负荷判定，不受此影响。个别模块超出预算时，可以回到第
            1 步换一种分配方法，或继续针对该模块加措施。
          </p>
        </section>
        <section className="rw-card" aria-label="设计方法与依据">
          <h2>设计方法与依据</h2>
          <div className="rw-explain">
            <ol>
              <li>
                <p>
                  <strong>措施为什么这样分层。</strong>
                  每周损失 = 故障频次 ×
                  单次等效损失，所以减少故障损失的措施只有两个着力点。
                  <b>组件级高可用</b>
                  作用在第一个因子上：降低器件失效率，对所有后续环节都等比例受益，但只对它针对的器件有效。
                  <b>系统级高可用机制</b>
                  作用在第二个因子上，按恢复链的先后分为检测（多快、多全地发现）、恢复（
                  {wording(
                    "就地恢复、进程重调度、CKPT 回滚、人工恢复",
                    "无感、step 级、弹性、进程级、任务级、人工恢复",
                  )}
                  ）、隔离与弹性（隔离并替换故障资源）、检查点（少回滚、低开销）。系统级机制对多种器件的故障同时有效，但受故障类型限制，比如重执行只对瞬时故障有用。
                  系统级里的<b>备卡冗余</b>
                  一类（容错组网）不在这两个因子里：它缩小降级调度的颗粒度，减少为容错预留的备卡，这部分和故障次数无关，在可用度公式里是单独的一项
                  A = (1 − 备卡冗余) × (1 − 公共开销) / (1 + ρ)。
                </p>
              </li>
              <li>
                <p>
                  <strong>措施如何生效。</strong>
                  每项措施只改动它所作用的故障模式的参数：故障率、检出率、检测时间、恢复阶梯上某一级的成功率与耗时、回滚重算或
                  {wording("影响系数", "性能损失系数")}
                  。措施不一定对所有故障都有效，所以每项措施有一个“适用比例”，参数按它在现值与目标值之间折算。同一个参数被多项措施“设为”新值时只取最好的一项，不叠加；“按比例降低”的则连乘。改完后用第
                  2 步同一套公式重新评估，所以“设计后”与“现状”可以直接比较。
                </p>
              </li>
              <li>
                <p>
                  <strong>各措施值多少、参数做到多少值多少。</strong>
                  一项措施的收益 =
                  有它和没有它时系统可用度之差，其余措施保持当前的启用状态。“做到极限”是把它的主要参数推到理想极限（故障率降到
                  0、成功率或检出率到 100%、时间缩到
                  0）时的收益，回答“这项措施最多值多少”；计划收益占其中多少，就是现在的计划拿到了几成。展开任一措施，可以逐个参数看“取值—系统可用度”曲线：这一个参数从不改一路扫到理想极限，其余参数和其余措施都不动。
                </p>
              </li>
              <li>
                <p>
                  <strong>组合收益。</strong>
                  措施之间有重叠：故障率降低后，再缩短恢复时间能省下的损失也变少；两项都缩短同一段时间时只有更好的一项起作用。所以单项收益不能直接相加。组合收益默认分段看：先做组件级（让故障更少），再做系统级（让每次损失更小），只改检查点开销的措施单列一段；每一段的提升在段内各项之间平等分摊（段内的
                  Shapley
                  值），后一段在前面各段全部做完的基础上算。切到“按提升大小”时换成另一种排法：从现状出发，每一步加入“在已选措施基础上提升最大”的一项；某一步的收益和“单独做”差得明显时，会指出是前面哪一项造成的。标为“暂不优化”的措施不参与排序和推荐。
                </p>
              </li>
              <li>
                <p>
                  <strong>贡献为什么用 Shapley 值。</strong>
                  逐个“去掉看看”得到的收益加起来不等于总提升。Shapley
                  值对所有启用顺序求平均边际收益，满足“相加等于总提升”“作用相同的措施贡献相同”“没有作用的措施贡献为零”和可加性这四项公理。所以同一项措施会有几个不同的数：单独做（只上它一项）、去掉它会少多少（其余都做了）、贡献（总提升里算它多少，不分先后）、段内分摊（先组件级后系统级时算它多少）。几个数都对，回答的问题不同；本页的结论和排序统一用“贡献”。措施超过
                  14 项时贡献用固定种子的抽样估计，抽样误差在 0.01 pp 以内。
                </p>
                <Formula>
                  φᵢ = Σ_S |S|!·(n−|S|−1)! / n! · [ A(S ∪ {"{i}"}) − A(S) ]
                </Formula>
              </li>
              <li>
                <p>
                  <strong>推荐方案与最低要求。</strong>
                  在已启用措施的基础上，按数量从少到多穷举其余措施的组合，找到的第一组即数量最少；数量相同时优先证据更充分的，其次选可用度更高的。候选很多、穷举不完时，改为逐步加入提升最大的措施，达标后再剔除可以去掉的项。“最低要求”是其余措施按计划兑现时，这一项的效果至少要兑现多少仍能达标，用二分法求得；它是单项的下限，几项同时打折时不能各自都取下限。
                </p>
              </li>
              <li>
                <p>
                  <strong>参数反推。</strong>
                  展开任一措施可以看到“其余不变，这个参数要调到多少才刚好达标”。可用度对每个参数单调，用二分法求解；做到极限也不够时会如实说明。
                </p>
              </li>
            </ol>
          </div>
        </section>
      </Fold>

      {adding && (
        <MeasureDialog category={adding} onClose={() => setAdding(undefined)} />
      )}
      {editingMeasure && (
        <MeasureDialog
          measure={editingMeasure}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}

/** 主要参数的计划写法：按比例降低写“降低 x%”，设为新值写“现值 → 计划值”。 */
function planText(measure: Measure, start: number) {
  const effect = measure.effects[0],
    name = measureParamNames[effect.param];
  if (effect.op === "reduce" || effect.op === "subtract")
    return name + " " + valueText(measure, effect.value);
  const text = (value: number) =>
    isRatio(effect.param)
      ? Number((value * 100).toFixed(2)) + "%"
      : formatParam(effect.param, value);
  return Math.abs(effect.value - start) < 1e-12
    ? `${name} 保持 ${text(start)}`
    : `${name} ${text(start)} → ${text(effect.value)}`;
}

/** 各措施值多少：按计划做到的收益，以及主要参数做到理想极限的收益。 */
function BenefitSection() {
  const { model } = useWorkbench(),
    tooltip = useTooltip(),
    [all, setAll] = useState(false);
  const rows = useMemo(
    () =>
      model.measures
        .map((measure) => doseResponse(model, measure.id))
        .filter((curve): curve is DoseResponse => curve !== null)
        .map((curve) => ({
          curve,
          measure: model.measures.find((m) => m.id === curve.id)!,
          full: curve.points[curve.points.length - 1].gain,
        }))
        .sort(
          (a, b) =>
            Math.max(b.full, b.curve.plannedGain) -
            Math.max(a.full, a.curve.plannedGain),
        ),
    [model],
  );
  if (!rows.length) return null;
  const limit = 10,
    shown = all ? rows : rows.slice(0, limit),
    max = Math.max(
      ...rows.map((r) => Math.max(r.full, r.curve.plannedGain)),
      1e-9,
    ),
    width = (value: number) => (Math.max(0, value) / max) * 100 + "%",
    enabled = rows.filter((r) => r.measure.enabled),
    best = [...enabled].sort(
      (a, b) => b.curve.plannedGain - a.curve.plannedGain,
    )[0],
    // 计划之外还能多拿最多的一项：加码的首选
    headroom = [...rows].sort(
      (a, b) => b.full - b.curve.plannedGain - (a.full - a.curve.plannedGain),
    )[0];
  return (
    <section className="rw-card" aria-label="各措施值多少">
      <div className="rw-card-head">
        <h2>各措施值多少：按计划做到的收益，和做到极限的收益</h2>
        <span className="rw-legend">
          <span className="rw-key is-mtbf" />
          组件级
          <span className="rw-key is-mttr" />
          系统级
          <span className="rw-key is-headroom" />
          做到极限还能多拿
        </span>
      </div>
      <p className="rw-lead">
        实心条是按计划参数做到的收益：有这项措施和没有它，系统可用度差多少。后面的浅色条是把主要参数做到理想极限还能多拿的部分。
        {best && (
          <>
            {" "}
            已启用的措施里“{best.measure.name}”最值钱，去掉它会损失{" "}
            <b>{points(best.curve.plannedGain)}</b>。
          </>
        )}
        {headroom && headroom.full - headroom.curve.plannedGain > 0.005 && (
          <>
            {" "}
            加码空间最大的是“{
              headroom.measure.name
            }”，主要参数做到极限还能再拿{" "}
            <b>{points(headroom.full - headroom.curve.plannedGain)}</b>。
          </>
        )}
      </p>
      <div
        className="rw-benefit"
        role="table"
        aria-label="各措施的计划收益与极限收益"
      >
        <div className="rw-benefit-row is-head" role="row">
          <span role="columnheader">措施</span>
          <span role="columnheader">主要参数：现状 → 计划</span>
          <span role="columnheader">系统可用度提升</span>
          <span role="columnheader" className="is-num">
            计划
          </span>
          <span role="columnheader" className="is-num">
            做到极限
          </span>
        </div>
        {shown.map(({ curve, measure, full }) => {
          const tone = layerTone(measure.category),
            state = measure.enabled
              ? "已启用"
              : measure.hold
                ? "暂不优化"
                : "候选";
          return (
            <div
              key={curve.id}
              className={"rw-benefit-row" + (measure.enabled ? "" : " is-off")}
              role="row"
            >
              <span role="rowheader" className="rw-benefit-name">
                <b>{curve.name}</b>
                <small>
                  {layerOf(measure.category) === "component"
                    ? "组件级"
                    : "系统级 · " + measureCategoryNames[measure.category]}
                  {" · "}
                  {state}
                </small>
              </span>
              <span role="cell" className="rw-benefit-param">
                {planText(measure, curve.points[0].value)}
                {measure.effects.length > 1 && (
                  <small> 等 {measure.effects.length} 项</small>
                )}
              </span>
              <span
                role="cell"
                className="rw-benefit-track"
                tabIndex={0}
                aria-label={`${curve.name}：计划 ${points(curve.plannedGain)}，做到极限 ${points(full)}`}
                {...tooltip.bind(
                  <>
                    <strong>{points(curve.plannedGain)}</strong>
                    <span>
                      {curve.name} · 按计划（
                      {measure.enabled ? "去掉它会损失" : "启用后可再提升"}）
                    </span>
                    <strong>{points(full)}</strong>
                    <span>
                      主要参数做到极限（
                      {valueText(
                        measure,
                        curve.points[curve.points.length - 1].value,
                      )}
                      ）
                    </span>
                    <strong>
                      {full > 1e-9 ? percent(curve.plannedGain / full, 0) : "—"}
                    </strong>
                    <span>计划已拿到极限收益的比例</span>
                  </>,
                )}
              >
                <i className="is-full" style={{ width: width(full) }} />
                <i
                  className={"is-plan is-" + tone}
                  style={{ width: width(curve.plannedGain) }}
                />
              </span>
              <span
                role="cell"
                className={
                  "is-num is-strong" + (curve.plannedGain < 0 ? " is-bad" : "")
                }
              >
                {points(curve.plannedGain)}
              </span>
              <span role="cell" className="is-num">
                {points(full)}
              </span>
            </div>
          );
        })}
      </div>
      {rows.length > limit && (
        <button className="rw-more" onClick={() => setAll(!all)}>
          <ChevronDown size={15} aria-hidden />
          {all
            ? `只显示前 ${limit} 项`
            : `显示全部 ${rows.length} 项（其余每项做到极限不超过 ${points(rows[limit].full)}）`}
        </button>
      )}
      <p className="rw-hint">
        按“计划收益和极限收益里较大的一个”从大到小排列。收益是在其余措施保持当前启用状态下算的：已启用的措施是去掉它会损失多少，候选和暂不优化的措施是加上它还能提升多少，所以各项不能直接相加（相加的结果见下面的组合收益）。“做到极限”只把主要参数（第一项）推到理想极限：故障率降到
        0、成功率或检出率到 100%、时间缩到
        0。想看某个参数取不同值各值多少，展开上面对应的措施卡片。
      </p>
      {tooltip.node}
    </section>
  );
}

/** 组合收益路径：扣除相互重叠后，按收益从大到小逐项叠加，画成瀑布。 */
type StageState = ReturnType<typeof assess>["system"];
type Segment = { layer: PathStage; from: StageState; to: StageState };
const reserveCut = (segment: Segment) =>
  segment.to.reserve < segment.from.reserve - 1e-9;
// 每一段动的是哪个量：组件级升 MTBF；系统级降 MTTR，方案里有容错组网时还减少备卡冗余；
// 只改检查点公共开销的措施单列一段
const stageLever = (segment: Segment) =>
  segment.layer === "component"
    ? "升 MTBF"
    : segment.layer === "overhead"
      ? "降检查点开销"
      : reserveCut(segment)
        ? "降 MTTR、减少备卡冗余"
        : "降 MTTR";
const stageChange = (segment: Segment) =>
  segment.layer === "component"
    ? `MTBF ${duration(segment.from.mtbfHours)} → ${duration(segment.to.mtbfHours)}`
    : segment.layer === "overhead"
      ? `检查点公共开销 ${percent(checkpointOverhead(segment.from))} → ${percent(checkpointOverhead(segment.to))}`
      : // 只写改进到多少：这一段的起点是组件级做完之后的值，不是现状
        `单次等效损失改进到 ${duration(segment.to.mttrHours)}` +
        (reserveCut(segment)
          ? `，备卡冗余 ${percent(segment.from.reserve)} → ${percent(segment.to.reserve)}`
          : "");

function PathSection() {
  const { model, analysis, update } = useWorkbench(),
    tooltip = useTooltip(),
    // 默认分两段：先组件级（升 MTBF），再系统级（降 MTTR、减少备卡冗余）；段内各项不分先后，平等分摊这一段的提升
    [order, setOrder] = useState<PathOrder>("equal");
  // 只排已启用的措施；提升不足 0.05 pp 的（如现状已具备、参数不改进的机制）不画，只在图下注明
  const graded = !!model.topology,
    groupOf = useCallback(
      (id: string): MeasureGroup => {
        const measure = model.measures.find((m) => m.id === id);
        return measure ? measureGroupOf(measure) : "other";
      },
      [model],
    );
  const path = useMemo(() => {
    const found = priorityPath(
      model,
      60,
      new Set(model.measures.filter((m) => m.enabled).map((m) => m.id)),
      order,
      true,
    );
    if (!graded || order !== "equal") return found;
    // 组网口径：系统级那一段里的措施按恢复方式排在一起（段内分摊值与先后无关，只是换个排列），累计值跟着重算
    const stageIndex = (id: string) => {
        const measure = model.measures.find((m) => m.id === id);
        return measure ? pathStages.indexOf(pathStageOf(measure)) : 1;
      },
      steps = [...found.steps].sort(
        (a, b) =>
          stageIndex(a.id) - stageIndex(b.id) ||
          measureGroups.indexOf(groupOf(a.id)) -
            measureGroups.indexOf(groupOf(b.id)) ||
          b.gain - a.gain,
      );
    let level = found.base;
    return {
      ...found,
      steps: steps.map((step) => ({
        ...step,
        availability: (level += step.gain),
      })),
    };
  }, [model, order, graded, groupOf]);
  // 每种恢复方式的措施合计提升多少（分摊值相加）
  const groupGain = useMemo(() => {
    const totals = new Map<MeasureGroup, { gain: number; count: number }>();
    for (const step of path.steps) {
      const key = groupOf(step.id),
        entry = totals.get(key) ?? { gain: 0, count: 0 };
      entry.gain += step.gain;
      entry.count++;
      totals.set(key, entry);
    }
    return totals;
  }, [path, groupOf]);
  // 两段各自的起止：按“组件级 → 系统级”累计，每段做完时的 MTBF、单次损失、备卡冗余和可用度
  // 每一步属于哪一段：只改检查点公共开销的措施单列“公共开销”一段
  const stageOf = useCallback(
    (step: { id: string; category: MeasureCategory }): PathStage => {
      const measure = model.measures.find((m) => m.id === step.id);
      return measure ? pathStageOf(measure) : layerOf(step.category);
    },
    [model],
  );
  const stages = useMemo(() => {
    const state = (ids: string[]) =>
      assess(model, applyMeasures(model, new Set(ids))).system;
    const base = state([]),
      done: string[] = [];
    let from = base;
    const segments = pathStages.map((layer) => {
      const ids = path.steps
        .filter((s) => stageOf(s) === layer)
        .map((s) => s.id);
      done.push(...ids);
      const to = ids.length ? state([...done]) : from,
        segment = { layer, count: ids.length, from, to };
      from = to;
      return segment;
    });
    return { base, all: from, segments: segments.filter((s) => s.count) };
  }, [model, path, stageOf]);
  const target = model.scenario.target,
    reached = path.reachedAt,
    count = path.steps.length;
  if (!count) return null;
  // 组网口径把系统级措施按恢复方式拆细了，单项提升小，门槛相应放低
  const shown = path.steps.filter(
      (s) =>
        Math.abs(s.gain) >= (graded ? NEGLIGIBLE_DROP / 10 : NEGLIGIBLE_DROP),
    ),
    hidden = path.steps.filter((s) => !shown.includes(s)),
    last = path.steps[count - 1],
    staged = order !== "gain",
    met = analysis.recommendation.kind === "met",
    // 按提升大小排时看前三步；分段时前三步只是组件级的，改看提升最大的三项
    top = staged
      ? [...path.steps].sort((a, b) => b.gain - a.gain).slice(0, 3)
      : path.steps.slice(0, Math.min(3, count)),
    topGain = top.reduce((sum, s) => sum + s.gain, 0),
    total = last.availability - path.base,
    measureOf = (id: string) => model.measures.find((m) => m.id === id);
  const adopt = (n: number) =>
    update((d) => {
      const chosen = new Set(path.steps.slice(0, n).map((s) => s.id));
      for (const measure of d.measures)
        measure.enabled = chosen.has(measure.id);
    });
  // 横轴不从 0 起：现状以下的那一大段对比较没有帮助，截掉后各步的增量才看得清
  // 现状已在 95% 以上时（如 1 万卡），整条路径只有一两个百分点：刻度改为每 1%，不然各步的柱子挤成一条线
  const lowest = Math.min(path.base, ...path.steps.map((s) => s.availability)),
    fine = lowest >= 0.95,
    axisMin = fine
      ? Math.floor((lowest - 0.005) * 100) / 100
      : Math.max(0, Math.floor((lowest - 0.05) * 10) / 10),
    at = (value: number) =>
      (Math.max(0, value - axisMin) / (1 - axisMin)) * 100 + "%",
    ticks = fine
      ? Array.from({ length: Math.round((1 - axisMin) * 100) + 1 }, (_, i) =>
          Number((axisMin + i * 0.01).toFixed(2)),
        )
      : Array.from({ length: Math.round((1 - axisMin) * 10) + 1 }, (_, i) =>
          Number((axisMin + i * 0.1).toFixed(1)),
        ).filter((_, i, all) => all.length <= 6 || i % 2 === 0),
    // 目标不是整数百分比时（98.5%）保留一位小数，不四舍五入成 99%
    targetLabel = percent(
      target,
      Math.abs(target * 100 - Math.round(target * 100)) < 1e-9 ? 0 : 1,
    );
  const track = (bars: ReactNode, props: object = {}) => (
    <span
      className="rw-path-track"
      role="cell"
      style={{ ["--rw-target" as string]: at(target) }}
      {...props}
    >
      {ticks.map((tick) => (
        <i key={tick} className="rw-path-grid" style={{ left: at(tick) }} />
      ))}
      <i className="rw-path-grid is-target" style={{ left: at(target) }} />
      {bars}
    </span>
  );
  return (
    <section className="rw-card" aria-label="组合收益路径">
      <div className="rw-card-head">
        <h2>
          组合收益：{stages.segments.length === 3 ? "三" : "两"}
          段各提升多少，每项措施占多少
        </h2>
        <div className="rw-tabs" role="tablist" aria-label="排列顺序">
          {(
            [
              ["equal", "先组件级，后系统级"],
              ["gain", "按提升大小"],
            ] as const
          ).map(([id, name]) => (
            <button
              key={id}
              role="tab"
              aria-selected={order === id}
              className={order === id ? "is-active" : ""}
              onClick={() => setOrder(id)}
            >
              {name}
            </button>
          ))}
        </div>
        {reached !== null && reached < count && (
          <button className="rw-button" onClick={() => adopt(reached)}>
            只启用前 {reached} 项
          </button>
        )}
      </div>
      {staged && (
        <p className="rw-lead">
          从现状 <b>{percent(stages.base.availability)}</b> 出发，分{" "}
          {stages.segments.length} 段做：
          {stages.segments.map((segment, index) => (
            <Fragment key={segment.layer}>
              {index > 0 && "；"}
              <b>{pathStageNames[segment.layer]}</b> {segment.count} 项，
              {stageChange(segment)}，可用度{" "}
              <b>
                {points(segment.to.availability - segment.from.availability)}
              </b>{" "}
              到 <b>{percent(segment.to.availability)}</b>
            </Fragment>
          ))}
          。
        </p>
      )}
      {staged ? (
        <p className="rw-lead">
          每一段内各项措施不分先后：这一段的提升在段内各项之间平等分摊（对所有先后顺序取平均），各项相加等于这一段的提升；先做的一段算在现状上，所以这里的数和结论表里不分先后的“贡献”不同；
          {stages.segments.length === 3
            ? "后一段在前面各段全部做完的基础上算"
            : "系统级在组件级全部做完的基础上算"}
          。占比最大的 {top.length} 项（{top.map((s) => s.name).join("、")}
          ）合计 <b>{points(topGain)}</b>，占全部提升的{" "}
          {percent(topGain / Math.max(total, 1e-9), 0)}。全部做完到{" "}
          <b>{percent(last.availability)}</b>
          {met ? (
            "，达到目标。"
          ) : (
            <>
              ，距目标 {percent(target)} 还差{" "}
              <b>{((target - last.availability) * 100).toFixed(2)} pp</b>
              ，差的部分见页面顶部的建议。
            </>
          )}
          {graded && (
            <>
              {" "}
              系统级措施按恢复方式分开看：
              {systemGroups
                .filter((key) => groupGain.has(key))
                .map((key, index) => (
                  <Fragment key={key}>
                    {index > 0 && "，"}
                    {measureGroupNames[key]}{" "}
                    <b>{points(groupGain.get(key)!.gain)}</b>
                  </Fragment>
                ))}
              。
            </>
          )}
        </p>
      ) : (
        <p className="rw-lead">
          从现状 {percent(path.base)}{" "}
          出发，每一步加入“在已选措施基础上提升最大”的一项。前 {top.length} 项（
          {top.map((s) => s.name).join("、")}）合计 <b>{points(topGain)}</b>
          ，占这组措施全部提升的 {percent(topGain / Math.max(total, 1e-9), 0)}。
          {reached === null ? (
            <>
              {" "}
              全部做完到 <b>{percent(last.availability)}</b>
              ，距目标 {percent(target)} 还差{" "}
              <b>{((target - last.availability) * 100).toFixed(2)} pp</b>
              ，差的部分见页面顶部的建议（先调参数，不够再加措施）。
            </>
          ) : (
            <>
              {" "}
              做到第 <b>{reached}</b> 项达标（
              {percent(path.steps[reached - 1].availability)}），全部做完到{" "}
              <b>{percent(last.availability)}</b>。
            </>
          )}
        </p>
      )}
      <div
        className="rw-path"
        role="table"
        aria-label="逐项叠加措施后的系统可用度"
      >
        <div className="rw-path-row is-head" role="row">
          <span role="columnheader" className="is-num">
            {staged ? "序号" : "顺序"}
          </span>
          <span role="columnheader">措施</span>
          <span className="rw-path-track is-axis" role="columnheader">
            {ticks.map((tick) => (
              <i
                key={tick}
                style={{
                  left: at(tick),
                  // 紧挨目标线左边的刻度让位给“目标”标签
                  visibility:
                    tick < target &&
                    target - tick < (fine ? 0.2 : 0.12) * (1 - axisMin)
                      ? "hidden"
                      : undefined,
                }}
              >
                {percent(tick, 0)}
              </i>
            ))}
            <i className="is-target" style={{ left: at(target) }}>
              目标 {targetLabel}
            </i>
          </span>
          <span role="columnheader" className="is-num">
            {staged ? "段内分摊" : "这一步"}
          </span>
          <span role="columnheader" className="is-num">
            累计可用度
          </span>
        </div>
        <div className="rw-path-row is-base" role="row">
          <span role="cell" className="is-num">
            0
          </span>
          <span role="rowheader" className="rw-path-name">
            <b>现状</b>
            <small>
              不做任何措施
              {axisMin > 0 &&
                `；横轴从 ${percent(axisMin, 0)} 起，柱子左端已截断`}
            </small>
          </span>
          {track(
            <i
              className={"rw-path-bar is-base" + (axisMin > 0 ? " is-cut" : "")}
              style={{ left: 0, width: at(path.base) }}
            />,
          )}
          <span role="cell" className="is-num" />
          <span role="cell" className="is-num is-strong">
            {percent(path.base)}
          </span>
        </div>
        {path.steps.map((step, index) => {
          const position = shown.indexOf(step);
          if (position < 0) return null;
          const before = step.availability - step.gain,
            after = reached !== null && index >= reached,
            measure = measureOf(step.id);
          // 分段时，在每一段的第一项前面加一行小计
          const layer = stageOf(step),
            group = groupOf(step.id),
            opens =
              staged &&
              (position === 0 || stageOf(shown[position - 1]) !== layer),
            // 组网口径：系统级那一段里，每种恢复方式的第一项前面加一行小计
            groupOpens =
              graded &&
              order === "equal" &&
              layer === "system" &&
              (opens || groupOf(shown[position - 1].id) !== group),
            segmentIndex = stages.segments.findIndex((s) => s.layer === layer),
            segment = stages.segments[segmentIndex];
          return (
            <Fragment key={step.id}>
              {opens && segment && (
                <div className="rw-path-row is-stage" role="row">
                  <span role="cell">
                    <b>
                      第{"一二三"[segmentIndex]}段 · {pathStageNames[layer]}（
                      {stageLever(segment)}）
                    </b>
                    　{stageChange(segment)}，可用度{" "}
                    {percent(segment.from.availability)} →{" "}
                    {percent(segment.to.availability)}（
                    {points(
                      segment.to.availability - segment.from.availability,
                    )}
                    ）
                  </span>
                </div>
              )}
              {groupOpens && (
                <div className="rw-path-row is-stage is-group" role="row">
                  <span role="cell">
                    <b>{measureGroupNames[group]}</b>
                    {"　"}
                    {groupGain.get(group)!.count} 项，合计{" "}
                    {points(groupGain.get(group)!.gain)}
                  </span>
                </div>
              )}
              <div
                className={"rw-path-row" + (after ? " is-after" : "")}
                role="row"
              >
                <span role="cell" className="is-num">
                  {position + 1}
                </span>
                <span role="rowheader" className="rw-path-name">
                  <b>{step.name}</b>
                  <small>
                    {layer === "component"
                      ? "组件级"
                      : layer === "overhead"
                        ? "公共开销 · " + measureCategoryNames[step.category]
                        : graded
                          ? "系统级 · " + measureGroupNames[group]
                          : "系统级 · " + measureCategoryNames[step.category]}
                    {measure && " · " + scopeText(model, measure)}
                  </small>
                </span>
                {track(
                  <i
                    className={"rw-path-bar is-" + layerTone(step.category)}
                    style={{
                      left: at(Math.min(before, step.availability)),
                      width: `max(3px, ${(Math.abs(step.gain) / (1 - axisMin)) * 100}%)`,
                    }}
                  />,
                  {
                    tabIndex: 0,
                    "aria-label": `${step.name}：${percent(before)} 到 ${percent(step.availability)}`,
                    ...tooltip.bind(
                      <>
                        <strong>{points(step.gain)}</strong>
                        <span>
                          {step.name} ·{" "}
                          {staged
                            ? "在这一段里分摊到的提升"
                            : `排在第 ${position + 1} 步的提升`}
                        </span>
                        <strong>
                          {percent(before)} → {percent(step.availability)}
                        </strong>
                        <span>累计可用度</span>
                      </>,
                    ),
                  },
                )}
                <span role="cell" className="is-num is-strong">
                  {points(step.gain)}
                </span>
                <span role="cell" className="is-num">
                  {percent(step.availability)}
                  {reached === index + 1 && (
                    <>
                      {" "}
                      <Status tone="good">达标</Status>
                    </>
                  )}
                </span>
              </div>
            </Fragment>
          );
        })}
      </div>
      {hidden.length > 0 && (
        <p className="rw-hint">
          提升不足 0.05 pp 的 {hidden.length} 项不在图里：
          {hidden.map((s) => s.name).join("、")}。
        </p>
      )}
      {model.measures.some((m) => !m.enabled) && (
        <p className="rw-hint">
          没启用的措施不在这里
          {path.held.length > 0 &&
            "（其中标为“暂不优化”的：" +
              path.held
                .map(
                  (id) => model.measures.find((m) => m.id === id)?.name ?? id,
                )
                .join("、") +
              "）"}
          ；它们各自值多少见页面最后折叠的“各措施和恢复链各环节值多少”。
        </p>
      )}
      {tooltip.node}
    </section>
  );
}

/**
 * 恢复链各环节值多少：机制落在链上的某一环，它的价值取决于有多少故障走到这里、成功后能省多少。
 * 每个环节给出价值（去掉它系统可用度掉多少）、成功率和耗时的盈亏平衡点，以及是否属于结构性负收益。
 */
function StageValueSection() {
  const { model } = useWorkbench(),
    [view, setView] = useState<"design" | "baseline">("design");
  const stages = useMemo(
    () => ({
      design: systemStageValues(model),
      baseline: systemStageValues(model, applyMeasures(model, new Set())),
    }),
    [model],
  );
  const rows = stages[view];
  if (!stages.design.length && !stages.baseline.length) return null;
  // 落在这一环上的措施：改这一级成功率、耗时的措施
  const onStage = (level: string) =>
      model.measures.filter((m) =>
        m.effects.some((e) => e.param.startsWith(level + ".")),
      ),
    losing = rows.filter((r) => r.value < -1e-9 && !r.structural),
    structural = rows.filter((r) => r.structural),
    best = [...rows].sort((a, b) => b.value - a.value)[0];
  return (
    <section className="rw-card" aria-label="恢复链各环节的价值">
      <div className="rw-card-head">
        <h2>恢复链各环节值多少：机制落在哪一环，做到多少才划算</h2>
        <div
          className="rw-tabs"
          role="tablist"
          aria-label="环节价值按哪个状态算"
        >
          {(
            [
              ["design", "设计后"],
              ["baseline", "现状"],
            ] as const
          ).map(([id, name]) => (
            <button
              key={id}
              role="tab"
              aria-selected={view === id}
              className={view === id ? "is-active" : ""}
              onClick={() => setView(id)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <p className="rw-lead">
        一个环节的价值 = 到达概率 × [成功率 × (成功所避免的后续时间 − 成功耗时)
        − 失败率 ×
        失败耗时]，所以同一个机制的价值会随上下游变化。失败不耗时的环节，只要成功耗时短于它避免的后续时间，任何成功率都不亏，成功率越高拿得越多。
        {best && best.value > 0 && (
          <>
            {" "}
            {view === "design" ? "设计后" : "现状"}最值钱的是“{best.name}
            ”，去掉它系统可用度掉 <b>{points(-best.value).replace("−", "")}</b>
            。
          </>
        )}
        {losing.length > 0 && (
          <>
            {" "}
            <b>{losing.map((r) => `“${r.name}”`).join("、")}</b>
            的成功率低于平衡点，先试它反而更慢。
          </>
        )}
        {structural.length > 0 && (
          <>
            {" "}
            <b>{structural.map((r) => `“${r.name}”`).join("、")}</b>
            成功后仍要走后面的环节，按现在的参数做到 100% 也不省时间。
          </>
        )}
      </p>
      {rows.length === 0 ? (
        <p className="rw-empty">
          这个状态下恢复链只有兜底的一级，没有可比较的环节。
        </p>
      ) : (
        <div className="rw-table-wrap">
          <table className="rw-table">
            <thead>
              <tr>
                <th>环节</th>
                <th>落在这一环的措施</th>
                <th className="is-num">走到这里的故障</th>
                <th>现在的参数</th>
                <th className="is-num">这一环的价值</th>
                <th>盈亏平衡点</th>
                <th>判断</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const measures = onStage(row.level),
                  on = measures.filter((m) => m.enabled),
                  off = measures.length - on.length,
                  margin =
                    row.success !== null && row.breakevenSuccess !== null
                      ? row.success - row.breakevenSuccess
                      : null;
                return (
                  <tr key={row.level}>
                    <td>
                      <b>{row.name}</b>
                    </td>
                    <td className="rw-cell-wrap">
                      {on.length ? on.map((m) => m.name).join("、") : "—"}
                      {off > 0 && (
                        <small className="rw-muted">　另有候选 {off} 项</small>
                      )}
                    </td>
                    <td className="is-num">{percent(row.reach, 1)}</td>
                    <td>
                      {row.success === null
                        ? "各故障模式不同"
                        : `成功率 ${percent(row.success, 0)}` +
                          (row.hours === null
                            ? ""
                            : `，${duration(row.hours)}`)}
                    </td>
                    <td
                      className={
                        "is-num is-strong" +
                        (row.value < 0 ? " rw-warn-text" : "")
                      }
                      title={`去掉这一环后系统可用度 ${percent(row.availabilityWithout)}`}
                    >
                      {points(row.value)}
                    </td>
                    <td className="rw-cell-wrap">
                      {row.structural ? (
                        "没有平衡点"
                      ) : row.breakevenSuccess === null ? (
                        "按现在的耗时，成功率 100% 也不够"
                      ) : (
                        <>
                          {row.breakevenSuccess <= 1e-9
                            ? "失败不耗时，能成功就不亏"
                            : `成功率 ≥ ${percent(row.breakevenSuccess, 0)}`}
                          {row.breakevenTimeFactor !== null &&
                            Number.isFinite(row.breakevenTimeFactor) && (
                              <small className="rw-focus-min">
                                或耗时 ≤{" "}
                                {row.hours === null
                                  ? `现在的 ${row.breakevenTimeFactor.toFixed(2)} 倍`
                                  : duration(
                                      row.hours * row.breakevenTimeFactor,
                                    )}
                              </small>
                            )}
                        </>
                      )}
                    </td>
                    <td>
                      {row.structural ? (
                        <Status tone="warn">成功后不省时间</Status>
                      ) : row.value < -1e-9 ? (
                        <Status tone="bad">低于平衡点</Status>
                      ) : (
                        <Status tone="good">
                          划算
                          {margin !== null &&
                            (row.breakevenSuccess ?? 0) > 1e-9 &&
                            `，成功率余量 ${(margin * 100).toFixed(0)} 个点`}
                        </Status>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="rw-hint">
        “这一环的价值”是把所有故障模式的这一级同时去掉后，系统可用度掉多少；负数表示去掉它反而更高。“盈亏平衡点”是其余不变时，这一级的成功率至少做到多少（或耗时最多多长）才不亏，可直接作为落在这一环上的机制的指标下限。“成功后不省时间”说明这一级成功之后仍要走后面的环节：它的价值只能来自让后面的环节更快或更可靠，需要在恢复阶梯里给后一级填“接力参数”才能体现。兜底的最后一级不参与比较；单个故障模式的环节价值见第
        2 步的恢复链。
      </p>
    </section>
  );
}

/**
 * Shapley 深入一层：把分摊贡献按层和环节类别汇总，并给出措施两两之间的相互作用——
 * 哪些省的是同一段损失（重叠），哪些要靠对方才显出作用（互补）。
 */
function InteractionSection() {
  const { model, analysis } = useWorkbench(),
    tooltip = useTooltip();
  const enabled = model.measures.filter((m) => m.enabled);
  const interactions = useMemo(() => shapleyInteractions(model), [model]);
  if (enabled.length < 2) return null;
  const share = new Map(
      analysis.contributions.items.map((c) => [c.id, c.shapley] as const),
    ),
    nameOf = (id: string) =>
      model.measures.find((m) => m.id === id)?.name ?? id,
    total =
      analysis.design.system.availability -
      analysis.baseline.system.availability,
    groups = (
      [
        ["prevent", "降低失效率（组件级）"],
        ["detect", "检测"],
        ["recover", "恢复"],
        ["contain", "隔离与弹性"],
        ["checkpoint", "检查点"],
        ["tolerate", "备卡冗余"],
      ] as const
    )
      .map(([category, name]) => {
        const items = enabled.filter((m) => m.category === category);
        return {
          category,
          name,
          count: items.length,
          value: items.reduce((sum, m) => sum + (share.get(m.id) ?? 0), 0),
        };
      })
      .filter((g) => g.count > 0),
    groupMax = Math.max(...groups.map((g) => Math.abs(g.value)), 1e-9),
    pairs = interactions.pairs.filter((p) => Math.abs(p.value) >= 0.002),
    shown = pairs.slice(0, 8),
    pairMax = Math.max(...shown.map((p) => Math.abs(p.value)), 1e-9),
    overlap = pairs.filter((p) => p.value < 0),
    synergy = pairs.filter((p) => p.value > 0),
    // 单项收益之和与实际合计的差，就是相互作用的净效果
    standaloneSum = analysis.contributions.items
      .filter((c) => c.enabled)
      .reduce((sum, c) => sum + c.standalone, 0),
    // 可用度上是负收益的措施：看它换来了什么。把中断换成降级运行的措施（换路重传、降 lane 这类）
    // 让中断变少、MTBF 变长，代价是降级期间的性能损失——这是取舍，不是白做。
    negativeRole = (id: string): { tone: Tone; text: string; note: string } => {
      const ids = new Set(enabled.map((m) => m.id)),
        withIt = assess(model, applyMeasures(model, ids)).system;
      ids.delete(id);
      const withoutIt = assess(model, applyMeasures(model, ids)).system;
      return withIt.mtbfHours > withoutIt.mtbfHours * 1.05
        ? {
            tone: "warn",
            text: "换中断次数",
            note: `其余措施都在时，它让可用度略低，但中断间隔（MTBF）从 ${duration(withoutIt.mtbfHours)} 拉长到 ${duration(withIt.mtbfHours)}：它把中断换成了降级运行，降级期间的性能损失比一次恢复的停顿还多。要不要做，看更看重可用度还是少中断`,
          }
        : {
            tone: "bad",
            text: "负收益",
            note: "其余措施都在时，加上它系统可用度反而更低",
          };
    },
    // 每项措施的定位：单独做、分摊、最后加三个数放在一起看，它是独立的、被别人削弱的，还是靠别人放大的
    roles = analysis.contributions.items
      .filter((c) => c.enabled)
      .sort((a, b) => b.shapley - a.shapley)
      .map((c) => {
        const partner = interactions.pairs.find(
            (p) => (p.a === c.id || p.b === c.id) && Math.abs(p.value) >= 0.002,
          ),
          other = partner
            ? nameOf(partner.a === c.id ? partner.b : partner.a)
            : null,
          role: { tone: Tone; text: string; note: string } =
            c.marginal < -1e-4
              ? negativeRole(c.id)
              : c.marginal < c.standalone * 0.6 - 1e-4
                ? {
                    tone: "warn",
                    text: "被重叠削弱",
                    note: other
                      ? `和“${other}”省的是同一段损失，后做的那项收益打折`
                      : "和其余措施省的是同一段损失",
                  }
                : c.marginal > c.standalone * 1.2 + 1e-3
                  ? {
                      tone: "good",
                      text: "靠配合放大",
                      note: other
                        ? `有“${other}”在，它才更有用`
                        : "其余措施在时它更有用",
                    }
                  : {
                      tone: "idle",
                      text: "基本独立",
                      note: "先做后做收益差不多",
                    };
        return { ...c, partner, other, role };
      });
  return (
    <section className="rw-card" aria-label="贡献与相互作用">
      <div className="rw-card-head">
        <h2>贡献与相互作用：谁贡献多少，谁和谁重叠</h2>
        <span className="rw-legend">
          <span className="rw-key is-overlap" />
          重叠（省的是同一段损失）
          <span className="rw-key is-synergy" />
          互补（一项让另一项更有用）
        </span>
      </div>
      <p className="rw-lead">
        {enabled.length} 项措施单独做的收益相加是 <b>{points(standaloneSum)}</b>
        ，放在一起实际只有 <b>{points(total)}</b>
        ，差的 {points(total - standaloneSum)} 来自措施之间的相互作用。
        {overlap[0] && (
          <>
            {" "}
            重叠最大的是“{nameOf(overlap[0].a)}”和“{nameOf(overlap[0].b)}”（
            {points(overlap[0].value)}
            ）：两者省的是同一批故障的损失，只做其中一项时各自的收益都更大。
          </>
        )}
        {synergy[0] && (
          <>
            {" "}
            互补最强的是“{nameOf(synergy[0].a)}”和“{nameOf(synergy[0].b)}”（
            {points(synergy[0].value)}）。
          </>
        )}
      </p>
      <div className="rw-grid is-half rw-interact">
        <div>
          <h3 className="rw-subhead">
            分摊贡献按环节汇总<small>各项之和等于总提升 {points(total)}</small>
          </h3>
          <ul className="rw-groupbars">
            {groups.map((g) => (
              <li key={g.category}>
                <span>
                  {g.name}
                  <small> {g.count} 项</small>
                </span>
                <span className="rw-groupbar">
                  <i
                    className={"is-" + layerTone(g.category)}
                    style={{
                      width: (Math.abs(g.value) / groupMax) * 100 + "%",
                    }}
                  />
                </span>
                <em className={g.value < 0 ? "rw-warn-text" : ""}>
                  {points(g.value)}
                </em>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="rw-subhead">
            两两相互作用
            <small>Shapley 交互指数，绝对值最大的 {shown.length} 对</small>
          </h3>
          {!interactions.exact ? (
            <p className="rw-empty">
              已启用的措施超过精确枚举的上限，不计算两两相互作用。
            </p>
          ) : shown.length === 0 ? (
            <p className="rw-empty">这组措施之间几乎没有相互作用。</p>
          ) : (
            <ul className="rw-pairs">
              {shown.map((pair) => (
                <li
                  key={pair.a + pair.b}
                  tabIndex={0}
                  {...tooltip.bind(
                    <>
                      <strong>{points(pair.value)}</strong>
                      <span>
                        {nameOf(pair.a)} × {nameOf(pair.b)}：
                        {pair.value < 0
                          ? "重叠，两项都做时合计收益比各自之和少"
                          : "互补，两项都做时合计收益比各自之和多"}
                      </span>
                    </>,
                  )}
                >
                  <span className="rw-pair-name">
                    {nameOf(pair.a)} × {nameOf(pair.b)}
                  </span>
                  <span className="rw-pairbar">
                    <i
                      className={pair.value < 0 ? "is-overlap" : "is-synergy"}
                      style={{
                        width: (Math.abs(pair.value) / pairMax) * 50 + "%",
                        [pair.value < 0 ? "right" : "left"]: "50%",
                      }}
                    />
                  </span>
                  <em>{points(pair.value)}</em>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <h3 className="rw-subhead">
        每项措施的定位<small>单独做、分摊、最后加放在一起看</small>
      </h3>
      <div className="rw-table-wrap">
        <table className="rw-table is-compact" aria-label="每项措施的定位">
          <thead>
            <tr>
              <th>措施</th>
              <th className="is-num">单独做</th>
              <th className="is-num">Shapley 分摊</th>
              <th className="is-num">最后加（去掉它的损失）</th>
              <th>相互作用最大的对象</th>
              <th>定位</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((r) => (
              <tr key={r.id}>
                <th scope="row">{r.name}</th>
                <td className="is-num">{points(r.standalone)}</td>
                <td className="is-num">
                  <b>{points(r.shapley)}</b>
                </td>
                <td className="is-num">{points(r.marginal)}</td>
                <td>
                  {r.partner && r.other
                    ? `${r.other}（${r.partner.value < 0 ? "重叠" : "互补"} ${points(r.partner.value)}）`
                    : "—"}
                </td>
                <td>
                  <Status tone={r.role.tone}>{r.role.text}</Status>
                  <small className="rw-role-note">{r.role.note}</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="rw-hint">
        Shapley
        值把总提升按所有先后顺序的平均边际收益分给每项措施，各项之和等于总提升，可以按层、按环节相加。“单独做”是只上这一项，“最后加”是其余都在时再加它：最后加远小于单独做，说明它被重叠削弱，资源紧时可以后做；最后加大于单独做，说明它靠别的措施放大，要一起做；最后加为负，说明在这组措施里它是负收益，原因见“恢复链各环节的价值”。两两相互作用用
        Shapley
        交互指数：两项放在一起，比各自单独的边际贡献之和多或少多少，对其余措施的各种组合取平均。负值说明两项是替代关系，资源有限时可以只重点做一项；正值说明两项要一起做才划算。
      </p>
      {tooltip.node}
    </section>
  );
}

const sweetText: Record<SweetSpot["position"], { tone: Tone; text: string }> = {
  unreachable: { tone: "bad", text: "做到极限也不够" },
  short: { tone: "bad", text: "低于达标线" },
  thin: { tone: "warn", text: "达标，余量不足" },
  sweet: { tone: "good", text: "在甜点上" },
  ample: { tone: "good", text: "高于甜点，可放宽" },
};

/**
 * 设计甜点：稳健目标 = 目标 + 窗口余量；每个参数的达标线、甜点和计划各在哪里，
 * 方案整体还能打几折，以及没到甜点时还要补什么。
 */
/** 稳健余量是哪来的，一句话。 */
const marginSourceText = (robust: RobustMargin) => {
  const pp = (value: number) => points(value).replace("+", "");
  if (robust.source === "custom") return "手动设定";
  const found = [
    robust.window !== undefined && `窗口波动需要 ${pp(robust.window)}`,
    robust.inputs !== undefined && `输入不确定性需要 ${pp(robust.inputs)}`,
  ].filter(Boolean);
  return robust.source === "default"
    ? `允许损失的 20%、不超过 1 pp` +
        (found.length
          ? `；仿真显示${found.join("、")}，都在其内`
          : "；还没有仿真结果")
    : robust.source === "window"
      ? "取自仿真：窗口波动需要这么多"
      : "取自仿真：输入不确定性需要这么多";
};
/** 全页统一的稳健余量：“哪些必须做”和“设计甜点”用同一个。 */
function useRobustMargin() {
  const { model, verification, stale } = useWorkbench();
  return useMemo(
    () => robustMarginOf(model, stale ? null : verification),
    [model, verification, stale],
  );
}

function SweetSection() {
  const { model, analysis, update } = useWorkbench(),
    robust = useRobustMargin(),
    custom = robust.source === "custom",
    margin = robust.margin;
  const result = useMemo(
    () => ({
      spots: sweetSpots(model, margin),
      joint: jointSweet(model, margin),
    }),
    [model, margin],
  );
  // 怎么走到甜点：没到就补措施、加码参数；高出就去掉、放宽
  const [stretch, setStretch] = useState(0.5),
    route = useMemo(
      () => sweetRoute(model, margin, { stretch }),
      [model, margin, stretch],
    );
  // 路线只盯可用度；走完之后中断间隔变成多少，一并给出来
  const routeMtbf = useMemo(() => {
    if (!route.moves.length) return null;
    const next = { ...model, measures: route.measures };
    return {
      from: analysis.design.system.mtbfHours,
      to: assess(next, applyMeasures(next)).system.mtbfHours,
    };
  }, [model, route, analysis]);
  const { spots, joint } = result;
  if (!spots.length) return null;
  const target = joint.target,
    design = analysis.design.system.availability,
    text = (spot: SweetSpot, value: number) =>
      spot.op === "reduce"
        ? "降低 " + ratio(value)
        : spot.op === "subtract"
          ? "减少 " + formatParam(spot.param, value)
          : isRatio(spot.param)
            ? ratio(value)
            : formatParam(spot.param, value),
    moveText = moveValueText,
    kinds: Record<SweetMove["kind"], string> = {
      add: "启用",
      release: "纳入设计",
      tighten: "加码",
      remove: "去掉",
      relax: "放宽",
    },
    count = (kind: SweetMove["kind"]) =>
      route.moves.filter((m) => m.kind === kind).length,
    // 逐步累计的系统可用度
    running = route.moves.reduce<number[]>(
      (list, m) => [...list, (list[list.length - 1] ?? route.from) + m.gain],
      [],
    ),
    summary = [
      count("add") && `启用 ${count("add")} 项措施`,
      count("release") && `把 ${count("release")} 项暂不优化的措施纳入设计`,
      count("tighten") && `${count("tighten")} 个参数在计划值上加码`,
      count("remove") && `去掉 ${count("remove")} 项措施`,
      count("relax") && `放宽 ${count("relax")} 个参数`,
    ]
      .filter(Boolean)
      .join("，"),
    adopt = () =>
      update((d) => {
        for (const measure of d.measures) {
          const next = route.measures.find((m) => m.id === measure.id);
          if (!next) continue;
          measure.enabled = next.enabled;
          measure.hold = next.hold;
          next.effects.forEach((effect, i) => {
            measure.effects[i].value = effect.value;
          });
        }
      });
  return (
    <section className="rw-card" aria-label="设计甜点">
      <div className="rw-card-head">
        <h2>设计甜点：每个参数做到哪里合适</h2>
        <label className="rw-inline-field">
          <span>
            稳健余量
            <small>{marginSourceText(robust)}</small>
          </span>
          <NumberField
            label="稳健余量（百分点）"
            value={margin}
            factor={100}
            min={0}
            max={0.2}
            digits={2}
            suffix="pp"
            width={110}
            onCommit={(value) =>
              update((d) => void (d.scenario.robustMargin = value))
            }
          />
          {custom && (
            <button
              className="rw-link"
              onClick={() => update((d) => void delete d.scenario.robustMargin)}
            >
              恢复默认
            </button>
          )}
        </label>
      </div>
      <p className="rw-lead">
        均值刚好达标时，会有相当一部分周因为波动而不达标。<b>稳健目标</b> = 目标{" "}
        {percent(target)} + 余量 {points(margin).replace("+", "")} ={" "}
        <b>{percent(joint.robust)}</b>
        ；甜点就是刚好做到稳健目标的位置：低于它不稳，高出很多则是过度设计。
        当前方案 <b>{percent(design)}</b>，
        {design < target
          ? `还没有达到目标，差 ${((target - design) * 100).toFixed(2)} pp。`
          : design < joint.robust
            ? `达到了目标，但离稳健目标还差 ${((joint.robust - design) * 100).toFixed(2)} pp。`
            : `已高于稳健目标 ${((design - joint.robust) * 100).toFixed(2)} pp。`}
        {joint.floor !== null && joint.floor > 0 && (
          <>
            {" "}
            全部措施的效果同时兑现到 <b>{percent(joint.floor, 1)}</b> 才达标
            {joint.sweet !== null && joint.sweet > 0
              ? `，兑现到 ${percent(joint.sweet, 1)} 达到稳健目标。`
              : "。"}
          </>
        )}
      </p>
      <div className="rw-route" role="group" aria-label="走到甜点的路线">
        <div className="rw-route-head">
          <h3 className="rw-subhead">
            {route.direction === "up"
              ? "怎么走到甜点"
              : route.direction === "down"
                ? "余量可以怎么收回"
                : "已经在甜点上"}
            <small>
              {route.direction === "up"
                ? "先只加码已启用措施的参数，不够再补措施，走到稳健目标就停"
                : route.direction === "down"
                  ? "先去掉证据最弱的，再放宽损失最小的参数"
                  : "不需要调整"}
            </small>
          </h3>
          {route.direction === "up" && (
            <label className="rw-inline-field">
              <span>
                参数加码上限
                <small>
                  计划值到理想极限之间最多再走多少；措施里写了“最多做到”的按它来
                </small>
              </span>
              <select
                aria-label="参数加码上限"
                value={stretch}
                onChange={(event) => setStretch(Number(event.target.value))}
              >
                <option value={0}>不加码，只用计划值</option>
                <option value={0.25}>再走 25%</option>
                <option value={0.5}>再走一半</option>
                <option value={0.8}>再走 80%</option>
                <option value={1}>到理想极限</option>
              </select>
            </label>
          )}
        </div>
        {route.direction !== "hold" && (
          <p className={"rw-alert " + (route.reached ? "is-info" : "is-warn")}>
            {route.direction === "up" ? (
              route.reached ? (
                <>
                  从 <b>{percent(route.from)}</b> 走到{" "}
                  <b>{percent(route.availability)}</b>：{summary}
                  {route.moves.every((m) => m.kind === "tighten") &&
                    "，不用再加机制"}
                  。
                  {route.usesHeld &&
                    " 不动“暂不优化”的措施到不了稳健目标，路线里把它纳入了设计。"}
                </>
              ) : (
                <>
                  按这个加码上限，{summary || "没有可做的动作"}，最高只到{" "}
                  <b>{percent(route.availability)}</b>，离稳健目标还差{" "}
                  <b>
                    {((route.robust - route.availability) * 100).toFixed(2)} pp
                  </b>
                  ：要放开加码上限，或者往措施库里补新的机制。
                </>
              )
            ) : (
              <>
                当前方案比稳健目标高{" "}
                {((route.from - route.robust) * 100).toFixed(2)} pp。
                {route.moves.length ? (
                  <>
                    {summary}之后仍有 <b>{percent(route.availability)}</b>
                    ，不低于稳健目标。
                    {routeMtbf &&
                      Math.abs(routeMtbf.to / routeMtbf.from - 1) > 0.05 && (
                        <>
                          {" "}
                          这条路线只看可用度：照此收回，中断间隔会从{" "}
                          {duration(routeMtbf.from)}
                          {routeMtbf.to < routeMtbf.from ? "缩短" : "变"}到{" "}
                          <b>{duration(routeMtbf.to)}</b>
                          ，对中断次数另有要求时不能照搬。
                        </>
                      )}
                  </>
                ) : (
                  "余量不大，没有可以整项去掉或明显放宽的参数。"
                )}
              </>
            )}
          </p>
        )}
        {route.moves.length > 0 && (
          <>
            <div className="rw-table-wrap">
              <table className="rw-table is-compact" aria-label="甜点路线">
                <thead>
                  <tr>
                    <th>步骤</th>
                    <th>动作</th>
                    <th>措施 · 参数</th>
                    <th>取值</th>
                    <th className="is-num">可用度变化</th>
                    <th className="is-num">累计</th>
                  </tr>
                </thead>
                <tbody>
                  {route.moves.map((move, i) => (
                    <tr key={move.kind + move.id + (move.effectIndex ?? "")}>
                      <td>{i + 1}</td>
                      <td>
                        <span className={"rw-move is-" + move.kind}>
                          {kinds[move.kind]}
                        </span>
                      </td>
                      <th scope="row">
                        {move.name}
                        {move.param && (
                          <small> · {measureParamNames[move.param]}</small>
                        )}
                      </th>
                      <td>
                        {move.param && move.from !== undefined
                          ? `${moveText(move, move.from)} → ${moveText(move, move.to!)}`
                          : move.kind === "release"
                            ? "解除“暂不优化”，按计划值启用"
                            : move.kind === "add"
                              ? "按计划值启用"
                              : "不做"}
                      </td>
                      <td className="is-num">
                        {points(move.gain)}
                        {move.kind === "remove" &&
                          move.gain > NEGLIGIBLE_DROP && (
                            <small className="rw-focus-min">
                              它把中断换成降级运行，去掉后可用度略高、中断更多
                            </small>
                          )}
                      </td>
                      <td className="is-num">{percent(running[i])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="rw-route-foot">
              <button className="rw-button" onClick={adopt}>
                按这条路线调整方案
              </button>
              <span className="rw-hint">
                {route.direction === "up"
                  ? "加码后的取值超出了原计划，采纳前要确认技术上做得到；每个参数“往极限再走 10%”被当作同样的一步，没有计入实现成本，这是一条可行路线，不是唯一解。"
                  : "去掉和放宽省下的是投入，换来的是余量刚好用完；先去掉的是证据最弱的措施，可以按实际成本换成别的组合。"}
              </span>
            </div>
          </>
        )}
      </div>
      <div
        className="rw-sweet"
        role="table"
        aria-label="各参数的达标线、甜点与计划"
      >
        <div className="rw-sweet-row is-head" role="row">
          <span role="columnheader">措施 · 主要参数</span>
          <span role="columnheader">
            现状 → 理想极限
            <small>　红：不达标　黄：达标但余量不足　绿：稳健</small>
          </span>
          <span role="columnheader">达标线</span>
          <span role="columnheader">甜点</span>
          <span role="columnheader">计划</span>
          <span role="columnheader">判断</span>
          <span role="columnheader" className="is-num">
            再加码 10%
          </span>
        </div>
        {spots.map((spot) => {
          const verdict = sweetText[spot.position],
            floor = spot.floorDegree,
            sweet = spot.sweetDegree;
          return (
            <div key={spot.id} className="rw-sweet-row" role="row">
              <span role="rowheader" className="rw-benefit-name">
                <b>{spot.name}</b>
                <small>{measureParamNames[spot.param]}</small>
              </span>
              <span
                role="cell"
                className="rw-sweet-track"
                aria-label={`${spot.name}：计划在改进程度 ${percent(spot.plannedDegree, 0)}`}
              >
                <i
                  className="is-short"
                  style={{ left: 0, width: (floor ?? 1) * 100 + "%" }}
                />
                {floor !== null && (
                  <i
                    className="is-thin"
                    style={{
                      left: floor * 100 + "%",
                      width: ((sweet ?? 1) - floor) * 100 + "%",
                    }}
                  />
                )}
                {sweet !== null && (
                  <i
                    className="is-robust"
                    style={{
                      left: sweet * 100 + "%",
                      width: (1 - sweet) * 100 + "%",
                    }}
                  />
                )}
                <b style={{ left: spot.plannedDegree * 100 + "%" }} />
              </span>
              <span role="cell">
                {spot.floor === null
                  ? `极限也只到 ${percent(spot.limitAvailability)}`
                  : floor === 0
                    ? "不改也达标"
                    : text(spot, spot.floor)}
              </span>
              <span role="cell" className="is-strong">
                {spot.sweet === null
                  ? "够不着"
                  : sweet === 0
                    ? "不改也稳健"
                    : text(spot, spot.sweet)}
              </span>
              <span role="cell">{text(spot, spot.planned)}</span>
              <span role="cell">
                <Status tone={verdict.tone}>{verdict.text}</Status>
              </span>
              <span role="cell" className="is-num">
                {points(spot.marginal)}
              </span>
            </div>
          );
        })}
      </div>
      <p className="rw-hint">
        每一行把这项措施的主要参数从“不改”推到理想极限，其余措施保持计划值：系统刚好达到目标的位置是达标线，达到稳健目标的位置是甜点，黑色竖线是计划。计划落在红色段是欠设计；落在黄色段说明达标但经不起波动；落在绿色段的起点附近就是甜点，再往右是余量，可以按成本决定是否放宽。“够不着”表示单靠这一个参数做到极限也到不了稳健目标，要靠补措施。稳健余量三者取大：允许损失的
        20%（不超过 1
        个百分点）、仿真里窗口波动需要的（均值减规定比例对应的分位数）、输入不确定性需要的（方案值减输入浮动时的第
        5 百分位）；后两项要先运行第 4
        步的仿真验证。也可以在右上角手动设定，“哪些必须做”用的是同一个余量。“再加码
        10%”是在计划的基础上再往极限走 10%
        的改进程度能多拿多少，用来比较往哪个参数上加码最值。
      </p>
    </section>
  );
}

/** 结论：重点做哪几项、每项做到什么程度。 */
function FocusSection() {
  const { model, analysis } = useWorkbench(),
    robust = useRobustMargin(),
    { recommendation, baseline } = analysis;
  // 评估的对象是当前启用的这组措施；一项都没启用时才看推荐补充的那几项
  const ids = useMemo(() => {
    const enabled = model.measures.filter((m) => m.enabled).map((m) => m.id);
    if (enabled.length || recommendation.kind === "met") return enabled;
    const add = new Set(recommendation.add);
    return model.measures.filter((m) => add.has(m.id)).map((m) => m.id);
  }, [model, recommendation]);
  const result = useMemo(() => {
    const share = shapley(model, ids);
    return {
      share: share.values,
      exact: share.exact,
      minimum: minimumDegrees(model, ids),
      need: new Map(necessity(model, ids, robust.margin).map((n) => [n.id, n])),
      availability: createEvaluator(model)(new Set(ids)),
      // 先做这组里的组件级措施（升 MTBF）时的状态，以及全部做完时的状态
      component: assess(
        model,
        applyMeasures(
          model,
          new Set(
            ids.filter(
              (id) =>
                layerOf(model.measures.find((m) => m.id === id)!.category) ===
                "component",
            ),
          ),
        ),
      ).system,
      all: assess(model, applyMeasures(model, new Set(ids))).system,
    };
  }, [model, ids, robust.margin]);
  if (!ids.length) return null;
  const target = model.scenario.target,
    met = result.availability >= target,
    rows = ids
      .map((id) => model.measures.find((m) => m.id === id)!)
      .sort((a, b) => result.share.get(b.id)! - result.share.get(a.id)!),
    total = result.availability - baseline.system.availability,
    layerCount = (layer: MeasureLayer) =>
      rows.filter((m) => layerOf(m.category) === layer).length,
    // 只改检查点公共开销的措施：算在系统级里，但它不改单次损失，单独点出来
    overheadOnly = rows.filter((m) => pathStageOf(m) === "overhead"),
    must = rows.filter((m) => result.need.get(m.id)!.must),
    reasonCount = (reason: Necessity["reason"]) =>
      rows.filter((m) => result.need.get(m.id)!.reason === reason).length,
    // 去掉后仍达标、但留不足稳健余量的
    thin = reasonCount("robust"),
    marginText = points(robust.margin).replace("+", ""),
    mustOnly = must.length
      ? createEvaluator(model)(new Set(must.map((m) => m.id)))
      : baseline.system.availability,
    // 启用了但每个参数都和现状一样的措施：算在项数里，但不产生收益
    idle = new Set(
      rows
        .filter(
          (m) =>
            Math.abs(result.share.get(m.id)!) < 1e-9 &&
            Math.abs(result.need.get(m.id)!.drop) < 1e-9,
        )
        .map((m) => m.id),
    ),
    // 去掉后可用度反而略高的措施：它拿一点可用度换更少的中断
    trade = rows.filter(
      (m) =>
        result.need.get(m.id)!.reason === "none" &&
        result.need.get(m.id)!.drop < -NEGLIGIBLE_DROP,
    ),
    plain = rows.filter(
      (m) =>
        result.need.get(m.id)!.reason === "none" &&
        !trade.includes(m) &&
        !idle.has(m.id),
    ).length,
    // 单独去掉仍留有稳健余量的（不算参数与现状相同的）
    slack = rows.filter(
      (m) => result.need.get(m.id)!.reason === "margin" && !idle.has(m.id),
    ).length,
    mtbfWithout = (id: string) =>
      assess(
        model,
        applyMeasures(model, new Set(ids.filter((other) => other !== id))),
      ).system.mtbfHours,
    restText = [
      plain > 0 && `${plain} 项去掉后几乎不变`,
      trade.length > 0 &&
        `${trade.map((m) => `“${m.name}”`).join("、")}是拿一点可用度换更少的中断`,
      idle.size > 0 &&
        `${[...idle].map((id) => `“${rows.find((m) => m.id === id)!.name}”`).join("、")}的参数与现状相同、不产生收益`,
    ]
      .filter(Boolean)
      .join("，"),
    pending = rows.filter((m) => !m.enabled).length;
  return (
    <section className="rw-card" aria-label="重点措施结论">
      <div className="rw-card-head">
        <h2>结论：哪几项必须做，做到什么程度</h2>
        <Status tone={met ? "good" : "bad"}>
          {met ? "这组措施可达 " : "这组措施只能到 "}
          {percent(result.availability)}
        </Status>
      </div>
      <p className="rw-lead">
        {pending > 0
          ? `已启用的 ${rows.length - pending} 项加上建议补充的 ${pending} 项，共 ${rows.length} 项`
          : `当前启用的 ${rows.length} 项`}
        ，把可用度从 {percent(baseline.system.availability)} 提到{" "}
        <b>{percent(result.availability)}</b>（目标 {percent(target)}
        ）。先做{measureLayerNames.component} {layerCount("component")} 项：MTBF{" "}
        {duration(baseline.system.mtbfHours)} →{" "}
        {duration(result.component.mtbfHours)}，可用度{" "}
        <b>
          {points(result.component.availability - baseline.system.availability)}
        </b>
        ；再做{measureLayerNames.system} {layerCount("system")}{" "}
        项：单次等效损失改进到 {duration(result.all.mttrHours)}
        {overheadOnly.length > 0 &&
          `，其中${overheadOnly.map((m) => `“${m.name}”`).join("、")}把检查点公共开销从 ${percent(checkpointOverhead(result.component))} 降到 ${percent(checkpointOverhead(result.all))}`}
        ，可用度{" "}
        <b>{points(result.availability - result.component.availability)}</b>。
        {must.length > 0 &&
          (met
            ? (thin
                ? `按稳健目标（目标之上留 ${marginText} 余量）逐项去掉重新评估：${must.length} 项必须做，` +
                  (must.length > thin
                    ? `其中 ${must.length - thin} 项去掉后跌破目标，${thin} 项去掉后虽然达标、但留不足稳健余量`
                    : "去掉其中任何一项都留不足稳健余量")
                : `逐项去掉重新评估：${must.length} 项必须做，去掉其中任何一项都会跌破目标`) +
              (slack
                ? `；其余 ${slack} 项单独去掉仍留有稳健余量，可作为余量`
                : "") +
              (restText
                ? `；${slack ? "另外" : "其余"}${/^\d/.test(restText) ? " " : ""}${restText}`
                : "") +
              "。"
            : `这组措施做足也还差 ${((target - result.availability) * 100).toFixed(2)} pp，没有余量。逐项去掉重新评估：${must.length} 项必须做，去掉其中任何一项差距都会拉大` +
              (restText
                ? `；其余${/^\d/.test(restText) ? " " : ""}${restText}。`
                : "。"))}
        {must.length === 0 &&
          met &&
          `按稳健目标（目标之上留 ${marginText} 余量）逐项去掉重新评估：没有哪一项单独去掉会让方案掉到稳健目标以下${restText ? `（${restText}）` : ""}。每一项单独看都可以省，但不能同时省：能同时收回多少，见下面“设计甜点”里的路线。`}
        {must.length > 0 && must.length < rows.length && (
          <>
            只做必须做的这 {must.length} 项可到 <b>{percent(mustOnly)}</b>
            ，占总提升的{" "}
            {total > 1e-9
              ? percent((mustOnly - baseline.system.availability) / total, 0)
              : "—"}
            。
          </>
        )}
      </p>
      <div className="rw-table-wrap">
        <table className="rw-table">
          <thead>
            <tr>
              <th className="is-num">优先级</th>
              <th>措施</th>
              <th>作用对象</th>
              <th>计划做到</th>
              <th>是否必须做</th>
              <th className="is-num">贡献</th>
              <th>证据</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((measure, index) => {
              const effect = measure.effects[0],
                base = baseValue(model, measure, effect.param),
                minimum = result.minimum.get(measure.id),
                need = result.need.get(measure.id)!,
                sign = higherIsBetter(effect.param) ? "≥" : "≤";
              return (
                <tr key={measure.id}>
                  <td className="is-num">{index + 1}</td>
                  <td>
                    <span className="rw-focus-name">
                      <b>{measure.name}</b>
                      <LayerChip category={measure.category} />
                    </span>
                  </td>
                  <td className="rw-cell-wrap">{targetText(model, measure)}</td>
                  <td className="rw-cell-wrap">
                    {measureParamNames[effect.param]}{" "}
                    {base === null || effect.op === "add" ? (
                      <b>{valueText(measure, effect.value)}</b>
                    ) : (
                      <>
                        {formatParam(effect.param, base)} →{" "}
                        <b>
                          {formatParam(
                            effect.param,
                            applyEffect(effect, base, measure.applicability),
                          )}
                        </b>
                      </>
                    )}
                    {measure.effects.length > 1 && (
                      <small className="rw-muted">
                        {" "}
                        等 {measure.effects.length} 项
                      </small>
                    )}
                  </td>
                  <td>
                    {idle.has(measure.id) ? (
                      <span className="rw-muted">
                        参数与现状相同，不产生收益
                      </span>
                    ) : need.reason === "none" &&
                      need.drop < -NEGLIGIBLE_DROP ? (
                      <>
                        <span className="rw-muted">换更少的中断</span>
                        <small className="rw-focus-min">
                          去掉后可用度高 {points(-need.drop).replace("+", "")}
                          ，但中断间隔从 {duration(
                            result.all.mtbfHours,
                          )} 缩短到 {duration(mtbfWithout(measure.id))}
                        </small>
                      </>
                    ) : need.reason === "none" ? (
                      <span className="rw-muted">去掉后几乎不变</span>
                    ) : need.reason === "margin" ? (
                      <>
                        <span className="rw-muted">可作为余量</span>
                        <small className="rw-focus-min">
                          去掉后 {percentAgainst(need.without, target)}
                          {need.drop < -NEGLIGIBLE_DROP
                            ? `，比现在还高：它拿一点可用度换更少的中断（中断间隔 ${duration(mtbfWithout(measure.id))} → ${duration(result.all.mtbfHours)}）`
                            : "，仍留有稳健余量"}
                        </small>
                      </>
                    ) : (
                      <>
                        <b className="rw-must">必须做</b>
                        <small className="rw-focus-min">
                          去掉后 {percentAgainst(need.without, target)}（
                          {points(-need.drop)}）
                          {need.reason === "robust" && "，留不足稳健余量"}
                          {need.reason !== "robust" &&
                            minimum !== null &&
                            minimum !== undefined &&
                            minimum >= 0.05 && (
                              <>
                                ；至少兑现 {percent(minimum, 0)}
                                {base !== null &&
                                  effect.op !== "add" &&
                                  `，即 ${sign} ${formatParam(
                                    effect.param,
                                    applyEffect(
                                      effect,
                                      base,
                                      measure.applicability * minimum,
                                    ),
                                  )}`}
                              </>
                            )}
                        </small>
                      </>
                    )}
                  </td>
                  <td className="is-num is-strong">
                    {points(result.share.get(measure.id)!)}
                  </td>
                  <td>{evidenceStateNames[measure.evidence]}</td>
                  <td>
                    {measure.enabled ? (
                      "已启用"
                    ) : (
                      <Status tone="warn">建议启用</Status>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="rw-hint">
        优先级按 Shapley
        贡献从大到小排列，各项贡献相加等于这组措施的总提升。“是否必须做”由逐项重新评估得到：只去掉这一项、其余照做，看系统可用度掉到多少，对照稳健目标（目标之上留
        {" " + marginText + " "}
        余量，用来覆盖窗口之间的波动和输入的不确定性）判断。这组措施能达标时，去掉后跌破目标的必须做；去掉后虽然达标、但留不足稳健余量的也必须做（方案本身就没有多出稳健余量时，下降不到
        0.05 pp
        的不算）；去掉后仍留有稳健余量的可作为余量。“至少兑现”是其余各项按计划兑现时，这一项的效果最少兑现多少仍能达标，比例越接近
        100%
        越没有打折的余地。这组措施做足也不达标时没有余量，去掉后可用度会下降的都必须做（下降不到
        0.05 pp 的不算）。
        {!result.exact && "措施较多，贡献采用固定种子的抽样估计。"}
      </p>
    </section>
  );
}

/** 候选措施列表：先显示提升最大的几项，其余按需展开。 */
function Candidates({
  items,
  render,
}: {
  items: Measure[];
  render: (measure: Measure) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const names = items.slice(0, 2).map((m) => m.name);
  return (
    <>
      <button
        className="rw-more"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronDown size={15} aria-hidden />
        {open
          ? `收起候选 ${items.length} 项`
          : `候选 ${items.length} 项：${names.join("、")}${items.length > names.length ? " 等" : ""}`}
      </button>
      {open && (
        <>
          <p className="rw-hint">按启用后还能提升多少排序。</p>
          <div className="rw-candidates">{items.map(render)}</div>
        </>
      )}
    </>
  );
}

/** 按参数类型选输入框：比例用百分数，故障率用 FIT，其余是时长。 */
function ParamField({
  param,
  label,
  value,
  onCommit,
}: {
  param: MeasureParam;
  label: string;
  value: number;
  onCommit: (value: number) => void;
}) {
  return isRatio(param) ? (
    <NumberField
      label={label}
      value={value}
      factor={100}
      min={0}
      max={param === "overhead" ? 0.5 : param === "reserve" ? 0.9 : 1}
      digits={3}
      suffix="%"
      width={100}
      onCommit={onCommit}
    />
  ) : param === "fit" ? (
    <NumberField
      label={label}
      value={value}
      min={0}
      max={1e7}
      digits={2}
      suffix="FIT"
      width={112}
      onCommit={onCommit}
    />
  ) : (
    <DurationField label={label} value={value} onCommit={onCommit} />
  );
}

/** 措施卡片：已启用时显示参数；候选措施默认只显示一行，展开后可调参数、看参数—收益曲线。 */
function MeasureCard({
  measure,
  contribution,
  onEdit,
}: {
  measure: Measure;
  contribution: MeasureContribution;
  onEdit: () => void;
}) {
  const { model, analysis, update } = useWorkbench(),
    [open, setOpen] = useState(false),
    // 改进前各模式取值不同时，逐个模式修改的那一项参数
    [each, setEach] = useState<number | null>(null);
  const patch = (mutate: (m: Measure) => void) =>
    update((d) => mutate(d.measures.find((m) => m.id === measure.id)!));
  const gain = measure.enabled ? contribution.shapley : contribution.marginal,
    held = measure.hold && !measure.enabled,
    showEffects = measure.enabled || open,
    modes = model.modes.filter((mode) => measure.modeIds.includes(mode.id)),
    moduleName = (id: string) =>
      model.modules.find((m) => m.id === id)?.name ?? "";

  return (
    <article
      className={
        "rw-measure" +
        (measure.enabled ? " is-on" : " is-candidate") +
        (open ? " is-open" : "")
      }
    >
      <header>
        <Toggle
          label={(measure.enabled ? "停用 " : "启用 ") + measure.name}
          checked={measure.enabled}
          onChange={(enabled) =>
            patch((m) => {
              m.enabled = enabled;
              // 启用即纳入设计，不再算“暂不优化”
              if (enabled) m.hold = false;
            })
          }
        />
        <div className="rw-measure-title">
          <strong>
            {measure.name}
            {held && <span className="rw-tag">暂不优化</span>}
            {measure.enabled && measure.hold && (
              <span className="rw-tag">参数不改进</span>
            )}
          </strong>
          <small>
            作用于：{targetText(model, measure)}
            {measure.applicability < 1 &&
              ` · 适用 ${percent(measure.applicability, 0)}`}
          </small>
        </div>
        <div className="rw-measure-gain">
          <strong className={gain < 0 ? "is-bad" : ""}>{points(gain)}</strong>
          <small>
            {measure.enabled
              ? "贡献"
              : held
                ? "按现在的参数"
                : "启用后可再提升"}
          </small>
        </div>
        <button
          className="rw-icon-button"
          aria-expanded={open}
          aria-label={(open ? "收起 " : "展开 ") + measure.name}
          title={open ? "收起" : "调参数、看参数—收益曲线"}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown size={16} />
        </button>
      </header>
      {showEffects && (
        <div className="rw-effects">
          <div className="rw-effect is-head" aria-hidden>
            <span className="rw-effect-name">参数</span>
            <span className="rw-effect-from">改进前</span>
            <span className="rw-effect-arrow" />
            <span>改进后</span>
          </div>
          {measure.effects.map((effect, index) => {
            const base = baseValue(model, measure, effect.param),
              label = `${measure.name} · ${measureParamNames[effect.param]}`,
              commit = (value: number) =>
                patch((m) => void (m.effects[index].value = value)),
              commitCap = (value: number) =>
                patch((m) => void (m.effects[index].cap = value)),
              same =
                effect.op === "set" &&
                base !== null &&
                Math.abs(effect.value - base) < 1e-12;
            return (
              <div key={index} className="rw-effect-block">
                <div className="rw-effect">
                  <span className="rw-effect-name">
                    {measureParamNames[effect.param]}
                  </span>
                  <span className="rw-effect-from">
                    {base === null ? (
                      <button
                        className="rw-link"
                        aria-expanded={each === index}
                        onClick={() => setEach(each === index ? null : index)}
                        title="各故障模式的现状取值不同，逐个修改"
                      >
                        各模式不同 · {each === index ? "收起" : "逐项修改"}
                      </button>
                    ) : (
                      <ParamField
                        param={effect.param}
                        label={label + "（改进前）"}
                        value={base}
                        onCommit={(value) =>
                          update((d) =>
                            writeBase(d, measure.modeIds, effect.param, value),
                          )
                        }
                      />
                    )}
                  </span>
                  <span className="rw-effect-arrow" aria-hidden>
                    →
                  </span>
                  {effect.op !== "set" && (
                    <span className="rw-effect-op">
                      {effect.op === "add"
                        ? "增加"
                        : effect.op === "subtract"
                          ? "从现状减少"
                          : effect.param === "coverage"
                            ? "漏检率降低"
                            : "降低"}
                    </span>
                  )}
                  {effect.op === "reduce" ? (
                    <NumberField
                      label={label + "的降低比例"}
                      value={effect.value}
                      factor={100}
                      min={0}
                      max={1}
                      digits={3}
                      suffix="%"
                      width={100}
                      onCommit={commit}
                    />
                  ) : (
                    <ParamField
                      param={effect.param}
                      label={label}
                      value={effect.value}
                      onCommit={commit}
                    />
                  )}
                  {open && effect.cap !== undefined && (
                    <span className="rw-effect-cap">
                      最多做到
                      {effect.op === "reduce" ? (
                        <NumberField
                          label={label + "的上限"}
                          value={effect.cap}
                          factor={100}
                          min={0}
                          max={1}
                          digits={3}
                          suffix="%"
                          width={90}
                          onCommit={commitCap}
                        />
                      ) : (
                        <ParamField
                          param={effect.param}
                          label={label + "的上限"}
                          value={effect.cap}
                          onCommit={commitCap}
                        />
                      )}
                    </span>
                  )}
                  {same ? (
                    <span className="rw-effect-to">与改进前一致</span>
                  ) : (
                    base !== null &&
                    (effect.op !== "set" || measure.applicability < 1) && (
                      <span className="rw-effect-to">
                        ={" "}
                        {formatParam(
                          effect.param,
                          applyEffect(effect, base, measure.applicability),
                        )}
                      </span>
                    )
                  )}
                </div>
                {each === index && base === null && (
                  <ul className="rw-effect-modes">
                    {modes.map((mode) => (
                      <li key={mode.id}>
                        <span>
                          {moduleName(mode.moduleId)} · {mode.name}
                        </span>
                        <ParamField
                          param={effect.param}
                          label={`${mode.name} · ${measureParamNames[effect.param]}（改进前）`}
                          value={readParam(mode, effect.param)}
                          onCommit={(value) =>
                            update((d) =>
                              writeBase(d, [mode.id], effect.param, value),
                            )
                          }
                        />
                        <span className="rw-effect-to">
                          →{" "}
                          {formatParam(
                            effect.param,
                            applyEffect(
                              effect,
                              readParam(mode, effect.param),
                              measure.applicability,
                            ),
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
      {open && (
        <div className="rw-measure-detail">
          <label>
            <span>适用比例</span>
            <NumberField
              label={measure.name + " 的适用比例"}
              value={measure.applicability}
              factor={100}
              min={0}
              max={1}
              digits={1}
              suffix="%"
              width={100}
              onCommit={(v) => patch((m) => void (m.applicability = v))}
            />
          </label>
          <label className="rw-check">
            <input
              type="checkbox"
              checked={measure.hold}
              onChange={(e) => patch((m) => void (m.hold = e.target.checked))}
            />
            <span>
              {measure.enabled
                ? "参数不改进：留在方案里，推荐和甜点路线不动它的参数（仍可在这里手动调）"
                : "暂不优化：保持现状，不进入推荐方案和组合排序（仍可在这里调参数看收益）"}
            </span>
          </label>
          {measure.rationale && (
            <p className="rw-measure-why">{measure.rationale}</p>
          )}
          <EffectCurve measure={measure} />
          <dl className="rw-measure-numbers">
            <div>
              <dt>单独启用</dt>
              <dd>{points(contribution.standalone)}</dd>
            </div>
            <div>
              <dt>{measure.enabled ? "去掉后损失" : "加入后提升"}</dt>
              <dd>{points(contribution.marginal)}</dd>
            </div>
            {measure.enabled && (
              <div>
                <dt>分摊贡献</dt>
                <dd>{points(contribution.shapley)}</dd>
              </div>
            )}
            <div>
              <dt>证据</dt>
              <dd>{evidenceStateNames[measure.evidence]}</dd>
            </div>
            {measure.source && (
              <div>
                <dt>出处</dt>
                <dd>{measure.source}</dd>
              </div>
            )}
          </dl>
          <Solver
            measure={measure}
            met={
              analysis.design.system.availability >= model.scenario.target &&
              measure.enabled
            }
          />
          <div className="rw-measure-actions">
            <button className="rw-button" onClick={onEdit}>
              <Pencil size={15} aria-hidden />
              编辑作用范围与依据
            </button>
            <button
              className="rw-button is-danger"
              onClick={() => {
                if (confirmAction(`删除措施“${measure.name}”？`))
                  update((d) => {
                    d.measures = d.measures.filter((m) => m.id !== measure.id);
                  });
              }}
            >
              <Trash2 size={15} aria-hidden />
              删除
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

/** 同一套故障率和恢复能力放到不同规模下：目标、现状与设计后三条线。 */
function ScaleCurves({ plain = false }: { plain?: boolean }) {
  const { model } = useWorkbench(),
    { cards } = model.scenario;
  const chart = useMemo(() => {
    const curve = [...model.scenario.targetCurve].sort(
        (a, b) => a.cards - b.cards,
      ),
      scales = new Set<number>();
    for (let i = 0; i <= 24; i++)
      scales.add(Math.round(10000 * 10 ** ((i / 24) * 2)));
    for (const p of curve) scales.add(p.cards);
    scales.add(cards);
    const enabled = new Set(
      model.measures.filter((m) => m.enabled).map((m) => m.id),
    );
    return {
      curve,
      points: [...scales]
        .sort((a, b) => a - b)
        .map((n) => {
          const evaluate = createEvaluator({
            ...model,
            scenario: { ...model.scenario, cards: n },
          });
          return {
            cards: n,
            target: targetFromCurve(curve, n),
            baseline: evaluate(new Set()),
            design: evaluate(enabled),
          };
        }),
    };
  }, [model, cards]);
  const content = (
    <>
      <LineChart
        label="规模与可用度：目标曲线、现状与设计后"
        xLabel="规模（卡，对数刻度）"
        yLabel="可用度"
        xLog
        xTicks={[10000, 30000, 100000, 300000, 1000000]}
        formatX={(v) => scale(v)}
        formatY={(v) => percent(v, 1)}
        yMax={1}
        vertical={[{ x: cards, label: "当前 " + scale(cards) }]}
        series={[
          {
            name: "目标",
            color: chartInk,
            dashed: true,
            points: chart.points
              .filter((p) => p.target !== null)
              .map((p) => ({ x: p.cards, y: p.target! })),
            marks: chart.curve.map((p) => ({ x: p.cards, y: p.target })),
          },
          {
            name: "现状",
            color: chartNeutral,
            points: chart.points.map((p) => ({ x: p.cards, y: p.baseline })),
          },
          {
            name: "设计后",
            color: seriesColors[0],
            points: chart.points.map((p) => ({ x: p.cards, y: p.design })),
          },
        ]}
      />
      <p className="rw-hint">
        同一套故障率和恢复能力放到不同规模下的可用度。现状与设计后的曲线随规模下降，是因为故障次数随卡数增加；固定数量的部件（如机房供配电）不随规模变化。圆点是第
        1 步给定的目标。
      </p>
    </>
  );
  return plain ? (
    <section className="rw-card" aria-label="不同规模下的现状与设计后">
      <h2>不同规模下的现状与设计后</h2>
      {content}
    </section>
  ) : (
    <Disclosure title="不同规模下的现状与设计后">{content}</Disclosure>
  );
}

/** 路线或建议里一个动作的取值写法。 */
const moveValueText = (move: SweetMove, value: number) =>
  move.op === "reduce"
    ? "降低 " + ratio(value)
    : move.op === "subtract"
      ? "减少 " + formatParam(move.param!, value)
      : isRatio(move.param!)
        ? ratio(value)
        : formatParam(move.param!, value);

/** 一个参数取值的写法：按比例降低写百分数，其余按参数类型。 */
const effectValueText = (effect: MeasureEffect, value: number) =>
  effect.op === "reduce"
    ? ratio(value)
    : isRatio(effect.param)
      ? ratio(value)
      : formatParam(effect.param, value);

/**
 * 参数—收益曲线：措施的某一个参数从“不改”一路扫到理想极限，系统可用度怎么变。
 * 拖动滑块可以试算任意取值，满意后再采用。
 */
function EffectCurve({ measure }: { measure: Measure }) {
  const { model, update } = useWorkbench(),
    [picked, setPicked] = useState(0),
    [trial, setTrial] = useState<number | null>(null);
  const index = Math.min(picked, measure.effects.length - 1),
    effect = measure.effects[index],
    steps = 24;
  const sweep = useMemo(
    () => effectSweep(model, measure.id, index, steps),
    [model, measure.id, index],
  );
  const tabs = measure.effects.length > 1 && (
    <div className="rw-tabs" role="tablist" aria-label="选择参数">
      {measure.effects.map((e, i) => (
        <button
          key={i}
          role="tab"
          aria-selected={i === index}
          className={i === index ? "is-active" : ""}
          onClick={() => {
            setPicked(i);
            setTrial(null);
          }}
        >
          {measureParamNames[e.param]}
        </button>
      ))}
    </div>
  );
  if (!sweep)
    return (
      <div className="rw-curve">
        <div className="rw-card-head">
          <h4>参数取多少值多少</h4>
          {tabs}
        </div>
        <p className="rw-muted">
          这个参数的现状已经在理想极限，没有可调的范围。
        </p>
      </div>
    );
  const { start, limit } = sweep,
    span = limit - start,
    inside = (value: number) =>
      (value - start) / span >= -1e-9 && (value - start) / span <= 1 + 1e-9,
    // 两个扫描点之间线性插值，拖动时不必重新评估
    at = (value: number) => {
      const position = Math.min(
          steps,
          Math.max(0, ((value - start) / span) * steps),
        ),
        low = Math.min(steps - 1, Math.floor(position)),
        share = position - low;
      return (
        sweep.points[low].availability * (1 - share) +
        sweep.points[low + 1].availability * share
      );
    },
    value = trial ?? sweep.planned,
    current = trial === null ? sweep.plannedAvailability : at(trial),
    target = model.scenario.target,
    name = measureParamNames[effect.param],
    text = (v: number) => effectValueText(effect, v),
    unit =
      effect.op === "reduce"
        ? "降低比例"
        : effect.op === "subtract"
          ? "减少量"
          : effect.op === "add"
            ? "增加量"
            : "取值",
    samePlan = Math.abs(sweep.planned - start) < Math.abs(span) * 1e-6,
    best = sweep.points[steps].availability;
  return (
    <div className="rw-curve">
      <div className="rw-card-head">
        <h4>参数取多少值多少</h4>
        {tabs}
      </div>
      <LineChart
        label={`${measure.name}：${name}取不同值时的系统可用度`}
        xLabel={`${name}的${unit}（其余参数和其余措施不变）`}
        yLabel="系统可用度"
        xTicks={[0, 0.25, 0.5, 0.75, 1].map((t) => start + t * span)}
        formatX={text}
        formatY={(v) => percent(v, 1)}
        height={250}
        horizontal={[
          {
            y: target,
            label: "目标 " + percent(target),
            // 目标标注放在“改进前”标注的另一侧，避免重叠
            align: start < limit ? "end" : "start",
          },
        ]}
        vertical={[
          ...(effect.op === "set" && !samePlan
            ? [{ x: start, label: "改进前" }]
            : []),
          ...(inside(sweep.planned)
            ? [{ x: sweep.planned, label: samePlan ? "改进前 = 计划" : "计划" }]
            : []),
          ...(trial !== null ? [{ x: trial, label: "试算" }] : []),
        ]}
        series={[
          {
            name: "系统可用度",
            color:
              seriesColors[layerOf(measure.category) === "component" ? 0 : 1],
            points: sweep.points.map((p) => ({
              x: p.value,
              y: p.availability,
            })),
            marks: inside(sweep.planned)
              ? [{ x: sweep.planned, y: sweep.plannedAvailability }]
              : undefined,
            detail: (x: number) => `${name} ${text(x)}`,
          },
        ]}
      />
      <div className="rw-curve-try">
        <label>
          <span>拖动试算</span>
          <input
            type="range"
            min={0}
            max={200}
            value={Math.round(
              Math.min(1, Math.max(0, (value - start) / span)) * 200,
            )}
            aria-label={`${measure.name} · ${name}试算取值`}
            aria-valuetext={text(value)}
            onChange={(e) =>
              setTrial(start + (Number(e.target.value) / 200) * span)
            }
          />
        </label>
        <p>
          {name}
          {unit === "取值" ? "取" : unit} <b>{text(value)}</b> 时，系统可用度{" "}
          <b>{percent(current)}</b>
          {trial !== null && (
            <>，比计划 {points(current - sweep.plannedAvailability)}</>
          )}
          ，比不做这项措施 {points(current - sweep.without)}
          {current >= target ? "，已达到目标" : ""}。
          {trial !== null && (
            <>
              <button
                className="rw-link"
                onClick={() => {
                  update((d) => {
                    d.measures.find((m) => m.id === measure.id)!.effects[
                      index
                    ].value = trial;
                  });
                  setTrial(null);
                }}
              >
                采用此值
              </button>
              <button className="rw-link" onClick={() => setTrial(null)}>
                回到计划
              </button>
            </>
          )}
        </p>
      </div>
      <p className="rw-hint">
        曲线是把这一个参数从
        {effect.op === "set" ? "改进前的现值" : " 0（不改）"}
        一路推到理想极限（{text(limit)}
        ），其余参数停在计划值、其余措施保持当前启用状态。做到极限是{" "}
        {percent(best)}
        {best < target ? "，单靠这一个参数到不了目标" : ""}
        。曲线越陡，这个参数越值得加码。
        {!measure.enabled && "这项措施现在没有启用，曲线按“启用它”来算。"}
      </p>
    </div>
  );
}

function Solver({ measure, met }: { measure: Measure; met: boolean }) {
  const { model, update } = useWorkbench();
  const solved = useMemo(
    () =>
      met
        ? []
        : measure.effects.map((_, index) =>
            solveEffect(model, measure.id, index),
          ),
    [model, measure.id, measure.effects, met],
  );
  if (met)
    return (
      <p className="rw-solver">
        <strong>参数反推：</strong>当前设计已达标，无需再调整这项措施。
      </p>
    );
  return (
    <div className="rw-solver">
      <strong>参数反推（其余措施保持不变）：</strong>
      {measure.effects.map((effect, index) => {
        const result = solved[index];
        if (!result) return null;
        const shown =
          effect.op === "reduce"
            ? "降低 " + percent(result.value)
            : effect.op === "subtract"
              ? "从现状减少 " + formatParam(effect.param, result.value)
              : formatParam(effect.param, result.value);
        return (
          <p key={index}>
            {measureParamNames[effect.param]}：
            {result.reachable ? (
              <>
                调到 <b>{shown}</b> 即可刚好达标。
                <button
                  className="rw-link"
                  onClick={() =>
                    update((d) => {
                      const target = d.measures.find(
                        (m) => m.id === measure.id,
                      )!;
                      target.enabled = true;
                      target.effects[index].value = result.value;
                    })
                  }
                >
                  采用此值
                </button>
              </>
            ) : (
              <>即使做到极限（{shown}）也不够，需要与其他措施组合。</>
            )}
          </p>
        );
      })}
    </div>
  );
}

function ContributionChart({ items }: { items: MeasureContribution[] }) {
  const tooltip = useTooltip();
  if (!items.length) return <p className="rw-empty">还没有启用任何措施。</p>;
  const sorted = [...items].sort((a, b) => b.shapley - a.shapley),
    low = Math.min(0, ...sorted.map((c) => c.shapley)),
    high = Math.max(1e-9, ...sorted.map((c) => c.shapley)),
    span = high - low,
    zero = (-low / span) * 100;
  return (
    <div className="rw-contrib">
      <div className="rw-legend">
        <span className="rw-key is-mtbf" />
        {measureLayerNames.component}
        <span className="rw-key is-mttr" />
        {measureLayerNames.system}
      </div>
      <ul>
        {sorted.map((item) => {
          const width = (Math.abs(item.shapley) / span) * 100;
          return (
            <li
              key={item.id}
              tabIndex={0}
              {...tooltip.bind(
                <>
                  <strong>{points(item.shapley)}</strong>
                  <span>{item.name} · Shapley 贡献</span>
                  <strong>{points(item.standalone)}</strong>
                  <span>单独启用时的提升</span>
                  <strong>{points(item.marginal)}</strong>
                  <span>去掉它会损失</span>
                </>,
              )}
            >
              <span className="rw-contrib-name">{item.name}</span>
              <em>{points(item.shapley)}</em>
              <span className="rw-contrib-track">
                <span
                  className={"rw-contrib-bar is-" + layerTone(item.category)}
                  style={{
                    left: (item.shapley >= 0 ? zero : zero - width) + "%",
                    width: Math.max(width, 0.5) + "%",
                  }}
                />
              </span>
              <small className="rw-contrib-range">
                单独做 {points(item.standalone)} · 最后加{" "}
                {points(item.marginal)}
              </small>
            </li>
          );
        })}
      </ul>
      {tooltip.node}
    </div>
  );
}

/** 说明分摊值和“单独做”“最后加”的关系，用先后顺序影响最大的一项举例。 */
function OrderNote() {
  const { analysis } = useWorkbench(),
    items = analysis.contributions.items.filter((c) => c.enabled),
    example = [...items].sort(
      (a, b) =>
        Math.abs(b.standalone - b.marginal) -
        Math.abs(a.standalone - a.marginal),
    )[0];
  if (!example || Math.abs(example.standalone - example.marginal) < 0.005)
    return null;
  return (
    <p className="rw-hint">
      每项下面的两个数是它的收益范围：<b>单独做</b>是只上这一项，<b>最后加</b>
      是其余都已启用后再加它；差得多说明它和别的措施省的是同一段损失（如“
      {example.name}”）。
    </p>
  );
}
