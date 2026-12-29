import { useMemo } from "react";
import {
  applyMeasures,
  compensatedModeIds,
  measureAvailable,
  quietName,
  quietNote,
  recoveryClassOf,
  recoveryClasses,
  recoveryMix,
  topologyInputs,
  type RecoveryClassKey,
  type RecoveryMix,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import { recoveryLevelNames, recoveryLevelNotes } from "./names";
import { duration, frequency, percent } from "./format";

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

type MixMode = RecoveryMix["modes"][number];
type Named = { id: string; name: string; modeIds: string[] };

/** 一种故障的恢复链：依次列出它会用到的恢复方式、各自恢复了多少，以及是哪项措施。 */
function Chain({
  mode,
  measures,
  detectors,
  shield,
}: {
  mode: MixMode;
  /** 管某一种恢复方式的措施；现状不标措施名。 */
  measures: Array<Named & { level: RecoveryClassKey }>;
  detectors: Named[];
  /** 把这种故障接住、算作 MTBF 补偿的组件级措施。 */
  shield: Named[];
}) {
  const steps = recoveryClasses.filter((level) => mode.shares[level] >= 5e-5),
    found = detectors.filter((m) => m.modeIds.includes(mode.id));
  return (
    <div className="rw-chain">
      {mode.compensated > 0 && (
        <>
          <span className="rw-chain-node is-shield">
            <b>组件级接住 {share(mode.compensated)}</b>
            <small>
              {shield.map((m) => m.name).join("、")}：算作 MTBF
              补偿，不计故障次数
            </small>
          </span>
          <span className="rw-chain-arrow">其余</span>
        </>
      )}
      {found.length > 0 && (
        <>
          <span className="rw-chain-node is-shield">
            <b>检测</b>
            <small>{found.map((m) => m.name).join("、")}</small>
          </span>
          <span className="rw-chain-arrow">→</span>
        </>
      )}
      {steps.map((level, index) => {
        const own = measures.filter(
          (m) => m.level === level && m.modeIds.includes(mode.id),
        );
        return (
          <span key={level} className="rw-chain-step">
            {index > 0 && <span className="rw-chain-arrow">→</span>}
            <span
              className="rw-chain-node"
              style={{ borderColor: colors[level] }}
            >
              <b>
                <i style={{ background: colors[level] }} />
                {nameOf(level)} {share(mode.shares[level])}
              </b>
              {own.length > 0 && (
                <small>{own.map((m) => m.name).join("、")}</small>
              )}
            </span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * 恢复方式统计（组网口径）：每种故障的恢复链由实际管它的措施组成，各不相同；
 * 把每次故障最后以哪种方式恢复加起来，得到各种恢复方式的占比。
 * 被组件级措施接住的故障（换路重传与降 lane 接住的光链路故障）算作 MTBF 的补偿，不在统计里。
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
    after = useMemo(() => recoveryMix(model), [model]),
    // 与用户给的占比同口径：故障构成按现状，即不计降故障率的措施
    same = useMemo(
      () =>
        recoveryMix(
          model,
          applyMeasures(
            model,
            new Set(
              model.measures
                .filter(
                  (m) => m.enabled && !m.effects.some((e) => e.param === "fit"),
                )
                .map((m) => m.id),
            ),
          ),
        ),
      [model],
    );
  if (!model.topology) return null;
  const now = compare ? after : before,
    weekly = (rate: number) => frequency(rate * 168),
    given = compare
      ? topologyInputs.recoveryTargets[model.topology.preset]
      : undefined,
    active = model.measures.filter(
      (m) => m.enabled && measureAvailable(model, m),
    ),
    masked = compensatedModeIds(model),
    // 组件级里“接住故障、算作 MTBF 补偿”的措施
    shield = active.filter(
      (m) =>
        m.category === "prevent" &&
        m.effects.some((e) => e.param === "quiet.success"),
    ),
    // 措施按它管的恢复方式归类；经它处理的故障 = 它作用的故障模式里以这种方式恢复的那部分
    measures = active
      .filter((m) => !shield.includes(m))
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
    // 管检测的措施（检出率、检测时间）：不属于某种恢复方式
    detectors = active.filter((m) => recoveryClassOf(m) === "detect"),
    interrupts = (mix: RecoveryMix) =>
      mix.rate - (mix.levels.find((l) => l.level === "quiet")?.rate ?? 0),
    modes = [...now.modes]
      .filter((mode) => mode.rate > 0)
      .sort((a, b) => b.rate - a.rate),
    // 同口径的占比：接住的光链路故障仍算一次故障，并计为无感
    sameTotal = same.rate + same.compensated.rate,
    sameShare = (level: RecoveryClassKey) =>
      sameTotal > 0
        ? ((same.levels.find((l) => l.level === level)?.rate ?? 0) +
            (level === "quiet" ? same.compensated.rate : 0)) /
          sameTotal
        : 0,
    process = before.levels.find((l) => l.level === "elastic")?.share ?? 0;

  return (
    <section className="rw-card" aria-label="恢复方式统计">
      <div className="rw-card-head">
        <h2>恢复链与恢复方式统计：每种故障靠什么恢复，合起来各占多少</h2>
        <span className="rw-muted">
          计入统计的故障 {weekly(before.rate)}
          {compare && ` → ${weekly(after.rate)}`}
          ，其中打断任务的 {weekly(interrupts(before))}
          {compare && ` → ${weekly(interrupts(after))}`}
        </span>
      </div>
      <p className="rw-hint">
        每种部件、每种故障能用的措施不一样，恢复链各不相同：下面先按故障逐条画出恢复链，再把每次故障最后以哪种方式恢复加起来，得到各种恢复方式的占比。
        {`现状只有进程重调度、任务级恢复和人工恢复：进程重调度只管故障局限在单卡计算、内存或软件上的几种故障，合计占 ${share(process)}（以前说的 30% 是这个统计占比，不是成功率），其余故障直接走任务级恢复。`}
      </p>
      <div className="rw-table-wrap">
        <table
          className="rw-table rw-chain-table"
          aria-label="各种故障的恢复链"
        >
          <thead>
            <tr>
              <th>部件 · 故障</th>
              <th className="is-num">次数</th>
              <th>
                恢复链
                {compare ? "（上：现状，下：方案后）" : "（现状）"}
              </th>
            </tr>
          </thead>
          <tbody>
            {modes.map((mode) => {
              const module = model.modules.find((m) => m.id === mode.moduleId),
                base = before.modes.find((m) => m.id === mode.id);
              return (
                <tr key={mode.id}>
                  <th>
                    {module?.name ?? mode.moduleId}
                    <small className="rw-mix-note">{mode.name}</small>
                  </th>
                  <td className="is-num">
                    {weekly(mode.rate)}
                    <small>{share(mode.rate / now.rate)}</small>
                  </td>
                  <td>
                    {compare && base && (
                      <div className="rw-chain-line is-before">
                        <span>现状</span>
                        <Chain
                          mode={base}
                          measures={[]}
                          detectors={[]}
                          shield={[]}
                        />
                      </div>
                    )}
                    <div className="rw-chain-line">
                      {compare && <span>方案后</span>}
                      <Chain
                        mode={mode}
                        measures={compare ? measures : []}
                        detectors={compare ? detectors : []}
                        shield={shield.filter(
                          (m) =>
                            m.modeIds.includes(mode.id) && masked.has(mode.id),
                        )}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="rw-hint">
        每个方框是一种恢复方式，百分数是这种故障里最后以它恢复的比例，一条链相加为
        100%；前一种接不住的才走下一种。方框里的小字是管这一步的措施。次数按
        {compare ? "方案后" : "现状"}
        的故障率计，下面的小字是占全部故障的比例。哪种故障走哪条链，由措施“作用的故障模式”和参数决定：在第
        3 步点开措施修改，这张表随之变化。
      </p>

      <h3 className="rw-subhead">合起来：各种恢复方式的占比</h3>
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
              <th className="is-num">次数</th>
              <th className="is-num">每次还剩的损失</th>
              <th className="is-num">剩余损失占比</th>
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
        无感恢复接住的故障不打断任务，只有切换期间的性能损失，不计入系统
        MTBF（现状 {duration(analysis.baseline.system.mtbfHours)}
        {compare && `，方案后 ${duration(analysis.design.system.mtbfHours)}`}
        ）；亚健康降速也不打断任务，一并记在无感恢复里。各类恢复措施是用来减少损失的：表里的“剩余损失”指用这种方式恢复的故障还剩下的损失（发现故障的等待、恢复本身要用的时间、回滚重算、降速期间的性能损失），不是这类措施带来的损失；一次故障剩下的损失都记在它最后恢复的那一类上。
        {compare &&
          after.compensated.rate > 0 &&
          `${shield.map((m) => m.name).join("、")}属于组件级高可用：接住的光链路故障 ${weekly(after.compensated.rate)} 算作 MTBF 的补偿，不计入故障次数，也不在上面的占比里；降速期间的性能损失（每周 ${duration(after.compensated.load * 168)}）仍计入可用度。`}
      </p>
      {given && (
        <>
          <h3 className="rw-subhead">与给定占比对照</h3>
          <div className="rw-table-wrap">
            <table className="rw-table" aria-label="与给定占比对照">
              <thead>
                <tr>
                  <th />
                  {recoveryClasses.map((level) => (
                    <th key={level} className="is-num">
                      {nameOf(level)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>给定</th>
                  {recoveryClasses.map((level) => (
                    <td key={level} className="is-num">
                      {given[level] === undefined
                        ? "—"
                        : level === "elastic"
                          ? "0~1%"
                          : percent(given[level]!, 0)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>算出（同口径）</th>
                  {recoveryClasses.map((level) => (
                    <td key={level} className="is-num">
                      <b>{share(sameShare(level))}</b>
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>算出（方案后）</th>
                  {recoveryClasses.map((level) => (
                    <td key={level} className="is-num">
                      {share(
                        after.levels.find((l) => l.level === level)!.share,
                      )}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="rw-hint">
            “给定”是用户给的这种组网的恢复方式占比，五个数依次对应前五类。“同口径”指：故障构成按现状（不计
            AICore 压测、HBM 新纠错等降故障率的措施），并且把被换路重传与降 lane
            接住的光链路故障仍算作一次无感恢复——用户给的占比是按这个口径才对得上的。“方案后”是全部措施生效、接住的光链路故障不再计数之后的占比，与上面的柱状图一致。
          </p>
        </>
      )}
    </section>
  );
}
