import { Fragment, useMemo } from "react";
import {
  applyMeasures,
  measureAvailable,
  quietName,
  quietNote,
  recoveryClassOf,
  recoveryClasses,
  recoveryMix,
  topologyInputs,
  type RecoveryClassKey,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import { recoveryLevelNames, recoveryLevelNotes } from "./names";
import { duration, frequency, percent } from "./format";
import { Disclosure } from "./ui";

const colors: Record<RecoveryClassKey, string> = {
  quiet: "#1baf7a",
  replay: "#2a78d6",
  process: "#7a5af8",
  elastic: "#eda100",
  restart: "#eb6834",
  manual: "#b42318",
};
const nameOf = (key: RecoveryClassKey) =>
  key === "quiet" ? quietName : recoveryLevelNames[key];
const noteOf = (key: RecoveryClassKey) =>
  key === "quiet" ? quietNote : recoveryLevelNotes[key];
const share = (value: number) =>
  value === 0
    ? "0%"
    : percent(value, value < 0.001 ? 3 : value < 0.0995 ? 2 : 1);

/**
 * 恢复方式统计（组网口径）：每次故障最后以哪种方式恢复——无感恢复，或恢复链上的某一级。
 * 降单次损失的措施按它管的恢复方式归类，旁边标出经它处理的故障占全部故障的比例；
 * 再往下是部件、故障与措施的对应表。
 */
export default function RecoveryMixCard({
  compare = true,
}: {
  /** 同时给出第 3 步方案生效后的结果和对应措施。 */
  compare?: boolean;
}) {
  const { model, analysis } = useWorkbench(),
    before = useMemo(
      () => recoveryMix(model, applyMeasures(model, new Set())),
      [model],
    ),
    after = useMemo(() => recoveryMix(model), [model]);
  if (!model.topology) return null;
  const now = compare ? after : before,
    weekly = (rate: number) => frequency(rate * 168),
    // 用户给过恢复方式占比的组网：并排列出来对照
    given = compare
      ? topologyInputs.recoveryTargets[model.topology.preset]
      : undefined,
    // 措施按它管的恢复方式归类；经它处理的故障 = 它作用的故障模式里以这种方式恢复的那部分
    measures = model.measures
      .filter((m) => m.enabled && measureAvailable(model, m))
      .map((m) => ({ measure: m, level: recoveryClassOf(m) }))
      .filter(
        (entry): entry is typeof entry & { level: RecoveryClassKey } =>
          !!entry.level &&
          (recoveryClasses as readonly string[]).includes(entry.level),
      )
      .map(({ measure, level }) => ({
        id: measure.id,
        name: measure.name,
        level,
        modeIds: measure.modeIds,
        share:
          after.rate > 0
            ? after.modes
                .filter((mode) => measure.modeIds.includes(mode.id))
                .reduce(
                  (sum, mode) => sum + mode.rate * mode.shares[level],
                  0,
                ) / after.rate
            : 0,
      })),
    // 管检测的措施（检出率、检测时间）：不属于某种恢复方式，在对应表里用灰点标出
    detectors = model.measures.filter(
      (m) => m.enabled && recoveryClassOf(m) === "detect",
    ),
    interrupts = (mix: typeof before) =>
      mix.rate - (mix.levels.find((l) => l.level === "quiet")?.rate ?? 0),
    modes = [...now.modes]
      .filter((mode) => mode.rate > 0)
      .sort((a, b) => b.rate - a.rate);

  return (
    <section className="rw-card" aria-label="恢复方式统计">
      <div className="rw-card-head">
        <h2>恢复方式统计：每次故障最后以哪种方式恢复</h2>
        <span className="rw-muted">
          全部故障 {weekly(before.rate)}
          {compare && ` → ${weekly(after.rate)}`}
          ，其中打断任务的 {weekly(interrupts(before))}
          {compare && ` → ${weekly(interrupts(after))}`}
        </span>
      </div>
      <div className="rw-mix-bars">
        {(compare
          ? ([
              ["现状", before],
              ["方案后", after],
            ] as const)
          : ([["现状", before]] as const)
        ).map(([label, mix]) => (
          <div key={label} className="rw-mix-bar">
            <span>{label}</span>
            <div
              role="img"
              aria-label={
                label +
                "：" +
                mix.levels
                  .map((l) => `${nameOf(l.level)} ${share(l.share)}`)
                  .join("，")
              }
            >
              {mix.levels
                .filter((l) => l.share > 0)
                .map((l) => (
                  <i
                    key={l.level}
                    style={{
                      width: l.share * 100 + "%",
                      background: colors[l.level],
                    }}
                  >
                    {l.share >= 0.08 &&
                      `${nameOf(l.level)} ${percent(l.share, 0)}`}
                  </i>
                ))}
            </div>
          </div>
        ))}
      </div>
      <div className="rw-table-wrap">
        <table className="rw-table" aria-label="各种恢复方式的占比">
          <thead>
            <tr>
              <th>恢复方式</th>
              <th className="is-num">处理的故障占比</th>
              {given && <th className="is-num">给定占比</th>}
              <th className="is-num">次数</th>
              <th className="is-num">每次等效损失</th>
              <th className="is-num">占故障损失</th>
              {compare && <th>对应措施（经它处理的故障占比）</th>}
            </tr>
          </thead>
          <tbody>
            {recoveryClasses.map((level) => {
              const b = before.levels.find((l) => l.level === level)!,
                a = after.levels.find((l) => l.level === level)!,
                own = measures.filter((m) => m.level === level),
                pair = (from: string, to: string): string | [string, string] =>
                  compare ? [from, to] : from,
                cell = (value: string | [string, string]) =>
                  typeof value === "string" ? (
                    value
                  ) : (
                    <>
                      <span className="rw-muted">{value[0]} → </span>
                      <b>{value[1]}</b>
                    </>
                  );
              return (
                <tr key={level}>
                  <th>
                    <span
                      className="rw-mix-dot"
                      style={{ background: colors[level] }}
                    />
                    {nameOf(level)}
                    <small className="rw-mix-note">{noteOf(level)}</small>
                  </th>
                  <td className="is-num">
                    {cell(pair(share(b.share), share(a.share)))}
                  </td>
                  {given && (
                    <td className="is-num">
                      {given[level] === undefined
                        ? "—"
                        : level === "elastic"
                          ? "0~1%"
                          : percent(given[level]!, 0)}
                    </td>
                  )}
                  <td className="is-num">
                    {cell(pair(weekly(b.rate), weekly(a.rate)))}
                  </td>
                  <td className="is-num">
                    {cell(
                      pair(
                        b.rate > 0 ? duration(b.mttrHours) : "—",
                        a.rate > 0 ? duration(a.mttrHours) : "—",
                      ),
                    )}
                  </td>
                  <td className="is-num">
                    {cell(pair(share(b.lossShare), share(a.lossShare)))}
                  </td>
                  {compare && (
                    <td className="rw-mix-list">
                      {own.length ? (
                        own.map((m) => (
                          <span key={m.id} className="rw-mix-measure">
                            {m.name} <b>{share(m.share)}</b>
                          </span>
                        ))
                      ) : (
                        <span className="rw-muted">—</span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="rw-hint">
        无感恢复接住的故障不打断任务，只有切换或降速期间的性能损失，不计入系统
        MTBF（现状 {duration(analysis.baseline.system.mtbfHours)}
        {compare && `，方案后 ${duration(analysis.design.system.mtbfHours)}`}
        ）；亚健康降速也不打断任务，一并记在无感恢复里。没接住的进恢复链，按粒度从小到大依次尝试，前一级成功就此恢复，失败才走下一级；一次故障的全部损失（发现故障的等待、前面各级白费的时间、回滚重算）都记在它最后恢复的那一类上，各类损失相加等于系统的故障损失。
        {given &&
          "“给定占比”是用户给的这种组网的恢复方式占比，“处理的故障占比”是按下面的对应关系算出来的，两者对不上的地方就是对应关系还要调的地方。"}
        {compare &&
          "“对应措施”只列已启用、管某一种恢复方式的措施；只改检出率、检测时间或故障率的措施不在这张表里。"}
      </p>
      <Disclosure
        title="部件、故障与措施的对应关系：每种故障靠哪种方式、哪项措施恢复"
        defaultOpen={compare}
      >
        <div className="rw-table-wrap">
          <table
            className="rw-table rw-mix-map"
            aria-label="部件故障与措施对应"
          >
            <thead>
              <tr>
                <th>部件 · 故障</th>
                <th className="is-num">次数</th>
                {recoveryClasses.map((level) => (
                  <th key={level} className="is-num">
                    {nameOf(level)}
                  </th>
                ))}
                {compare && <th>管这种故障的措施</th>}
              </tr>
            </thead>
            <tbody>
              {modes.map((mode) => {
                const module = model.modules.find(
                    (m) => m.id === mode.moduleId,
                  ),
                  base = before.modes.find((m) => m.id === mode.id),
                  // 只列真正接住这种故障的措施：对应的恢复方式占到 0.5% 以上
                  own = measures.filter(
                    (m) =>
                      m.modeIds.includes(mode.id) &&
                      mode.shares[m.level] >= 0.005,
                  ),
                  found = detectors.filter((m) => m.modeIds.includes(mode.id));
                return (
                  <tr key={mode.id}>
                    <th>
                      {module?.name}
                      <small className="rw-mix-note">{mode.name}</small>
                    </th>
                    <td className="is-num">
                      {weekly(mode.rate)}
                      <small className="rw-mix-note">
                        {share(now.rate > 0 ? mode.rate / now.rate : 0)}
                      </small>
                    </td>
                    {recoveryClasses.map((level) => (
                      <td key={level} className="is-num">
                        {mode.shares[level] > 0 ? (
                          <b>{share(mode.shares[level])}</b>
                        ) : (
                          <span className="rw-muted">—</span>
                        )}
                        {compare &&
                          base &&
                          base.shares[level] > 0 &&
                          Math.abs(base.shares[level] - mode.shares[level]) >
                            5e-4 && (
                            <small className="rw-mix-note">
                              现状 {share(base.shares[level])}
                            </small>
                          )}
                      </td>
                    ))}
                    {compare && (
                      <td className="rw-mix-list">
                        {found.map((m) => (
                          <span key={m.id} className="rw-mix-measure">
                            <i style={{ background: "#98a2b3" }} />
                            {m.name}
                          </span>
                        ))}
                        {own.length ? (
                          recoveryClasses.map((level) => {
                            const list = own.filter((m) => m.level === level);
                            return list.length ? (
                              <Fragment key={level}>
                                {list.map((m) => (
                                  <span key={m.id} className="rw-mix-measure">
                                    <i style={{ background: colors[level] }} />
                                    {m.name}
                                  </span>
                                ))}
                              </Fragment>
                            ) : null;
                          })
                        ) : found.length ? null : (
                          <span className="rw-muted">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="rw-hint">
          {compare
            ? "每格是方案后这种故障以该方式恢复的比例，一行相加为 100%；与现状不同的格子下面标了现状的比例。次数按方案后的故障率计，下面的小字是占全部故障的比例。最后一列只列接住这种故障 0.5% 以上的措施，圆点颜色对应恢复方式，灰点是管检测的措施。"
            : "每格是现状下这种故障以该方式恢复的比例，一行相加为 100%。次数下面的小字是占全部故障的比例。"}
          哪种故障能靠哪种方式恢复，由措施作用的故障模式和它的成功率决定：在第 3
          步点开措施改“作用的故障模式”和参数，这张表随之变化。
        </p>
      </Disclosure>
    </section>
  );
}
