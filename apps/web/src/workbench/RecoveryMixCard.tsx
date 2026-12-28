import { useMemo } from "react";
import {
  applyMeasures,
  measureAvailable,
  recoveryClassOf,
  recoveryLevels,
  recoveryMix,
  type RecoveryLevel,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import { recoveryLevelNames, recoveryLevelNotes } from "./names";
import { duration, frequency, percent } from "./format";
import { Disclosure } from "./ui";

const colors: Record<RecoveryLevel, string> = {
  replay: "#1baf7a",
  process: "#2a78d6",
  elastic: "#eda100",
  restart: "#eb6834",
  manual: "#b42318",
};
const share = (value: number) =>
  value === 0
    ? "0%"
    : percent(value, value < 0.001 ? 3 : value < 0.0995 ? 2 : 1);

/**
 * 恢复方式统计（组网口径）：每次故障最后靠哪一级恢复。
 * 降单次损失的措施按它改的那一级归类，旁边标出经它这一级处理的故障占全部故障的比例。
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
    // 措施按它改的恢复级别归类；经它处理的故障 = 它作用的故障模式里在这一级恢复的那部分
    measures = model.measures
      .filter((m) => m.enabled && measureAvailable(model, m))
      .map((m) => ({ measure: m, level: recoveryClassOf(m) }))
      .filter(
        (entry): entry is typeof entry & { level: RecoveryLevel } =>
          !!entry.level &&
          (recoveryLevels as readonly string[]).includes(entry.level),
      )
      .map(({ measure, level }) => ({
        id: measure.id,
        name: measure.name,
        level,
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
    interrupts = (mix: typeof before) =>
      mix.rate - (mix.levels.find((l) => l.level === "replay")?.rate ?? 0),
    modes = [...now.modes]
      .filter((mode) => mode.rate > 0)
      .sort((a, b) => b.rate - a.rate);

  return (
    <section className="rw-card" aria-label="恢复方式统计">
      <div className="rw-card-head">
        <h2>恢复方式统计：每次故障最后靠哪一级恢复</h2>
        <span className="rw-muted">
          全部故障 {weekly(before.rate)}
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
                  .map(
                    (l) => `${recoveryLevelNames[l.level]} ${share(l.share)}`,
                  )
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
                      `${recoveryLevelNames[l.level]} ${percent(l.share, 0)}`}
                  </i>
                ))}
            </div>
          </div>
        ))}
      </div>
      <div className="rw-table-wrap">
        <table className="rw-table">
          <thead>
            <tr>
              <th>恢复方式</th>
              <th className="is-num">处理的故障占比</th>
              <th className="is-num">次数</th>
              <th className="is-num">每次等效损失</th>
              <th className="is-num">占故障损失</th>
              {compare && <th>对应措施（经它处理的故障占比）</th>}
            </tr>
          </thead>
          <tbody>
            {recoveryLevels.map((level) => {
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
                    {recoveryLevelNames[level]}
                    <small className="rw-mix-note">
                      {recoveryLevelNotes[level]}
                    </small>
                  </th>
                  <td className="is-num">
                    {cell(pair(share(b.share), share(a.share)))}
                  </td>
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
                    <td>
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
        恢复链按粒度从小到大依次尝试，前一级成功就此恢复，失败才走下一级；一次故障的全部损失（发现故障的等待、前面各级白费的时间、回滚重算）都记在它最后恢复的那一级上，各级损失相加等于系统的故障损失。无感恢复不打断任务，不计入系统
        MTBF（现状 {duration(analysis.baseline.system.mtbfHours)}
        {compare && `，方案后 ${duration(analysis.design.system.mtbfHours)}`}
        ），它的“等效损失”是降速期间的性能损失
        {compare &&
          "。“对应措施”只列已启用、改恢复链参数的措施；只改检出率、检测时间或故障率的措施不属于某一级恢复，不在这张表里"}
        。
      </p>
      <Disclosure title="按故障模式看：每种故障最后靠哪一级恢复">
        <div className="rw-table-wrap">
          <table className="rw-table">
            <thead>
              <tr>
                <th>故障模式</th>
                <th className="is-num">次数</th>
                {recoveryLevels.map((level) => (
                  <th key={level} className="is-num">
                    {recoveryLevelNames[level]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {modes.map((mode) => {
                const module = model.modules.find(
                    (m) => m.id === mode.moduleId,
                  ),
                  base = before.modes.find((m) => m.id === mode.id);
                return (
                  <tr key={mode.id}>
                    <th>
                      {module?.name} · {mode.name}
                    </th>
                    <td className="is-num">{weekly(mode.rate)}</td>
                    {recoveryLevels.map((level) => (
                      <td key={level} className="is-num">
                        {compare && base && (
                          <span className="rw-muted">
                            {share(base.shares[level])} →{" "}
                          </span>
                        )}
                        {mode.shares[level] > 0 ? (
                          <b>{share(mode.shares[level])}</b>
                        ) : (
                          share(0)
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="rw-hint">
          {compare
            ? "每格是“现状 → 方案后”在这一级恢复的比例，一行相加为 100%。次数按方案后的故障率计。"
            : "每格是现状下在这一级恢复的比例，一行相加为 100%。"}
          不同的故障对象走的恢复方式不同：在“基础库配置”里改某个故障模式的恢复阶梯，或在第
          3 步改措施作用的故障模式，这张表随之变化。
        </p>
      </Disclosure>
    </section>
  );
}
