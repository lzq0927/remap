import { useMemo, useState } from "react";
import {
  layerOf,
  measureCategoryNames,
  measureScaleStudy,
} from "../../../../packages/core/src/index";
import { measureCurveSvg } from "./measure-curve";
import { useWorkbench } from "./Workbench";
import { percent, percentAgainst, points, hours, scale } from "./format";

export default function MeasureScaleCharts() {
  const { model, analysis } = useWorkbench(),
    [direction, setDirection] = useState("all"),
    [expanded, setExpanded] = useState(false);
  const study = useMemo(() => measureScaleStudy(model), [model]);
  // 排序和标题里的“单项收益”看当前任务的规模；当前规模不在五档里时看最接近的一档
  const focus = study.rows.reduce(
      (best, row, index) =>
        Math.abs(row.cards - model.scenario.cards) <
        Math.abs(study.rows[best].cards - model.scenario.cards)
          ? index
          : best,
      0,
    ),
    focusName = scale(study.rows[focus].cards);
  const filtered = study.measures
    .filter((m) => direction === "all" || m.direction === direction)
    .sort(
      (a, b) =>
        b.points[focus].gainPp - a.points[focus].gainPp ||
        a.id.localeCompare(b.id),
    );
  return (
    <section className="rw-card" aria-label="逐措施跨规模收益">
      <div className="rw-card-head">
        <h2>每项措施在不同规模下单独值多少 · 按{focusName}的收益排序</h2>
        <label className="rw-inline-select">
          <span>显示</span>
          <select
            aria-label="收益曲线措施分类"
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
          >
            <option value="all">全部措施</option>
            <option value="mtbf">组件级（让故障更少）</option>
            <option value="mttr">系统级（让每次损失更小）</option>
          </select>
        </label>
      </div>
      <p className="rw-hint">
        每条曲线只启用这一项措施，其余保持现状；阴影是它单独带来的可用度提升，各项之间有重叠，不能相加。只降故障率的措施另列“按现状的恢复方式和运行时间能避免的部件损失”：故障少了运行时间变长，剩下的故障暴露得更多，所以它比整系统的净收益略大。
      </p>
      {study.mtbfOnly.ids.length > 0 && (
        <div className="rw-note" aria-label="仅MTBF措施收益">
          <b>
            只做已选的 {study.mtbfOnly.ids.length}{" "}
            项降故障率措施、恢复方式保持现状：
          </b>
          {scale(study.mtbfOnly.cards)}可用度 {percent(study.mtbfOnly.baseline)}{" "}
          → {percent(study.mtbfOnly.availability)}，每周少损失{" "}
          {hours(study.mtbfOnly.savedHours)}。
        </div>
      )}
      <div className="rw-table-wrap">
        <table className="rw-table">
          <thead>
            <tr>
              <th>规模</th>
              <th>可用度目标</th>
              <th>每周允许损失</th>
              <th>现状</th>
              <th>所选方案</th>
              <th>是否达标</th>
            </tr>
          </thead>
          <tbody>
            {study.rows.map((r) => (
              <tr key={r.cards}>
                <th>{scale(r.cards)}</th>
                <td>{percent(r.target)}</td>
                <td>{hours(r.targetLossHours)}</td>
                <td>
                  {percent(r.baseline)} / {hours(r.baselineLossHours)}
                </td>
                <td>
                  {percentAgainst(r.combination, r.target)} /{" "}
                  {hours(r.combinationLossHours)}
                </td>
                <td>{r.met ? "达标" : "未达标"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(expanded ? filtered : filtered.slice(0, 6)).map((m, i) => {
        const last = m.points.at(-1)!,
          at = m.points[focus],
          contribution = analysis.contributions.items.find(
            (c) => c.id === m.id,
          );
        return (
          <article
            key={m.id}
            className="rw-scale-measure"
            data-scale-measure={m.id}
          >
            <h3>
              {i + 1}. {m.name}{" "}
              <span>
                {layerOf(m.category) === "component"
                  ? "组件级"
                  : "系统级 · " + measureCategoryNames[m.category]}
              </span>
            </h3>
            <p>
              {focusName}只做这一项：<b>{points(at.gainPp / 100)}</b>
              ，每周少损失 <b>{hours(at.savedHours)}</b>
              {at.fixedExposureSavedHours !== null && (
                <>
                  {" "}
                  · 按现状的恢复方式和运行时间，避免的部件损失{" "}
                  <b>{hours(at.fixedExposureSavedHours)}</b>
                </>
              )}
            </p>
            <p>
              {m.mtbfOnlyShapleyPp !== null && (
                <>
                  只在已选的降故障率措施之间分摊（{scale(study.mtbfOnly.cards)}
                  ）：{points(m.mtbfOnlyShapleyPp / 100)}；{" "}
                </>
              )}
              在当前方案的全部措施之间分摊（{scale(model.scenario.cards)}）：
              {m.enabled
                ? points(contribution?.shapley ?? 0)
                : "没有纳入当前方案"}
            </p>
            <div
              className="rw-scale-curve"
              dangerouslySetInnerHTML={{ __html: measureCurveSvg(m) }}
            />
            <details>
              <summary>五个规模的数值</summary>
              <table className="rw-table">
                <thead>
                  <tr>
                    <th>规模</th>
                    <th>只做这一项的可用度</th>
                    <th>每周损失</th>
                    <th>提升</th>
                    <th>每周少损失</th>
                    {last.fixedExposureSavedHours !== null && (
                      <th>按现状运行时间避免的部件损失</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {m.points.map((p) => (
                    <tr key={p.cards}>
                      <td>{scale(p.cards)}</td>
                      <td>{percent(p.availability)}</td>
                      <td>{hours(p.lossHours)}</td>
                      <td>{points(p.gainPp / 100)}</td>
                      <td>{hours(p.savedHours)}</td>
                      {p.fixedExposureSavedHours !== null && (
                        <td>{hours(p.fixedExposureSavedHours)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </article>
        );
      })}
      {filtered.length > 6 && (
        <button className="rw-button" onClick={() => setExpanded(!expanded)}>
          {expanded ? "收起" : `展开全部 ${filtered.length} 项措施的曲线`}
        </button>
      )}
    </section>
  );
}
