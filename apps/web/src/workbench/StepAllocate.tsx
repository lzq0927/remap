import { Fragment, useMemo } from "react";
import {
  CheckCircle2,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  allocate,
  budgetOverhead,
  allocationMethodInfo,
  allocationMethods,
  consequenceRareLimit,
  consequenceThreshold,
  loadPerTenThousand,
  syncTopology,
  targetAtScale,
  topologyCounts,
  targetFromCurve,
  type AllocationMethod,
  type CoreModel,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import { checkpointNote } from "./helpers";
import { methodName, methodText } from "./names";
import ArchitectureDiagram from "./ArchitectureDiagram";
import TopologyPanel from "./TopologyPanel";
import ReferenceRequirements from "./ReferenceRequirements";
import { LineChart, chartInk } from "./Charts";
import {
  duration,
  frequency,
  hours,
  percent,
  perWindow,
  probability,
  scale,
  windowText,
} from "./format";
import {
  Disclosure,
  Fold,
  Formula,
  NumberField,
  Status,
  openFold,
} from "./ui";

/** 修改规模—目标对照后，当前规模的目标跟着曲线走。 */
function syncTarget(draft: CoreModel) {
  // 组网口径按“万卡档”的名义规模查目标，不按实际卡数
  if (draft.topology) return void syncTopology(draft);
  const target = targetFromCurve(
    draft.scenario.targetCurve,
    draft.scenario.cards,
  );
  if (target) draft.scenario.target = target;
}

export default function StepAllocate() {
  const { model, analysis, update, showSources } = useWorkbench(),
    { allocation, baseline, design, designGaps, consequences } = analysis,
    method = model.allocation.method,
    info = allocationMethodInfo[method],
    { hours: window, target } = model.scenario,
    // 组网口径按“万卡档”的名义规模查目标
    tierCards = model.topology
      ? topologyCounts(model.topology).nominalCards
      : model.scenario.cards,
    // 可以直接改的是现状的公共开销；有域级要求时取要求里的固定预算
    overheadNow = model.requirements?.overheadBudget ?? model.scenario.overhead,
    // 与故障无关的固定损耗合计：公共开销和备卡冗余，都按第 3 步方案做到的值扣
    fixed = budgetOverhead(model),
    reserve = model.requirements ? 0 : design.system.reserve,
    overhead = model.requirements
      ? overheadNow
      : 1 - (1 - fixed) / (1 - reserve),
    reserveHours =
      fixed > 0 ? (allocation.overheadLossHours * reserve) / fixed : 0,
    achievable = method === "achievable",
    // 检查点间隔与一阶最优的对照：现状和改进后各一句，相差不到两成就不说
    checkpointNotes = [
      { state: "现状", text: checkpointNote(model, "baseline") },
      { state: "改进后", text: checkpointNote(model, "design") },
    ].filter((item) => item.text);
  const comparison = useMemo(
    () =>
      (["achievable", "agree", "arinc", "equal", "min-effort"] as const).map(
        (id) => ({
          id,
          result: allocate(model, id, baseline),
        }),
      ),
    [model, baseline],
  );
  const closure =
    allocation.modules.reduce((sum, m) => sum + m.lossHours, 0) +
    allocation.overheadLossHours +
    allocation.unallocatedLossHours;
  // 现状所有可分配的模块都高于统一水位时，“最小改进量”把它们压到同一水位，结果与等分配相同
  const sameAsEqual = (() => {
    const equal = comparison.find((c) => c.id === "equal")!.result.modules,
      least = comparison.find((c) => c.id === "min-effort")!.result.modules;
    return equal.every(
      (m, i) => Math.abs(m.lossHours - least[i].lossHours) < 1e-9,
    );
  })();
  const freeModules = allocation.modules.filter((m) => !m.pinned),
    maxWeight = Math.max(...freeModules.map((m) => m.weight), 1e-9),
    columns = method === "agree" ? 9 : 7;
  const domainOf = (id: string | null) =>
    allocation.constraints.find((d) => d.id === id)?.name;
  const setFixed = (id: string, value: number | null) =>
    update((d) => {
      d.modules.find((m) => m.id === id)!.fixedTarget = value;
    });

  return (
    <div className="rw-stack">
      {/* 组网口径：先定怎么组网，规模和部件数量由它算出 */}
      {model.topology && <TopologyPanel />}
      {/* 先看全貌：系统目标分到架构上每处硬件是多少，下面再讲目标怎么定、预算怎么分 */}
      <ArchitectureDiagram
        views={["target"]}
        title="架构上的目标"
        hint="系统目标分到架构图上的结果：每处硬件旁是对应模块的目标可用度和每周损失预算（折算到 168 小时）。预算按什么方法分到各模块见下面几节，目标怎么随规模确定见页面最后；改了规模、目标或分配方法，图上的数字随之更新。"
      />
      {/* 有域级要求时，目标由参考规模折算，固定域先冻结 */}
      {model.requirements && <ReferenceRequirements />}

      <div className="rw-grid is-side">
        <section className="rw-card" aria-label="分配方法">
          <h2>损失预算</h2>
          <div className="rw-budget">
            <div>
              <strong>{hours(allocation.lossHours)}</strong>
              <span>
                每个评估窗口（{windowText(window)}）允许的总损失 = {window} × (1
                − {percent(target)})
              </span>
            </div>
            <p className="rw-budget-note">
              {percent(target)} 是{" "}
              {model.topology
                ? scale(tierCards) + "档"
                : scale(model.scenario.cards)}
              的目标：目标按规模档给定
              {model.requirements ? (
                "，由参考规模折算。"
              ) : (
                <>
                  ，换一档规模，目标跟着换。
                  <button
                    className="rw-link"
                    onClick={() => openFold("rw-scale-target")}
                  >
                    查看和修改各档的目标
                  </button>
                </>
              )}
            </p>
            <p className="rw-budget-note">
              这里的可用度指有效算力产出占比：集群按额定规模满速运行的时间 ÷
              总时间，备卡、检查点开销和故障恢复的损失都算在内；它比通常的“在线率”严格。
              <button className="rw-link" onClick={() => showSources()}>
                口径与方法
              </button>
            </p>
            <dl>
              <div>
                <dt>可分给各模块的故障损失</dt>
                <dd>{hours(allocation.failureLossHours)}</dd>
              </div>
              <div>
                <dt className="is-stack">
                  <span>
                    公共开销
                    {model.requirements
                      ? "预算"
                      : `，按改进后 ${percent(overhead)} 扣`}
                  </span>
                  <span className="rw-budget-now">
                    {model.requirements ? "占运行时间" : "现状"}
                    <NumberField
                      label="公共开销占比（%）"
                      value={overheadNow}
                      factor={100}
                      min={0}
                      max={0.5}
                      digits={3}
                      suffix="%"
                      width={92}
                      onCommit={(v) =>
                        update((d) => {
                          if (d.requirements) {
                            d.requirements.overheadBudget = v;
                            d.scenario.target = targetAtScale(
                              d,
                              d.scenario.cards,
                            );
                          } else d.scenario.overhead = v;
                        })
                      }
                    />
                  </span>
                </dt>
                <dd>{hours(allocation.overheadLossHours - reserveHours)}</dd>
              </div>
              {reserve > 0 && (
                <div>
                  <dt className="is-stack">
                    <span>备卡冗余，按改进后 {percent(reserve, 1)} 扣</span>
                    {model.scenario.reserve > reserve && (
                      <span className="rw-budget-now">
                        现状 {percent(model.scenario.reserve, 1)}
                      </span>
                    )}
                  </dt>
                  <dd>{hours(reserveHours)}</dd>
                </div>
              )}
            </dl>
            <p className="rw-hint">
              右边的小时数都是整个集群{perWindow(window)}
              的等效满速小时，几项相加等于上面的总损失。公共开销是与故障无关的固定损耗，例如保存检查点占用的时间，先从预算里扣除，不参与分配
              {!model.requirements &&
                Math.abs(overhead - overheadNow) > 1e-6 &&
                `；扣多少按改进后（第 3 步方案生效后）的 ${percent(overhead)} 算，不按现状的 ${percent(overheadNow)}`}
              。
              {reserve > 0 &&
                ` 备卡冗余是为容错留出的备卡，同样先扣除，也按改进后的 ${percent(reserve, 1)} 算` +
                  (model.scenario.reserve > reserve
                    ? `；现状是 ${percent(model.scenario.reserve, 1)}` +
                      (model.scenario.reserve > 1 - target
                        ? `，已经超过目标允许的总损失 ${percent(1 - target, 0)}，不减少备卡这个目标无法分配。`
                        : "。")
                    : "。")}
            </p>
            {checkpointNotes.map(({ state, text }) => (
              <p key={state} className="rw-hint rw-budget-checkpoint">
                检查点间隔（{state}）：{text}
              </p>
            ))}
            {!allocation.feasible && (
              <p className="rw-alert is-bad" role="alert">
                {allocation.constraints.length > 0
                  ? (allocation.conflict ??
                    "分配约束不相容，请检查固定目标与开销预算。")
                  : allocation.pinnedLoad > allocation.load &&
                      allocation.load > 0
                    ? "单独指定的目标已经用完全部预算，其余模块没有预算可分。请收紧指定的目标或下调系统目标。"
                    : "公共开销已经超过允许的总损失，这个目标无法达到。请降低开销或下调目标。"}
              </p>
            )}
          </div>

          <h2>分配方法</h2>
          <div className="rw-methods" role="radiogroup" aria-label="分配方法">
            {allocationMethods.map((id) => {
              const item = allocationMethodInfo[id];
              return (
                <label
                  key={id}
                  className={"rw-method" + (id === method ? " is-active" : "")}
                >
                  <input
                    type="radio"
                    name="allocation-method"
                    checked={id === method}
                    onChange={() =>
                      update((d) => void (d.allocation.method = id))
                    }
                  />
                  <span>
                    <strong>{methodName(id)}</strong>
                    <small>{item.summary}</small>
                  </span>
                </label>
              );
            })}
          </div>
          {method === "agree" && (
            <div className="rw-inline-option">
              <span>复杂度 n 取</span>
              <div className="rw-tabs" role="tablist" aria-label="复杂度口径">
                {(
                  [
                    ["fit", "固有失效率"],
                    ["units", "部件数量"],
                  ] as const
                ).map(([id, name]) => (
                  <button
                    key={id}
                    role="tab"
                    aria-selected={model.allocation.complexityBasis === id}
                    className={
                      model.allocation.complexityBasis === id ? "is-active" : ""
                    }
                    onClick={() =>
                      update((d) => void (d.allocation.complexityBasis = id))
                    }
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <div className="rw-stack">
          <section className="rw-card" aria-label="分配结果">
            <div className="rw-card-head">
              <h2>各模块的目标</h2>
              <span className="rw-closure">
                <CheckCircle2 size={15} aria-hidden />
                各模块预算 + 公共开销
                {allocation.unallocatedLossHours > 0 && " + 未分配余量"} ={" "}
                {window === 168 ? "" : perWindow(window) + " "}
                {hours(closure)}，
                {Math.abs(closure - allocation.lossHours) < 1e-7
                  ? "与总预算一致"
                  : "约束冲突，需调整分配"}
              </span>
            </div>
            <div className="rw-table-wrap">
              <table className="rw-table">
                <caption className="rw-visually-hidden">
                  各模块的目标可用度、每周损失预算、改进后做到的水平，以及允许的故障频次或单次损失
                </caption>
                <thead>
                  <tr>
                    <th>模块</th>
                    {method === "agree" && (
                      <>
                        <th className="is-num">复杂度 n</th>
                        <th className="is-num">重要度 ω</th>
                      </>
                    )}
                    <th>权重</th>
                    <th>目标可用度</th>
                    <th className="is-num">每周预算</th>
                    <th className="is-num">方案做到</th>
                    <th className="is-num">允许频次</th>
                    <th className="is-num">或单次损失</th>
                  </tr>
                </thead>
                <tbody>
                  {model.groups.map((group) => {
                    const rows = allocation.modules.filter(
                      (m) => m.groupId === group.id,
                    );
                    if (!rows.length) return null;
                    return (
                      <Fragment key={group.id}>
                        <tr className="rw-group-row">
                          <th colSpan={columns}>{group.name}</th>
                        </tr>
                        {rows.map((row) => {
                          const module = model.modules.find(
                            (m) => m.id === row.id,
                          )!;
                          return (
                            <tr key={row.id}>
                              <td>
                                {row.name}
                                {domainOf(row.domainId) && (
                                  <small className="rw-domain-tag">
                                    {domainOf(row.domainId)}
                                  </small>
                                )}
                              </td>
                              {method === "agree" && (
                                <>
                                  <td className="is-num">
                                    {row.pinned ? (
                                      <span className="rw-muted">—</span>
                                    ) : (
                                      <span className="rw-cell-edit">
                                        <NumberField
                                          label={row.name + " 的复杂度"}
                                          value={row.complexity}
                                          min={1e-6}
                                          max={1e9}
                                          digits={1}
                                          width={76}
                                          onCommit={(v) =>
                                            update((d) => {
                                              d.modules.find(
                                                (m) => m.id === row.id,
                                              )!.complexity = v;
                                            })
                                          }
                                        />
                                        {module.complexity !== null && (
                                          <button
                                            className="rw-icon-button is-small"
                                            title="恢复自动取值"
                                            aria-label={
                                              row.name + " 的复杂度恢复自动取值"
                                            }
                                            onClick={() =>
                                              update((d) => {
                                                d.modules.find(
                                                  (m) => m.id === row.id,
                                                )!.complexity = null;
                                              })
                                            }
                                          >
                                            <RotateCcw size={13} />
                                          </button>
                                        )}
                                      </span>
                                    )}
                                  </td>
                                  <td className="is-num">
                                    {row.pinned ? (
                                      <span className="rw-muted">—</span>
                                    ) : (
                                      <NumberField
                                        label={row.name + " 的重要度"}
                                        value={row.importance}
                                        min={0.01}
                                        max={1}
                                        digits={2}
                                        width={56}
                                        onCommit={(v) =>
                                          update((d) => {
                                            d.modules.find(
                                              (m) => m.id === row.id,
                                            )!.importance = v;
                                          })
                                        }
                                      />
                                    )}
                                  </td>
                                </>
                              )}
                              <td>
                                {row.pinned ? (
                                  <span className="rw-muted">单独指定</span>
                                ) : (
                                  <span className="rw-weight">
                                    {method === "custom" ? (
                                      <NumberField
                                        label={row.name + " 的自定义权重"}
                                        value={
                                          model.allocation.customWeights[
                                            row.id
                                          ] ?? 0
                                        }
                                        min={0}
                                        max={1e6}
                                        digits={3}
                                        width={72}
                                        onCommit={(v) =>
                                          update((d) => {
                                            d.allocation.customWeights[row.id] =
                                              v;
                                          })
                                        }
                                      />
                                    ) : (
                                      <span className="rw-bar">
                                        <span
                                          style={{
                                            width:
                                              (row.weight / maxWeight) * 100 +
                                              "%",
                                          }}
                                        />
                                      </span>
                                    )}
                                    <em>{percent(row.weight, 1)}</em>
                                  </span>
                                )}
                              </td>
                              <td>
                                <span className="rw-cell-edit is-left">
                                  {row.pinned ? (
                                    <>
                                      <NumberField
                                        label={row.name + " 的指定目标（%）"}
                                        value={module.fixedTarget!}
                                        factor={100}
                                        min={0.5}
                                        max={0.9999999}
                                        digits={5}
                                        suffix="%"
                                        width={112}
                                        onCommit={(v) => setFixed(row.id, v)}
                                      />
                                      <button
                                        className="rw-icon-button is-small"
                                        title="改回按权重分配"
                                        aria-label={
                                          row.name + " 改回按权重分配"
                                        }
                                        onClick={() => setFixed(row.id, null)}
                                      >
                                        <PinOff size={14} />
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <b>{percent(row.availability)}</b>
                                      {/* 固定域内的模块由域目标约束，不再单独指定 */}
                                      {!row.domainId && (
                                        <button
                                          className="rw-icon-button is-small"
                                          title="单独指定这个模块的目标"
                                          aria-label={
                                            "单独指定 " + row.name + " 的目标"
                                          }
                                          onClick={() =>
                                            setFixed(
                                              row.id,
                                              Number(
                                                row.availability.toFixed(5),
                                              ),
                                            )
                                          }
                                        >
                                          <Pin size={14} />
                                        </button>
                                      )}
                                    </>
                                  )}
                                </span>
                              </td>
                              <td className="is-num">
                                {hours(row.lossHoursPerWeek)}
                              </td>
                              <td className="is-num">
                                {(() => {
                                  const gap = designGaps.find(
                                      (g) => g.id === row.id,
                                    )!,
                                    done = design.modules.find(
                                      (m) => m.id === row.id,
                                    )!;
                                  return (
                                    <>
                                      {hours(done.lossHoursPerWeek)}{" "}
                                      <Status
                                        tone={
                                          gap.status === "met"
                                            ? "good"
                                            : gap.status === "near"
                                              ? "warn"
                                              : "bad"
                                        }
                                      >
                                        {gap.usage <= 1
                                          ? "占 " + percent(gap.usage, 0)
                                          : "超 " + percent(gap.usage - 1, 0)}
                                      </Status>
                                    </>
                                  );
                                })()}
                              </td>
                              <td className="is-num">
                                {row.maxRatePerWeek === null
                                  ? "—"
                                  : "≤ " + frequency(row.maxRatePerWeek)}
                              </td>
                              <td className="is-num">
                                {row.maxMttrHours === null
                                  ? "—"
                                  : "≤ " + duration(row.maxMttrHours)}
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td>系统合计</td>
                    {method === "agree" && <td colSpan={2} />}
                    <td>
                      <span className="rw-weight">
                        <em>100%</em>
                      </span>
                    </td>
                    <td>
                      <b>{percent(target)}</b>
                    </td>
                    <td className="is-num">
                      {hours(allocation.lossHours * (168 / window))}
                    </td>
                    <td className="is-num">
                      {hours(design.system.lossHoursPerWeek)}
                    </td>
                    <td colSpan={2} className="rw-muted">
                      含{reserve > 0 ? "备卡冗余与" : ""}公共开销{" "}
                      {hours(allocation.overheadLossHours * (168 / window))}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {achievable && (
              <p className="rw-hint">
                这套预算由所选方案反推，各模块‘在预算内’是必然的；它用来固化分工，不构成对方案的独立检验。
              </p>
            )}
            <p className="rw-hint">
              “每周预算”和“方案做到”都折算到每周（168
              小时）。“方案做到”是改进后（第 3
              步已启用的措施全部按计划兑现后）这个模块每周还损失多少、占预算的几成。
              {achievable &&
                "按方案可达水平反推时，各模块占预算的比例相同。"}
              后两列是兑现预算的两条路，任选其一或组合：保持现状的单次损失不变，把故障频次（每连续运行一周的次数）降到左边的值（提升
              MTBF）；或保持现状的故障频次不变，把单次损失缩短到右边的值（降低
              MTTR）。点模块目标旁的图钉可以改为单独指定。
            </p>
            {method === "custom" &&
              !Object.values(model.allocation.customWeights).some(
                (v) => v > 0,
              ) && (
                <p className="rw-alert is-warn">
                  还没有填写权重，暂按等分配显示。在“权重”列填入各模块的相对值即可。
                </p>
              )}
          </section>

          <Fold
            multi
            title="各模块目标的详细说明：分配方法、公式，以及单独指定目标的模块"
          >
            <section className="rw-card rw-explain" aria-label="分配依据">
              <h2>为什么这样分配</h2>
              <ol>
                <li>
                  <p>
                    任务每运行 1 小时，平均损失 ρ 小时。ρ 是各故障模式的“事件率
                    × 单次等效损失”之和，对模块可以直接相加。
                  </p>
                  <Formula>
                    A = (1 − 备卡冗余) × (1 − 公共开销) / (1 + ρ)，ρ = Σᵢ λᵢ ·
                    MTTRᵢ
                  </Formula>
                </li>
                <li>
                  <p>
                    由目标反推系统允许的总损失负荷：ρ* = (1 − {percent(fixed)})
                    / {percent(target)} − 1 = {allocation.load.toFixed(4)}
                    {reserve > 0 &&
                      `（${percent(fixed)} 是备卡冗余 ${percent(reserve, 1)} 与公共开销 ${percent(overhead)} 合在一起，都按第 3 步方案做到的值）`}
                    。
                    {allocation.pinnedLoad > 0 &&
                      `单独指定目标的模块先占用 ${allocation.pinnedLoad.toFixed(5)}，余下 ${allocation.freeLoad.toFixed(4)} 分给其余模块。`}
                  </p>
                </li>
                <li>
                  <p>
                    用 <strong>“{methodName(method)}”</strong>{" "}
                    的权重把余下的预算分给各模块。权重合计为
                    1，所以各模块目标合成后恰好回到系统目标。
                  </p>
                  <Formula>{info.formula}</Formula>
                  <ul>
                    {info.reasoning.map((line) => (
                      <li key={line}>{methodText(line)}</li>
                    ))}
                  </ul>
                  {allocation.waterline !== null && (
                    <p>
                      本次解出的统一水位 ρ₀ = {allocation.waterline.toFixed(5)}
                      ，相当于每个被压低的模块可用度{" "}
                      {percent(1 / (1 + allocation.waterline))}。
                    </p>
                  )}
                </li>
                <li>
                  <p>
                    模块目标可用度 Aᵢ* = 1 / (1 +
                    ρᵢ*)，表示“只有这个模块出故障时”系统能达到的可用度。每个模块的预算可以靠降低故障频次兑现，也可以靠缩短单次损失兑现：
                  </p>
                  <Formula>
                    每周损失预算 = 故障频次 × 单次等效损失　⇒　频次 ≤ 预算 /
                    单次损失　或　单次损失 ≤ 预算 / 频次
                  </Formula>
                </li>
              </ol>
              <p className="rw-hint">
                <strong>适用范围：</strong>
                {info.fit}
              </p>
            </section>
            <section className="rw-card" aria-label="高后果模块">
              <div className="rw-card-head">
                <h2>单独指定目标的模块：少见但一次损失很大</h2>
              </div>
              <p className="rw-hint">
                多数故障每周发生很多次、每次损失很小，窗口损失接近平均值，按平均损失分预算即可。少数事件发生得少（每个窗口不到{" "}
                {consequenceRareLimit}{" "}
                次），但一次就吃掉窗口预算的一大块（这里按 ≥{" "}
                {percent(consequenceThreshold, 0)}{" "}
                计）：平均下来很小，可只要发生，这个窗口就不达标。它们该约束的是“发生的概率”，所以目标单独指定，先从总预算里扣除。恢复能力按当前设计计。
              </p>
              {consequences.length === 0 ? (
                <p className="rw-empty">
                  按当前设计，没有少见且单次损失达到窗口预算{" "}
                  {percent(consequenceThreshold, 0)} 的事件。
                </p>
              ) : (
                <div className="rw-table-wrap">
                  <table className="rw-table">
                    <caption className="rw-visually-hidden">
                      少见但一次损失很大的模块：最重的一次损失、发生频次、一个窗口内发生的概率和建议目标
                    </caption>
                    <thead>
                      <tr>
                        <th>模块</th>
                        <th className="is-num">最重的一次损失</th>
                        <th className="is-num">占窗口预算</th>
                        <th className="is-num">发生频次</th>
                        <th className="is-num">一个窗口内发生的概率</th>
                        <th>目标</th>
                      </tr>
                    </thead>
                    <tbody>
                      {consequences.map((row) => {
                        const module = model.modules.find(
                            (m) => m.id === row.id,
                          )!,
                          pinned = module.fixedTarget !== null;
                        return (
                          <tr key={row.id}>
                            <td>{row.name}</td>
                            <td className="is-num is-strong">
                              {duration(row.worstLossHours)}
                            </td>
                            <td className="is-num">
                              {percent(row.budgetShare, 0)}
                            </td>
                            <td className="is-num">
                              {frequency(row.eventsPerWindow * (168 / window))}
                            </td>
                            <td className="is-num">
                              {probability(
                                row.windowRisk,
                                row.windowRisk < 0.01 ? 2 : 1,
                              )}
                            </td>
                            <td>
                              {pinned ? (
                                <Status tone="good">
                                  已指定 {percent(module.fixedTarget!, 3)}
                                </Status>
                              ) : (
                                <button
                                  className="rw-button is-small"
                                  onClick={() =>
                                    setFixed(
                                      row.id,
                                      Number(row.suggestedTarget.toFixed(5)),
                                    )
                                  }
                                >
                                  <Pin size={14} aria-hidden />
                                  指定为 {percent(row.suggestedTarget, 3)}
                                </button>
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
                建议值的来历：允许不达标的窗口比例（1 −{" "}
                {percent(model.scenario.passRatio, 0)}
                ）拿出一半，平均分给上面这些模块，换算成各自允许的发生频次，再乘单次损失得到目标。也可以在“各模块的目标”表里点模块旁的图钉直接填写，例如供电填
                99.999%。
              </p>
            </section>
          </Fold>

          <Disclosure title="对比几种方法的分配结果">
            <div className="rw-table-wrap">
              <table className="rw-table is-compact">
                <caption className="rw-visually-hidden">
                  几种分配方法分给每个模块的损失预算，单位是小时，
                  {perWindow(window)}
                </caption>
                <thead>
                  <tr>
                    <th>模块</th>
                    {comparison.map((c) => (
                      <th key={c.id} className="is-num">
                        {methodName(c.id as AllocationMethod)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {baseline.modules.map((module, index) => (
                    <tr key={module.id}>
                      <td>{module.name}</td>
                      {comparison.map((c) => (
                        <td
                          key={c.id}
                          className={
                            "is-num" + (c.id === method ? " is-strong" : "")
                          }
                        >
                          {hours(c.result.modules[index].lossHours)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="rw-hint">
              表中每个数都是这种方法分给该模块的损失预算：整个集群
              {perWindow(window)}
              的等效满速小时。各方法的合计相同，差别只在模块之间怎么分；单独指定目标的模块在各方法下相同。各列依据不同：“按方案可达水平反推”看改进后（第
              3 步方案生效后）的损失占比；“ARINC
              式”和“最小改进量”看现状的损失；“AGREE
              式”看复杂度和重要度；“等分配”不看任何模块差异。
              {sameAsEqual &&
                "这个场景里“最小改进量”与“等分配”数字相同：现状所有模块的损失都高于统一水位，都被压到同一水位，等于平分。"}
            </p>
          </Disclosure>
        </div>
      </div>
      {/* “规模—目标”对照放在最后，默认折叠 */}
      {!model.requirements && (
        <Fold
          id="rw-scale-target"
          title={`规模与目标：当前 ${scale(model.scenario.cards)}，目标 ${percent(target)}（点开查看和修改各规模的目标）`}
        >
          <ScaleTarget />
        </Fold>
      )}
    </div>
  );
}

/** 规模与目标：不同规模下的目标，以及它们之间的换算关系。 */
function ScaleTarget() {
  const { model, update } = useWorkbench(),
    { cards, target } = model.scenario;
  const curve = [...model.scenario.targetCurve].sort(
    (a, b) => a.cards - b.cards,
  );
  const chart = useMemo(() => {
    const scales = new Set<number>();
    for (let i = 0; i <= 24; i++)
      scales.add(Math.round(10000 * 10 ** ((i / 24) * 2)));
    for (const p of curve) scales.add(p.cards);
    scales.add(cards);
    const list = [...scales].sort((a, b) => a - b);
    return list.map((n) => {
      return { cards: n, target: targetFromCurve(curve, n) };
    });
  }, [model]);
  const fromCurve = targetFromCurve(curve, cards);
  return (
    <section className="rw-card" aria-label="规模与目标">
      <div className="rw-card-head">
        <h2>规模与目标</h2>
        <span className="rw-muted">
          当前 {scale(cards)}，目标 {percent(target)}
        </span>
      </div>
      <div className="rw-grid is-scale">
        <div>
          <div className="rw-table-wrap">
            <table className="rw-table is-edit">
              <caption className="rw-visually-hidden">
                各规模档的可用度目标
              </caption>
              <thead>
                <tr>
                  <th>规模</th>
                  <th>可用度目标</th>
                  <th className="is-num">每万卡损失负荷</th>
                  <th>
                    <span className="rw-visually-hidden">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {curve.map((point) => {
                  const at = model.scenario.targetCurve.indexOf(point);
                  return (
                    <tr key={point.cards}>
                      <td>
                        <NumberField
                          label={`${scale(point.cards)} 这一行的规模（卡）`}
                          value={point.cards}
                          min={1}
                          max={10000000}
                          digits={0}
                          suffix="卡"
                          grouped
                          width={128}
                          onCommit={(v) =>
                            update((d) => {
                              d.scenario.targetCurve[at].cards = Math.round(v);
                              syncTarget(d);
                            })
                          }
                        />
                      </td>
                      <td>
                        <NumberField
                          label={`${scale(point.cards)} 的可用度目标（%）`}
                          value={point.target}
                          factor={100}
                          min={0.01}
                          max={0.99999}
                          digits={3}
                          suffix="%"
                          width={104}
                          onCommit={(v) =>
                            update((d) => {
                              d.scenario.targetCurve[at].target = v;
                              syncTarget(d);
                            })
                          }
                        />
                      </td>
                      <td className="is-num">
                        {(loadPerTenThousand(point) * 1000).toFixed(3)} ‰
                      </td>
                      <td>
                        <button
                          className="rw-icon-button"
                          aria-label={`删除 ${scale(point.cards)} 的目标`}
                          title="删除"
                          onClick={() =>
                            update((d) => {
                              d.scenario.targetCurve.splice(at, 1);
                              syncTarget(d);
                            })
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button
            className="rw-button"
            disabled={curve.length >= 12}
            onClick={() =>
              update((d) => {
                const used = new Set(
                  d.scenario.targetCurve.map((p) => p.cards),
                );
                let next = d.scenario.cards;
                while (used.has(next)) next = Math.round(next * 2);
                d.scenario.targetCurve.push({
                  cards: next,
                  target:
                    targetFromCurve(d.scenario.targetCurve, next) ??
                    d.scenario.target,
                });
              })
            }
          >
            <Plus size={15} aria-hidden />
            添加一个规模
          </button>
          {fromCurve !== null && Math.abs(fromCurve - target) > 1e-9 && (
            <p className="rw-alert is-warn">
              按上表换算，{scale(cards)}的目标是 {percent(fromCurve)}
              ，与当前目标 {percent(target)} 不同。
              <button
                className="rw-link"
                onClick={() => update((d) => syncTarget(d))}
              >
                改用换算值
              </button>
            </p>
          )}
          <div className="rw-explain is-inline">
            <p>
              <strong>目标为什么不随规模线性变化。</strong>
              故障次数与卡数成正比，所以损失负荷 r = 1/A − 1
              与规模成正比，而不是可用度本身：
            </p>
            <Formula>A(N) = 1 / (1 + k · N)</Formula>
            <p>
              k
              是每张卡带来的损失负荷，代表一个可靠性水平。把上表各行换算成“每万卡损失负荷”就能直接比较：
              {curve.length >= 2 &&
                `${scale(curve[0].cards)}的 ${percent(curve[0].target)} 与 ${scale(curve[curve.length - 1].cards)}的 ${percent(curve[curve.length - 1].target)}，对应 ${(loadPerTenThousand(curve[0]) * 1000).toFixed(2)}‰ 与 ${(loadPerTenThousand(curve[curve.length - 1]) * 1000).toFixed(2)}‰，${
                  Math.abs(
                    loadPerTenThousand(curve[0]) /
                      loadPerTenThousand(curve[curve.length - 1]) -
                      1,
                  ) < 0.15
                    ? "两者几乎相同，说明是同一个单卡可靠性水平在不同规模下的体现。"
                    : "两者不同，说明不同规模对单卡可靠性的要求不一样。"
                }`}
              其它规模的目标按 k 对规模的对数插值得到，表外沿用端点的 k。
            </p>
          </div>
        </div>
        <div>
          <LineChart
            label="规模与可用度目标"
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
                points: chart
                  .filter((p) => p.target !== null)
                  .map((p) => ({ x: p.cards, y: p.target! })),
                marks: curve.map((p) => ({ x: p.cards, y: p.target })),
              },
            ]}
          />
          <p className="rw-hint">
            目标随规模的变化：圆点是上表给定的目标，其余规模按对数插值。规模越大故障次数越多，同一个单卡可靠性水平对应的可用度越低。现状和改进后在各规模下的曲线到第
            3 步“机制设计”里看。
          </p>
        </div>
      </div>
    </section>
  );
}
