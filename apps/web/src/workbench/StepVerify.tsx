import { useState } from "react";
import { Play, RefreshCw } from "lucide-react";
import {
  auditLibraryMeasures,
  originKindNames,
  type SimulationSummary,
  type UncertaintyResult,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import { count, duration, hours, percent, points, scale } from "./format";
import { Disclosure, NumberField, Status, useTooltip, type Tone } from "./ui";
import { OriginChip } from "./Sources";

const tones: Record<"pass" | "warn" | "fail", Tone> = {
  pass: "good",
  warn: "warn",
  fail: "bad",
};
const verdictText = {
  pass: ["验证通过", "仿真确认所选设计达到目标，各项判定全部通过。"],
  warn: [
    "数值达标，仍有待确认项",
    "仿真结果没有否定这套设计，但下面标出的事项需要在交付前确认。",
  ],
  fail: ["验证未通过", "所选设计在仿真中没有达到要求，请回到第 3 步调整。"],
} as const;

export default function StepVerify() {
  const {
      model,
      analysis,
      update,
      verification,
      stale: parametersChanged,
      verifying,
      runVerification,
      goto,
    } = useWorkbench(),
    [trials, setTrials] = useState(verification?.trials ?? 2000),
    [fixedSeed, setFixedSeed] = useState(false),
    [seed, setSeed] = useState(verification?.seed ?? 20261117);
  const target = model.scenario.target,
    result = verification;
  const invalidRecovery = auditLibraryMeasures(model).some(
    (issue) => model.measures.find((m) => m.id === issue.id)?.enabled,
  );
  const stale = parametersChanged || invalidRecovery;
  // 备卡冗余和公共开销按占比给预算。方案的可用度高于目标时运行时间更长，同样的占比折成小时会略多，不算超出
  const uptimeOf = (system: { availability: number; overhead?: number }) =>
      model.scenario.hours * system.availability,
    overheadShare =
      analysis.design.system.overheadLossHours /
      (analysis.design.system.overheadLossHours +
        uptimeOf(analysis.design.system)),
    budgetShare =
      analysis.allocation.overheadLossHours /
      (analysis.allocation.overheadLossHours +
        model.scenario.hours * model.scenario.target),
    overheadNote =
      overheadShare <= budgetShare + 1e-6
        ? analysis.design.system.overheadLossHours >
          analysis.allocation.overheadLossHours * 1.0001
          ? `占比 ${percent(overheadShare)}，不高于预算的 ${percent(budgetShare)}；方案可用度高于目标、运行时间更长，折成小时略多`
          : `占比 ${percent(overheadShare)}，在预算内`
        : `占比 ${percent(overheadShare)}，高于预算的 ${percent(budgetShare)}`;

  return (
    <div className="rw-stack">
      {invalidRecovery && (
        <p className="rw-alert is-warn" role="status">
          恢复阶段节省被旧库误写为整段恢复时长，以下旧验证不再作为达标证据。请在机制设计页修正口径后重新验证；历史记录保留。
        </p>
      )}
      <section className="rw-card rw-verify-run" aria-label="运行验证">
        <div>
          <h2>蒙特卡洛仿真</h2>
          <p className="rw-hint">
            前三步用的是解析公式。这里换一种算法：逐个模拟故障的发生、检出和恢复，重复很多个评估窗口，看所选设计在随机波动下能否达标；再把输入按来源的可靠程度上下浮动，看结论稳不稳。
          </p>
        </div>
        <div className="rw-verify-controls">
          <label>
            <span>仿真窗口数</span>
            <NumberField
              label="仿真窗口数"
              value={trials}
              min={100}
              max={20000}
              digits={0}
              width={104}
              onCommit={(v) => setTrials(Math.round(v))}
            />
          </label>
          <label>
            <span>窗口达标比例要求</span>
            <NumberField
              label="窗口达标比例要求（%）"
              value={model.scenario.passRatio}
              factor={100}
              min={0}
              max={1}
              digits={1}
              suffix="%"
              width={96}
              onCommit={(v) => update((d) => void (d.scenario.passRatio = v))}
            />
          </label>
          <label className="rw-check">
            <input
              type="checkbox"
              checked={fixedSeed}
              onChange={(e) => setFixedSeed(e.target.checked)}
            />
            <span>指定随机种子（用于复现）</span>
          </label>
          {fixedSeed && (
            <NumberField
              label="随机种子"
              value={seed}
              min={0}
              max={4294967295}
              digits={0}
              width={132}
              onCommit={(v) => setSeed(Math.round(v))}
            />
          )}
          <button
            className="rw-button is-primary is-large"
            disabled={verifying}
            onClick={() =>
              void runVerification({ trials, ...(fixedSeed ? { seed } : {}) })
            }
          >
            {result ? (
              <RefreshCw size={16} aria-hidden />
            ) : (
              <Play size={16} aria-hidden />
            )}
            {verifying ? "正在仿真…" : result ? "重新验证" : "运行仿真验证"}
          </button>
        </div>
      </section>

      {!result && (
        <section className="rw-card rw-empty-state">
          <h2>还没有验证记录</h2>
          <p>
            当前设计的解析结果是 {percent(analysis.design.system.availability)}
            ，目标 {percent(target)}
            。运行验证后，这里会给出仿真均值、置信区间、窗口达标比例，以及是否通过的逐项判定。
          </p>
        </section>
      )}

      {result && (
        <>
          {stale && (
            <p className="rw-alert is-warn" role="status">
              下面是第 {result.sequence}{" "}
              次验证的结果，之后参数已经修改。请重新验证，结论才对应当前设计。
            </p>
          )}
          <section
            className={
              "rw-verdict is-" + (stale ? "idle" : tones[result.verdict])
            }
            aria-label="验证结论"
          >
            <Status tone={stale ? "idle" : tones[result.verdict]}>
              {invalidRecovery
                ? "旧结论已撤回"
                : stale
                  ? "结果已过期"
                  : verdictText[result.verdict][0]}
            </Status>
            <p>
              {stale
                ? "参数修改后尚未重新验证。"
                : verdictText[result.verdict][1]}
            </p>
            <small>
              第 {result.sequence} 次验证 ·{" "}
              {new Date(result.createdAt).toLocaleString("zh-CN")} ·{" "}
              {count(result.trials)} 个窗口 · 随机种子 {result.seed}
            </small>
          </section>

          <section className="rw-stats" aria-label="仿真结果">
            <div className="rw-stat is-lead">
              <span>设计后 · 仿真均值</span>
              <strong>{percent(result.design.mean)}</strong>
              <small>
                95% 置信区间 {percent(result.design.interval[0])} –{" "}
                {percent(result.design.interval[1])}
              </small>
            </div>
            <div className="rw-stat">
              <span>达到目标的窗口</span>
              <strong>{percent(result.design.passRatio, 1)}</strong>
              <small>
                要求不低于 {percent(model.scenario.passRatio, 0)}
                {result.design.passInterval &&
                  ` · 95% 区间 ${percent(result.design.passInterval[0], 1)}–${percent(result.design.passInterval[1], 1)}`}
              </small>
            </div>
            <div className="rw-stat">
              <span>较差的窗口（第 5 百分位）</span>
              <strong>{percent(result.design.p05)}</strong>
              <small>中位数 {percent(result.design.p50)}</small>
            </div>
            <div className="rw-stat">
              <span>与解析结果的偏差</span>
              <strong>
                {points(result.design.mean - result.analytic.design)}
              </strong>
              <small>解析值 {percent(result.analytic.design)}</small>
            </div>
            <div className="rw-stat">
              <span>现状 · 仿真均值</span>
              <strong>{percent(result.baseline.mean)}</strong>
              <small>解析值 {percent(result.analytic.baseline)}</small>
            </div>
          </section>

          <div className="rw-grid is-half">
            {result.scales && (
              <section className="rw-card" aria-label="五规模独立验证">
                <h2>五规模独立验证</h2>
                <table className="rw-table">
                  <thead>
                    <tr>
                      <th>规模</th>
                      <th>目标</th>
                      <th>均值 / 95%区间</th>
                      <th>周损失</th>
                      <th>窗口达标比例</th>
                      <th>判断</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.scales.map((s) => (
                      <tr key={s.cards}>
                        <th>{scale(s.cards)}</th>
                        <td>{percent(s.target, 4)}</td>
                        <td>
                          {percent(s.mean, 4)}
                          <br />
                          {percent(s.interval[0], 4)}–
                          {percent(s.interval[1], 4)}
                        </td>
                        <td>{hours(s.weeklyLossHours)}</td>
                        <td>{percent(s.passRatio, 2)}</td>
                        <td>{s.met ? "通过" : "未通过"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            {result.domains && (
              <section className="rw-card" aria-label="固定域独立验证">
                <h2>固定域独立验证</h2>
                <p>
                  每个域独立仿真，不使用其他域停机造成的暴露减少抵扣本域要求。
                </p>
                <table className="rw-table">
                  <thead>
                    <tr>
                      <th>规模 / 域</th>
                      <th>目标</th>
                      <th>均值</th>
                      <th>95%区间下限</th>
                      <th>判断</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.domains.map((d) => (
                      <tr key={d.id + d.cards}>
                        <th>
                          {scale(d.cards)} / {d.name}
                        </th>
                        <td>{percent(d.target, 5)}</td>
                        <td>{percent(d.mean, 5)}</td>
                        <td>{percent(d.interval[0], 5)}</td>
                        <td>{d.met ? "通过" : "未通过"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            <section className="rw-card" aria-label="窗口可用度分布">
              <h2>各窗口可用度的分布</h2>
              <PassBar
                summary={result.design}
                target={result.target}
                required={model.scenario.passRatio}
              />
              <Histogram summary={result.design} target={result.target} />
              <p className="rw-hint">
                每根柱子是可用度落在该区间的窗口数。多数窗口的损失是很多次小故障相加，所以主体接近正态（虚线是按主体的中位数和标准差画的正态参考）。
                {result.design.histogramTail > 0 &&
                  `另有 ${result.design.histogramTail} 个窗口（${percent(result.design.histogramTail / result.design.trials, 1)}）低于 ${percent(result.design.histogram[0].from)}，最低 ${percent(result.design.min)}，合成最左边那根斜纹柱：通常是这一周遇到了漏检的静默故障或亚健康，一次就丢掉几个到几十个小时。` +
                    (result.design.mean < result.design.p50
                      ? `这条长尾把均值（${percent(result.design.mean)}）拉到中位数（${percent(result.design.p50)}）以下。`
                      : "")}
                系统 MTBF 仿真值 {duration(result.design.mtbfHours)}（解析{" "}
                {duration(analysis.design.system.mtbfHours)}），单次等效损失{" "}
                {duration(result.design.mttrHours)}（解析{" "}
                {duration(analysis.design.system.mttrHours)}
                ），每个窗口平均 {count(result.design.events, 1)}{" "}
                次打断任务的故障。单次损失里偶尔有几十小时的长尾，仿真值会随种子上下浮动。
              </p>
            </section>
            <section className="rw-card" aria-label="逐项判定">
              <h2>逐项判定</h2>
              <ul className="rw-checks">
                {result.checks.map((check) => (
                  <li key={check.id}>
                    <Status tone={tones[check.state]}>
                      {check.state === "pass"
                        ? "通过"
                        : check.state === "warn"
                          ? "待确认"
                          : "未通过"}
                    </Status>
                    <div>
                      <strong>{check.title}</strong>
                      <p>{check.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
              {result.verdict === "fail" && !stale && (
                <button className="rw-button" onClick={() => goto(2)}>
                  回到第 3 步调整设计
                </button>
              )}
            </section>
          </div>

          {result.uncertainty && (
            <UncertaintyCard
              result={result.uncertainty}
              sampling={result.design.interval}
            />
          )}

          <section className="rw-card" aria-label="各模块预算核验">
            <h2>各模块预算核验</h2>
            <div className="rw-table-wrap">
              <table className="rw-table">
                <thead>
                  <tr>
                    <th>模块</th>
                    <th className="is-num">仿真损失</th>
                    <th className="is-num">解析损失</th>
                    <th className="is-num">分配预算</th>
                    <th>结论</th>
                  </tr>
                </thead>
                <tbody>
                  {result.modules.map((module) => (
                    <tr key={module.id}>
                      <td>{module.name}</td>
                      <td className="is-num is-strong">
                        {hours(module.simulatedLossHours)}
                      </td>
                      <td className="is-num">
                        {hours(module.analyticLossHours)}
                      </td>
                      <td className="is-num">{hours(module.budgetHours)}</td>
                      <td>
                        <Status tone={module.withinBudget ? "good" : "bad"}>
                          {module.marginal
                            ? "预算内（差值在抽样误差内）"
                            : module.withinBudget
                              ? "预算内"
                              : "超出 " +
                                hours(
                                  module.simulatedLossHours -
                                    module.budgetHours,
                                )}
                        </Status>
                      </td>
                    </tr>
                  ))}
                  <tr className="rw-row-muted">
                    <td>
                      {analysis.design.system.reserve > 0
                        ? "备卡冗余与公共开销"
                        : "公共开销"}
                    </td>
                    <td className="is-num">
                      {hours(result.design.overheadLossHours)}
                    </td>
                    <td className="is-num">
                      {hours(analysis.design.system.overheadLossHours)}
                    </td>
                    <td className="is-num">
                      {hours(analysis.allocation.overheadLossHours)}
                    </td>
                    <td className="rw-hint">{overheadNote}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <Disclosure title="验证方法与判定标准">
        <div className="rw-explain">
          <ol>
            <li>
              <p>
                <strong>为什么还要仿真。</strong>
                解析公式给出的是长期平均值。实际考核看的是一个个有限的窗口：故障次数有多有少，一次漏检的静默故障可能吃掉大半个窗口。仿真逐个模拟事件过程，既核对平均值有没有算错，也给出窗口之间的波动。
              </p>
            </li>
            <li>
              <p>
                <strong>仿真怎么做。</strong>
                故障按各模式的事件率随机到达（指数间隔）；每次故障按检出率随机决定是否检出；恢复时间取指数分布，回滚重算取均匀分布，漏检后的发现时间取指数分布。时间连续推进，再按窗口切开：一个窗口末尾没做完的恢复顺延到下一个窗口，正式计数前先空跑两个窗口，所以窗口平均值可以直接和解析值比。现状和设计后使用不同的随机数流，每次验证默认更换随机种子。
              </p>
            </li>
            <li>
              <p>
                <strong>它检验了什么，没检验什么。</strong>
                仿真和解析公式共用同一套输入和恢复路径，检验的是公式有没有算错、窗口波动有多大，属于校核（verification）。模型与现网是否相符（确认，validation）要拿实测的中断次数和损失时间来比，目前还没有做。仿真也没有模拟停机期间的并发故障、备用耗尽和共因故障；故障间隔取指数分布是简化，长期平均不受影响，窗口波动会受影响。
              </p>
            </li>
            <li>
              <p>
                <strong>逐项判定。</strong>① 仿真均值的 95%
                置信区间下限不低于目标；② 达到目标的窗口比例不低于要求（比例的
                Wilson 区间下限低于要求时提示待确认）；③
                现状和设计后的仿真均值与解析值的偏差都在抽样误差之内（3
                个标准误）；④ 各模块的仿真损失不超过第 1
                步的分配预算（只有比预算高出 1.96 个标准误以上才算超出）；⑤
                所选措施都有实测证据。前四项是数值判定，第五项提醒：仿真只能说明“参数成立时可以达标”。
                设有固定域约束时，还分别检查五规模系统目标和各固定域独立目标。
              </p>
            </li>
            <li>
              <p>
                <strong>输入不准的影响。</strong>
                仿真的置信区间只反映抽样误差。输入本身不准带来的误差另算：每个输入乘一个随机系数，浮动幅度按它的来源类型取（给定的小，反推和假设的大），全部输入同时浮动后用解析公式重算，得到可用度的区间和达标概率。浮动幅度是约定，不是统计出来的；参数有了实测数据后，把来源改成“实测”，区间会相应收窄。
              </p>
            </li>
          </ol>
        </div>
      </Disclosure>
    </div>
  );
}

/** 达标比例条：全部窗口分成达标、主体里未达标、落在主体左边界以外三段，并标出要求的比例。 */
function PassBar({
  summary,
  target,
  required,
}: {
  summary: SimulationSummary;
  target: number;
  required: number;
}) {
  const trials = summary.trials,
    pass = Math.round(summary.passRatio * trials),
    // 左边界高于目标时（主体整体在目标以上），界外的窗口不一定都未达标，按未达标总数封顶
    outside = Math.min(summary.histogramTail, trials - pass),
    inside = trials - pass - outside,
    share = (n: number) => (n / trials) * 100 + "%";
  return (
    <div
      className="rw-passbar"
      role="img"
      aria-label={`${trials} 个窗口中 ${pass} 个达到目标 ${percent(target)}，占 ${percent(summary.passRatio, 1)}；要求不低于 ${percent(required, 0)}`}
    >
      <p>
        <b>{percent(summary.passRatio, 1)}</b> 的窗口达到目标（{pass} / {trials}
        ），要求不低于 {percent(required, 0)}。
        {trials - pass > 0 &&
          (inside > 0 && outside > 0
            ? `未达到的 ${trials - pass} 个里，${inside} 个在主体里、${outside} 个落在左侧的长尾上。`
            : outside > 0
              ? `未达到的 ${outside} 个都落在左侧的长尾上。`
              : `未达到的 ${inside} 个都在主体里。`)}
      </p>
      <div className="rw-passbar-track">
        <i className="is-pass" style={{ width: share(pass) }} />
        <i className="is-miss" style={{ width: share(inside) }} />
        <i className="is-tail" style={{ width: share(outside) }} />
        <em style={{ left: required * 100 + "%" }}>
          要求 {percent(required, 0)}
        </em>
      </div>
      <div className="rw-legend">
        <span className="rw-key is-pass" />
        达到目标 {count(pass)} 个
        {inside > 0 && (
          <>
            <span className="rw-key is-miss" />
            未达到（主体内）{count(inside)} 个
          </>
        )}
        {outside > 0 && (
          <>
            <span className="rw-key is-tail" />
            未达到（长尾）{count(outside)} 个
          </>
        )}
      </div>
    </div>
  );
}

/** 窗口可用度直方图：达标与未达标的窗口用两种颜色，并标出目标线；左边界以外的长尾单独画一根斜纹柱。 */
function Histogram({
  summary,
  target,
}: {
  summary: SimulationSummary;
  target: number;
}) {
  const tooltip = useTooltip();
  const tail = summary.histogramTail,
    // 长尾占最左边一格，和主体之间留一道断口
    tailSlot = tail > 0 ? 78 : 0;
  const width = 640,
    height = 240,
    axisLeft = 44,
    left = axisLeft + tailSlot,
    right = 16,
    top = 28,
    bottom = 34,
    plotWidth = width - left - right,
    plotHeight = height - top - bottom;
  const // 更早保存的结果把左侧长尾并在最左一箱里：画之前拿出来
    bars = summary.histogram.map((bin, index) =>
      index === 0 && summary.bodyDeviation === undefined
        ? { ...bin, count: Math.max(0, bin.count - tail) }
        : bin,
    ),
    first = bars[0].from,
    binWidth = bars[0].to - bars[0].from,
    low = Math.min(first, target),
    high = Math.max(summary.max, target),
    pad = (high - low) * 0.04 || 0.001,
    // 有长尾柱时横轴从主体左边界起，刻度和那根柱子的“低于 x”对得上
    from = tail > 0 && first <= target ? first : Math.max(0, low - pad),
    to = Math.min(1, high + pad),
    x = (value: number) => left + ((value - from) / (to - from)) * plotWidth,
    // 正态参考：按主体的中位数和标准差，换算成每一箱的期望窗口数
    center = summary.bodyCenter,
    deviation = summary.bodyDeviation,
    reference =
      center !== undefined && deviation !== undefined && deviation > 0
        ? (value: number) =>
            ((summary.trials - tail) *
              binWidth *
              Math.exp(-0.5 * ((value - center) / deviation) ** 2)) /
            (deviation * Math.sqrt(2 * Math.PI))
        : null,
    peak = Math.max(
      ...bars.map((b) => b.count),
      reference && center !== undefined ? reference(center) : 0,
      tail,
      1,
    ),
    step = niceStep(peak),
    top0 = Math.ceil(peak / step) * step,
    y = (value: number) => top + plotHeight - (value / top0) * plotHeight;
  const ticks = Array.from({ length: top0 / step + 1 }, (_, i) => i * step);
  const targetX = x(target),
    labelLeft = targetX > width - 120,
    tailX = axisLeft + 22,
    tailWidth = 24;
  return (
    <figure className="rw-chart">
      <div className="rw-legend">
        <span className="rw-key is-pass" />
        达到目标的窗口
        <span className="rw-key is-miss" />
        未达到目标的窗口
        {tail > 0 && (
          <>
            <span className="rw-key is-tail" />
            左侧长尾（合成一根）
          </>
        )}
        {reference && (
          <>
            <span className="rw-key is-dash" />
            正态参考（主体）
          </>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="窗口可用度直方图"
      >
        <defs>
          <pattern
            id="rw-hist-hatch"
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect className="rw-hist-hatch-back" width="6" height="6" />
            <rect className="rw-hist-hatch-line" width="3" height="6" />
          </pattern>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              className={tick === 0 ? "rw-axis" : "rw-grid-line"}
              x1={axisLeft}
              x2={width - right}
              y1={y(tick)}
              y2={y(tick)}
            />
            <text
              className="rw-tick"
              x={axisLeft - 8}
              y={y(tick) + 4}
              textAnchor="end"
            >
              {tick}
            </text>
          </g>
        ))}
        {tail > 0 && (
          <g>
            <rect
              className="rw-hist-bar is-tail"
              tabIndex={0}
              x={tailX}
              y={y(tail)}
              width={tailWidth}
              height={top + plotHeight - y(tail)}
              rx={3}
              fill="url(#rw-hist-hatch)"
              {...tooltip.bind(
                <>
                  <strong>{tail} 个窗口</strong>
                  <span>
                    可用度低于 {percent(first)}，最低 {percent(summary.min)}
                  </span>
                  <strong>{percent(tail / summary.trials, 1)}</strong>
                  <span>占全部窗口</span>
                </>,
              )}
            />
            <text
              className="rw-hist-tail"
              x={tailX + tailWidth / 2}
              y={y(tail) - 5}
              textAnchor="middle"
            >
              {tail} 个
            </text>
            <text
              className="rw-tick"
              x={tailX + tailWidth / 2}
              y={height - 10}
              textAnchor="middle"
            >
              低于 {percent(first, 1)}
            </text>
            {/* 断口：长尾这一格和主体的横轴不连续 */}
            <path
              className="rw-hist-break"
              d={`M${left - 12},${top + plotHeight + 5}l5,-10M${left - 6},${top + plotHeight + 5}l5,-10`}
            />
          </g>
        )}
        {bars.map((bin, index) => {
          if (!bin.count) return null;
          const x0 = x(bin.from),
            x1 = x(bin.to),
            barWidth = Math.max(1, Math.min(24, x1 - x0 - 2)),
            barX = (x0 + x1) / 2 - barWidth / 2,
            barY = y(bin.count),
            barHeight = top + plotHeight - barY,
            radius = Math.min(4, barWidth / 2, barHeight),
            pass = (bin.from + bin.to) / 2 >= target;
          return (
            <path
              key={index}
              className={"rw-hist-bar " + (pass ? "is-pass" : "is-miss")}
              tabIndex={0}
              d={`M${barX},${barY + barHeight}V${barY + radius}q0,${-radius} ${radius},${-radius}h${barWidth - 2 * radius}q${radius},0 ${radius},${radius}V${barY + barHeight}z`}
              {...tooltip.bind(
                <>
                  <strong>{bin.count} 个窗口</strong>
                  <span>
                    可用度 {percent(bin.from)} – {percent(bin.to)}
                  </span>
                  <strong>{percent(bin.count / summary.trials, 1)}</strong>
                  <span>占全部窗口</span>
                </>,
              )}
            />
          );
        })}
        {reference && (
          <path
            className="rw-hist-reference"
            d={Array.from({ length: 97 }, (_, i) => {
              const value = first + (i / 96) * (summary.max - first);
              return `${i ? "L" : "M"}${x(value).toFixed(1)},${y(reference(value)).toFixed(1)}`;
            }).join("")}
          />
        )}
        <line
          className="rw-target-line"
          x1={targetX}
          x2={targetX}
          y1={top - 8}
          y2={top + plotHeight}
        />
        <text
          className="rw-target-label"
          x={targetX + (labelLeft ? -6 : 6)}
          y={top - 12}
          textAnchor={labelLeft ? "end" : "start"}
        >
          目标 {percent(target)}
        </text>
        {[from, (from + to) / 2, to].map((value, index) => (
          <text
            key={index}
            className="rw-tick"
            x={x(value)}
            y={height - 10}
            textAnchor={index === 0 ? "start" : index === 2 ? "end" : "middle"}
          >
            {percent(value)}
          </text>
        ))}
      </svg>
      {tooltip.node}
    </figure>
  );
}

function niceStep(peak: number) {
  const rough = peak / 4,
    power = 10 ** Math.floor(Math.log10(Math.max(rough, 1))),
    ratio = rough / power;
  return Math.max(
    1,
    (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * power,
  );
}

const spreadText = (value: number) => "±" + Math.round(value * 100) + "%";

/** 输入不确定性：输入按来源类型浮动时，可用度落在哪个区间、达标概率多大、最敏感的是哪几项。 */
function UncertaintyCard({
  result,
  sampling,
}: {
  result: UncertaintyResult;
  sampling: [number, number];
}) {
  const { showSources } = useWorkbench(),
    { design, baseline, target } = result,
    low = Math.min(...result.drivers.map((d) => d.low), design.p05, target),
    high = Math.max(...result.drivers.map((d) => d.high), design.p95, target),
    pad = (high - low) * 0.06 || 0.001,
    from = low - pad,
    to = high + pad,
    at = (value: number) => ((value - from) / (to - from)) * 100 + "%",
    weak = result.byKind
      .filter(
        (k) =>
          k.kind === "derived" || k.kind === "assumed" || k.kind === "none",
      )
      .reduce((sum, k) => sum + k.share, 0),
    kinds = [...new Set(Object.entries(result.spreads).map(([, v]) => v))].sort(
      (a, b) => a - b,
    );
  return (
    <section className="rw-card" aria-label="输入不确定性">
      <div className="rw-card-head">
        <h2>输入不准对结论影响多大</h2>
        <button className="rw-source-link" onClick={() => showSources()}>
          各项输入的来源
        </button>
      </div>
      <p className="rw-lead">
        把 {result.inputs} 组输入同时上下浮动（幅度按来源类型取），重算{" "}
        {count(result.samples)} 次：设计后可用度有 90% 的把握落在{" "}
        <b>
          {percent(design.p05)} – {percent(design.p95)}
        </b>
        ，达到目标 {percent(target)} 的概率{" "}
        <b>{percent(result.passProbability, 0)}</b>
        。作为对照，上面仿真的置信区间（{percent(sampling[0])} –{" "}
        {percent(sampling[1])}）只反映抽样误差。现状相应落在{" "}
        {percent(baseline.p05)} – {percent(baseline.p95)}。
      </p>
      <div
        className="rw-tornado"
        role="img"
        aria-label="对设计后可用度影响最大的输入"
      >
        <div className="rw-tornado-axis">
          <span />
          <div>
            <i className="is-target" style={{ left: at(target) }}>
              <em>目标 {percent(target)}</em>
            </i>
            <i className="is-nominal" style={{ left: at(design.nominal) }}>
              <em>方案 {percent(design.nominal)}</em>
            </i>
          </div>
        </div>
        {result.drivers
          .filter((d) => d.high - d.low >= 0.00005)
          .map((driver) => (
            <div key={driver.id} className="rw-tornado-row">
              <span title={driver.label}>
                {driver.label}
                <small>
                  <OriginChip kind={driver.kind} /> {spreadText(driver.spread)}
                </small>
              </span>
              <div>
                <i className="is-target" style={{ left: at(target) }} />
                <i
                  className="is-nominal"
                  style={{ left: at(design.nominal) }}
                />
                <b
                  className={driver.low < target ? "is-cross" : ""}
                  style={{
                    left: at(driver.low),
                    width: `calc(${at(driver.high)} - ${at(driver.low)})`,
                  }}
                />
                <small style={{ left: at(driver.high) }}>
                  {percent(driver.low)} – {percent(driver.high)}
                </small>
              </div>
            </div>
          ))}
      </div>
      <p className="rw-hint">
        每一行是只把这一项输入推到浮动范围两端、其余不动时，设计后可用度的变化范围；越靠上影响越大。
        {weak > 0.005 &&
          `结论的波动里约 ${percent(weak, 0)} 来自反推或假设的输入——优先把最靠上的几项换成实测数据。`}
        浮动幅度（{kinds.map(spreadText).join("、")}）：
        {(
          Object.entries(result.spreads) as [
            keyof typeof originKindNames | "none",
            number,
          ][]
        )
          .filter(([kind]) => result.byKind.some((k) => k.kind === kind))
          .map(
            ([kind, value]) =>
              `${kind === "none" ? "未登记" : originKindNames[kind]} ${spreadText(value)}`,
          )
          .join("，")}
        。这些幅度是约定，不是统计出来的；比例类参数浮动的是差的那一部分（失败率、漏检率）。
      </p>
    </section>
  );
}
