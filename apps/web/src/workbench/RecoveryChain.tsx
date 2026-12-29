import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  actualTime,
  applyMeasures,
  eventPaths,
  ladderOutcomes,
  quietName,
  quietNote,
  recoveryLevels,
  recoveryTime,
  stageLoss,
  stageValues,
  type FaultMode,
  type LadderLevel,
  type QuietBranch,
  type RecoveryLevel,
  type RecoveryPath,
} from "../../../../packages/core/src/index";
import {
  isGraded,
  recoveryLevelNames,
  recoveryLevelNotes,
  wording,
} from "./names";
import { useWorkbench } from "./Workbench";
import { duration, frequency, hours, percent } from "./format";
import { DurationField, NumberField, useTooltip } from "./ui";

const ink = "#101828",
  muted = "#667085",
  line = "#98a2b3",
  accent = "#1d5fd0";

/** 恢复链各环节的固定配色：同一环节在所有图里用同一个颜色。 */
/** find：发现故障前的等待（检出与漏检后发现合在一起），不算恢复链上的一级。 */
type StageKey = "find" | RecoveryLevel;
const stageOrder: StageKey[] = ["find", ...recoveryLevels];
const stageColors: Record<StageKey, string> = {
  find: "#98a2b3",
  replay: "#1baf7a",
  process: "#2a78d6",
  elastic: "#eda100",
  restart: "#eb6834",
  manual: "#008300",
};
// 恢复级别的叫法随口径切换，用的时候再取
const stageNames = new Proxy({} as Record<StageKey, string>, {
  get: (_, key) =>
    key === "find" ? "发现故障" : recoveryLevelNames[key as RecoveryLevel],
});
const share = (value: number) =>
  percent(value, value > 0 && value < 0.01 ? 2 : 1);

/** 恢复链编辑：每一级的成功率、耗时、走向、影响范围和是否回滚。 */
export function LadderEditor({
  mode,
  onChange,
  onQuiet,
}: {
  mode: FaultMode;
  onChange: (level: RecoveryLevel, change: Partial<LadderLevel>) => void;
  /** 组网口径：改无感恢复分支（能接住的比例、持续时间、性能损失）。 */
  onQuiet?: (change: Partial<QuietBranch>) => void;
}) {
  // 哪些级别可能是“上一级成功后接着做”的：它们可以另填一组接力参数。
  // 上一级现在不具备（成功率为 0）也算，因为措施启用后它就会接上。
  const relayFrom = new Map<RecoveryLevel, RecoveryLevel>();
  recoveryLevels.forEach((level, index) => {
    if (mode.ladder[level].then !== "next") return;
    const later = recoveryLevels.slice(index + 1),
      next =
        later.find((l) => mode.ladder[l].success > 0 || mode.ladder[l].gate) ??
        later[0];
    if (next) relayFrom.set(next, level);
  });
  return (
    <div className="rw-table-wrap">
      <table className="rw-table is-edit is-ladder">
        <thead>
          <tr>
            <th>恢复级别（从小到大）</th>
            <th className="is-num">成功率</th>
            <th>成功耗时</th>
            <th>失败白费</th>
            <th>成功后</th>
            <th>失败后</th>
            <th className="is-num">{wording("影响范围", "性能损失")}</th>
            <th>回滚</th>
            <th>必经</th>
          </tr>
        </thead>
        <tbody>
          {isGraded() && onQuiet && mode.kind !== "slow" && (
            <tr className={(mode.quiet?.success ?? 0) > 0 ? "" : "is-off"}>
              <td>
                <strong>0　{quietName}</strong>
                <small>{quietNote}；接不住的才进下面的恢复链</small>
              </td>
              <td>
                <NumberField
                  label={mode.name + " · 无感恢复能接住的比例（%）"}
                  value={mode.quiet?.success ?? 0}
                  factor={100}
                  min={0}
                  max={1}
                  digits={3}
                  suffix="%"
                  width={84}
                  onCommit={(success) => onQuiet({ success })}
                />
              </td>
              <td>
                <DurationField
                  label={mode.name + " · 无感恢复的持续时间"}
                  value={mode.quiet?.hours ?? 0}
                  onCommit={(hours) => onQuiet({ hours })}
                />
              </td>
              <td colSpan={3}>
                <small>不进恢复链，没有失败耗时和走向</small>
              </td>
              <td>
                <NumberField
                  label={mode.name + " · 无感恢复的性能损失（%）"}
                  value={mode.quiet?.impact ?? 1}
                  factor={100}
                  min={0}
                  max={1}
                  digits={2}
                  suffix="%"
                  width={80}
                  onCommit={(impact) => onQuiet({ impact })}
                />
              </td>
              <td colSpan={2} />
            </tr>
          )}
          {recoveryLevels.map((level, index) => {
            const step = mode.ladder[level],
              name = `${mode.name} · ${recoveryLevelNames[level]}`,
              off = step.success <= 0 && !step.gate;
            const from = relayFrom.get(level),
              relay = step.relay;
            return (
              <Fragment key={level}>
                <tr className={off ? "is-off" : ""}>
                  <td>
                    <strong>
                      {index + 1}　{recoveryLevelNames[level]}
                    </strong>
                    <small>{recoveryLevelNotes[level]}</small>
                  </td>
                  <td>
                    <NumberField
                      label={name + "的成功率（%）"}
                      value={step.success}
                      factor={100}
                      min={0}
                      max={1}
                      digits={3}
                      suffix="%"
                      width={84}
                      onCommit={(success) => onChange(level, { success })}
                    />
                  </td>
                  <td>
                    <DurationField
                      label={name + "的成功耗时"}
                      value={step.hours}
                      disabled={off}
                      onCommit={(value) => onChange(level, { hours: value })}
                    />
                  </td>
                  <td>
                    <DurationField
                      label={name + "的失败耗时"}
                      value={step.failHours}
                      disabled={off}
                      onCommit={(failHours) => onChange(level, { failHours })}
                    />
                  </td>
                  <td>
                    <select
                      aria-label={name + "成功后"}
                      value={step.then}
                      disabled={off || level === "manual"}
                      onChange={(e) =>
                        onChange(level, {
                          then: e.target.value as LadderLevel["then"],
                        })
                      }
                    >
                      <option value="done">恢复</option>
                      <option value="next">再走下一级</option>
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={name + "失败后"}
                      value={step.onFail}
                      disabled={off || level === "manual"}
                      onChange={(e) =>
                        onChange(level, {
                          onFail: e.target.value as LadderLevel["onFail"],
                        })
                      }
                    >
                      <option value="next">走下一级</option>
                      <option value="manual">转人工</option>
                    </select>
                  </td>
                  <td>
                    <NumberField
                      label={
                        name + wording("的影响范围（%）", "的性能损失（%）")
                      }
                      value={step.impact}
                      factor={100}
                      min={0}
                      max={1}
                      digits={2}
                      suffix="%"
                      width={80}
                      disabled={off}
                      onCommit={(impact) => onChange(level, { impact })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={name + "恢复后回滚重算"}
                      title="在这一级恢复后，还要回滚到检查点重算"
                      checked={step.rollback}
                      disabled={off}
                      onChange={(e) =>
                        onChange(level, { rollback: e.target.checked })
                      }
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={name + "是必经环节"}
                      title="必经：成功率为 0 时不跳过，按失败处理"
                      checked={step.gate}
                      disabled={level === "manual"}
                      onChange={(e) =>
                        onChange(level, { gate: e.target.checked })
                      }
                    />
                  </td>
                </tr>
                {(from || relay) && (
                  <tr className="is-relay">
                    <td>
                      <label className="rw-check">
                        <input
                          type="checkbox"
                          aria-label={name + "有接力参数"}
                          checked={!!relay}
                          onChange={(e) =>
                            onChange(level, {
                              relay: e.target.checked
                                ? {
                                    success: step.success,
                                    hours: step.hours,
                                    failHours: step.failHours,
                                  }
                                : undefined,
                            })
                          }
                        />
                        <span>
                          接在“{recoveryLevelNames[from ?? level]}
                          ”成功之后做时，参数不同
                        </span>
                      </label>
                    </td>
                    {relay ? (
                      <>
                        <td>
                          <NumberField
                            label={name + "接力时的成功率（%）"}
                            value={relay.success}
                            factor={100}
                            min={0}
                            max={1}
                            digits={3}
                            suffix="%"
                            width={84}
                            onCommit={(success) =>
                              onChange(level, { relay: { ...relay, success } })
                            }
                          />
                        </td>
                        <td>
                          <DurationField
                            label={name + "接力时的成功耗时"}
                            value={relay.hours}
                            onCommit={(value) =>
                              onChange(level, {
                                relay: { ...relay, hours: value },
                              })
                            }
                          />
                        </td>
                        <td>
                          <DurationField
                            label={name + "接力时的失败耗时"}
                            value={relay.failHours}
                            onCommit={(failHours) =>
                              onChange(level, {
                                relay: { ...relay, failHours },
                              })
                            }
                          />
                        </td>
                        <td colSpan={5} />
                      </>
                    ) : (
                      <td colSpan={8} />
                    )}
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <p className="rw-hint">
        {wording(
          "故障被发现后从上到下走：每一级成功后或者就此恢复，或者再走下一级（如弹性恢复换好资源后还要 CKPT 回滚）；失败后白费“失败白费”的时间，再走下一级或直接转人工。成功率填 0 的级别默认跳过；勾选“必经”后不跳过，按失败处理（表示这一步绕不开，但现在还不具备）。失败后无处可去的级别按必定成功计算。“接力参数”用于后一级的表现取决于前一级的情况：例如弹性恢复换好资源之后再做的 CKPT 回滚，成功率和耗时可以与“进程重调度失败后直接回滚”不同；不勾选则两种情况用同一组参数。",
          "第 0 行是无感恢复：能接住的那部分故障不打断任务、不进恢复链，只在“持续时间”内损失“性能损失”这么多产能，也不计入系统 MTBF。没接住的从上到下走恢复链，粒度从小到大：step 级、弹性、进程级、任务级、人工。每一级成功后就此恢复，失败后白费“失败白费”的时间，再走下一级或直接转人工。成功率填 0 的级别默认跳过；勾选“必经”后不跳过，按失败处理。失败后无处可去的级别按必定成功计算。恢复链各级的“性能损失”是执行期间损失的产能比例，打断任务的级别是 100%。",
        )}
      </p>
    </div>
  );
}

/** 恢复链示意图：故障发生 → 各恢复级别及其走向；发现故障的等待只在右上角注明。 */
function ChainFigure({
  mode,
  label,
  perWeek,
}: {
  mode: FaultMode;
  label: string;
  perWeek: number;
}) {
  const outcomes = ladderOutcomes(mode),
    boxW = 172,
    boxH = 66,
    gap = 78,
    top = 64,
    startX = 196,
    x = (index: number) => startX + index * (boxW + gap),
    width = Math.max(1180, x(outcomes.length) - gap + 4),
    found = findTime(mode),
    rail = top + boxH + 48,
    height = rail + 30,
    indexOf = (level: RecoveryLevel | null) =>
      outcomes.findIndex((o) => o.level === level),
    marker = "rw-arrow-" + label.length + "-" + mode.id;
  const Arrow = ({ d, dashed }: { d: string; dashed?: boolean }) => (
    <path
      d={d}
      fill="none"
      stroke={line}
      strokeWidth={1.6}
      strokeDasharray={dashed ? "5 4" : undefined}
      markerEnd={`url(#${marker})`}
    />
  );
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${mode.name}的恢复链（${label}）`}
    >
      <defs>
        <marker
          id={marker}
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M0 0L8 4L0 8z" fill={line} />
        </marker>
      </defs>
      <text x={0} y={14} fontSize={12.5} fontWeight={650} fill={accent}>
        {label}
      </text>
      <text x={width} y={14} fontSize={11.5} fill={muted} textAnchor="end">
        {found > 0 ? `发现故障平均 ${duration(found)} · ` : ""}
        回滚重算 {duration(mode.reworkHours) || "0"}
        （在需要回滚的级别恢复后计入）
      </text>
      {/* 故障发生 */}
      <rect
        x={0}
        y={top}
        width={132}
        height={boxH}
        rx={8}
        fill="#f1f4f8"
        stroke="#cdd3dc"
      />
      <text x={12} y={top + 24} fontSize={12.5} fontWeight={650} fill={ink}>
        故障发生
      </text>
      <text x={12} y={top + 44} fontSize={12} fill={muted}>
        {frequency(perWeek)}
      </text>
      {outcomes.length > 0 && (
        <Arrow d={`M132 ${top + boxH / 2}H${startX - 2}`} />
      )}
      {/* 任务恢复 */}
      {outcomes.length > 0 && (
        <>
          <line
            x1={startX}
            x2={x(outcomes.length - 1) + boxW}
            y1={rail}
            y2={rail}
            stroke="#0ca30c"
            strokeWidth={2}
          />
          <text x={startX} y={rail + 18} fontSize={12} fill="#067647">
            任务恢复
          </text>
        </>
      )}
      {outcomes.map((outcome, index) => {
        const step = mode.ladder[outcome.level],
          left = x(index),
          unavailable = step.success <= 0,
          next = index + 1 < outcomes.length ? index + 1 : -1,
          successIndex = indexOf(outcome.successTo),
          failIndex = indexOf(outcome.failTo),
          middle = top + boxH / 2,
          failed = outcome.reach * (1 - outcome.success);
        return (
          <g key={outcome.level}>
            <rect
              x={left}
              y={top}
              width={boxW}
              height={boxH}
              rx={8}
              fill="#fff"
              stroke={unavailable ? line : "#8c98a8"}
              strokeDasharray={unavailable ? "5 4" : undefined}
            />
            <rect
              x={left}
              y={top}
              width={boxW}
              height={4}
              rx={2}
              fill={stageColors[outcome.level]}
              opacity={unavailable ? 0.35 : 1}
            />
            <text
              x={left + 10}
              y={top + 22}
              fontSize={12.5}
              fontWeight={650}
              fill={ink}
            >
              {recoveryLevelNames[outcome.level]}
            </text>
            <text x={left + 10} y={top + 39} fontSize={11.5} fill={muted}>
              {unavailable
                ? "现在不具备（成功率 0）"
                : `成功率 ${percent(outcome.success, 1)} · ${duration(step.hours) || "0"}`}
            </text>
            <text x={left + 10} y={top + 55} fontSize={11.5} fill={muted}>
              到达 {share(outcome.reach)}
              {step.impact < 1 ? ` · 影响 ${percent(step.impact, 1)}` : ""}
            </text>
            {/* 成功后再走下一级 */}
            {successIndex >= 0 && outcome.passed > 0 && (
              <>
                <Arrow d={`M${left + boxW} ${middle}H${x(successIndex) - 2}`} />
                <text
                  x={left + boxW + gap / 2}
                  y={middle - 7}
                  fontSize={11}
                  fill="#067647"
                  textAnchor="middle"
                >
                  成功
                </text>
              </>
            )}
            {/* 在这一级恢复 */}
            {outcome.resolved > 0 && (
              <>
                <Arrow d={`M${left + boxW / 2} ${top + boxH}V${rail - 2}`} />
                <text
                  x={left + boxW / 2 + (index === outcomes.length - 1 ? -8 : 8)}
                  y={top + boxH + 28}
                  fontSize={11}
                  fill="#067647"
                  textAnchor={index === outcomes.length - 1 ? "end" : "start"}
                >
                  恢复 {share(outcome.resolved)}
                  {step.rollback ? "，回滚" : ""}
                </text>
              </>
            )}
            {/* 失败：走下一级，或越过中间的级别转人工 */}
            {failIndex >= 0 &&
              failed > 0 &&
              (failIndex === next && successIndex < 0 ? (
                <>
                  <Arrow
                    dashed
                    d={`M${left + boxW} ${middle}H${x(failIndex) - 2}`}
                  />
                  <text
                    x={left + boxW + gap / 2}
                    y={middle - 7}
                    fontSize={11}
                    fill={muted}
                    textAnchor="middle"
                  >
                    失败 {share(1 - outcome.success)}
                  </text>
                </>
              ) : (
                <>
                  <Arrow
                    dashed
                    d={`M${left + boxW - 30} ${top}V${top - 22 - (index % 2) * 12}H${x(failIndex) + 40 + (index % 2) * 24}V${top - 2}`}
                  />
                  <text
                    x={left + boxW - 22}
                    y={top - 28 - (index % 2) * 12}
                    fontSize={11}
                    fill={muted}
                  >
                    失败 {share(1 - outcome.success)}，转
                    {recoveryLevelNames[outcome.failTo!]}
                  </text>
                </>
              ))}
          </g>
        );
      })}
      {outcomes.length === 0 && (
        <text x={startX} y={top + boxH / 2 + 4} fontSize={12} fill={muted}>
          没有配置恢复级别
        </text>
      )}
      <text
        x={width}
        y={height - 8}
        fontSize={13}
        fontWeight={700}
        fill={ink}
        textAnchor="end"
      >
        单次恢复时间 {duration(recoveryTime(mode))}
      </text>
    </svg>
  );
}

interface Segment {
  key: StageKey;
  hours: number;
  /** 这一级失败白费的时间：用浅色表示。 */
  failed?: boolean;
  /** 悬停提示里的补充说明。 */
  note?: string;
}
/** 一条横向的堆叠条：每一段是一个环节的时间，长度与时间成正比。 */
function TimeBar({
  segments,
  full,
  bind,
  label,
}: {
  segments: Segment[];
  /** 条的满宽对应多少小时。 */
  full: number;
  bind: ReturnType<typeof useTooltip>["bind"];
  label: string;
}) {
  const total = segments.reduce((sum, s) => sum + s.hours, 0);
  return (
    <div className="rw-timebar" role="img" aria-label={label}>
      <div className="rw-timebar-track">
        {segments
          .filter((s) => s.hours > 0)
          .map((s, index) => (
            <span
              key={index}
              tabIndex={0}
              className={s.failed ? "is-failed" : ""}
              style={{
                width: (s.hours / full) * 100 + "%",
                background: stageColors[s.key],
              }}
              {...bind(
                <>
                  <strong>{duration(s.hours)}</strong>
                  <span>
                    {stageNames[s.key]}
                    {s.failed ? "（失败白费）" : ""}
                  </span>
                  <strong>{share(total > 0 ? s.hours / total : 0)}</strong>
                  <span>占这一条的比例</span>
                  {s.note && (
                    <>
                      <strong />
                      <span>{s.note}</span>
                    </>
                  )}
                </>,
              )}
            />
          ))}
      </div>
      <div className="rw-timebar-labels">
        {segments
          .filter((s) => s.hours > 0)
          .map((s, index) => (
            <span key={index} style={{ width: (s.hours / full) * 100 + "%" }}>
              {s.hours / full > 0.085 && (
                <>
                  {stageNames[s.key]}
                  {s.failed ? "失败" : ""}
                  <b>{duration(s.hours)}</b>
                </>
              )}
            </span>
          ))}
      </div>
    </div>
  );
}

/**
 * 恢复链只呈现时间本身：各环节、各路径和合计都不乘影响范围（模式的影响系数和各级的影响范围按 1）。
 * 影响范围的折算只在表尾出现一次。
 */
/** 发现故障前的平均等待：检出的很快，漏检的要等兜底手段发现。 */
const findTime = (mode: FaultMode) => {
  const stages = stageLoss(actualTime(mode));
  return stages.detect + stages.late;
};
/** 期望耗时的构成：发现故障的等待与各恢复级别的“概率 × 时间”，回滚重算并入恢复的那一级。 */
const expectedSegments = (mode: FaultMode): Segment[] => {
  const stages = stageLoss(actualTime(mode));
  return [
    {
      key: "find" as const,
      hours: stages.detect + stages.late,
      note:
        stages.late > 0
          ? `检出 ${percent(mode.coverage, 1)} · ${duration(mode.detectHours) || "即时"}；漏检 ${percent(1 - mode.coverage, 1)} · ${duration(mode.lateDetectHours)}后发现`
          : undefined,
    },
    ...recoveryLevels.map((level) => ({
      key: level,
      hours: stages.levels[level] + stages.levelRework[level],
      note:
        stages.levelRework[level] > 0
          ? `其中回滚重算 ${duration(stages.levelRework[level])}`
          : undefined,
    })),
  ];
};
/** 把路径整理成横条：只画恢复链上的经过，回滚重算并入恢复的那一级；发现故障的等待不在链上，另行说明。 */
function pathRows(mode: FaultMode) {
  const paths = eventPaths(actualTime(mode)).filter((p) => p.probability > 0);
  const rows = new Map<string, { probability: number; path: RecoveryPath }>();
  for (const path of paths) {
    const key = path.segments
        .slice(1)
        .map((s) => s.stage + (s.ok ? "" : "!"))
        .join(">"),
      row = rows.get(key);
    if (row) row.probability += path.probability;
    else rows.set(key, { probability: path.probability, path });
  }
  return [...rows.values()]
    .map(({ probability, path }) => {
      const segments: Segment[] = [];
      for (const s of path.segments.slice(1))
        if (s.stage === "rework") {
          const last = segments[segments.length - 1];
          if (last) {
            last.hours += s.hours;
            last.note = `其中回滚重算 ${duration(s.hours)}`;
          }
        } else
          segments.push({
            key: s.stage as RecoveryLevel,
            hours: s.hours,
            failed: !s.ok,
          });
      const steps = path.segments
        .slice(1)
        .filter((s) => s.stage !== "rework")
        .map(
          (s) =>
            recoveryLevelNames[s.stage as RecoveryLevel] + (s.ok ? "" : "失败"),
        );
      return {
        probability,
        segments,
        hours: segments.reduce((sum, s) => sum + s.hours, 0),
        name: steps.length ? steps.join(" → ") : "无需恢复",
      };
    })
    .sort((a, b) => b.probability - a.probability);
}

/** 各环节耗时：一条线看出时间花在哪里；再按路径拆开，看每条路径多长、多大概率走到。 */
function StageTimes({
  before,
  after,
  changed,
}: {
  before: FaultMode;
  after: FaultMode;
  changed: boolean;
}) {
  const tooltip = useTooltip(),
    [sameScale, setSameScale] = useState(false),
    [view, setView] = useState<"before" | "after">("after");
  const states = [
      { id: "before" as const, name: "现状", mode: before },
      ...(changed
        ? [{ id: "after" as const, name: "设计后", mode: after }]
        : []),
    ],
    bars = states.map((state) => {
      const segments = expectedSegments(state.mode);
      return {
        ...state,
        segments,
        total: segments.reduce((sum, s) => sum + s.hours, 0),
      };
    }),
    longest = Math.max(...bars.map((b) => b.total), 1e-12),
    used = stageOrder.filter((key) =>
      bars.some((bar) =>
        bar.segments.some((s) => s.key === key && s.hours > 0),
      ),
    );
  const shown = changed && view === "after" ? after : before,
    rows = pathRows(shown),
    found = findTime(shown),
    visible = rows.slice(0, 8),
    rest = rows.slice(8),
    longestPath = Math.max(...visible.map((r) => r.hours), 1e-12);
  return (
    <div className="rw-stage-times">
      <div className="rw-card-head">
        <h3>各环节耗时：时间花在哪一块</h3>
        <span className="rw-legend">
          {used.map((key) => (
            <span key={key} className="rw-legend-item">
              <i className="rw-dot" style={{ background: stageColors[key] }} />
              {stageNames[key]}
            </span>
          ))}
        </span>
      </div>
      <div className="rw-timebars">
        {bars.map((bar) => (
          <Fragment key={bar.id}>
            <strong>{bar.name}</strong>
            <TimeBar
              segments={bar.segments}
              full={sameScale ? longest : bar.total || 1e-12}
              bind={tooltip.bind}
              label={`${bar.name}单次恢复时间 ${duration(bar.total)} 的构成：${bar.segments
                .filter((s) => s.hours > 0)
                .map((s) => `${stageNames[s.key]} ${duration(s.hours)}`)
                .join("，")}`}
            />
            <em>{duration(bar.total)}</em>
          </Fragment>
        ))}
      </div>
      <p className="rw-hint">
        每一段是这个环节的期望耗时（走到它的概率 ×
        时间），整条的长度就是单次恢复时间。
        {changed &&
          (sameScale
            ? "两条用同一时间尺度，可以直接比长短。"
            : "两条各自撑满，方便看清构成；总时长见右侧。")}
        {changed && (
          <button className="rw-link" onClick={() => setSameScale(!sameScale)}>
            {sameScale ? "改为各自撑满" : "改为同一时间尺度"}
          </button>
        )}
      </p>

      <details className="rw-subfold">
        <summary>按路径看：每条路径多长、多大概率走到</summary>
        <div className="rw-card-head">
          <h3>按路径看：每条路径多长、多大概率走到</h3>
          {changed && (
            <div className="rw-tabs" role="tablist" aria-label="路径显示">
              {states.map((state) => (
                <button
                  key={state.id}
                  role="tab"
                  aria-selected={view === state.id}
                  className={view === state.id ? "is-active" : ""}
                  onClick={() => setView(state.id)}
                >
                  {state.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="rw-paths">
          {visible.map((row) => (
            <Fragment key={row.name}>
              <b>{share(row.probability)}</b>
              <span>{row.name}</span>
              <TimeBar
                segments={row.segments}
                full={longestPath}
                bind={tooltip.bind}
                label={`${row.name}，概率 ${share(row.probability)}，耗时 ${duration(row.hours)}`}
              />
              <em>{duration(row.hours)}</em>
            </Fragment>
          ))}
        </div>
        <p className="rw-hint">
          每一行是恢复链上一种可能的经过，条的长度是这条路径实际花的时间（同一时间尺度），左边是走到它的概率；浅色段是失败白费的时间。各行“概率
          × 时间”相加
          {found > 0 ? `，再加上发现故障的平均等待 ${duration(found)}，` : ""}
          就是上面的单次恢复时间。
          {rest.length > 0 &&
            `另有 ${rest.length} 条更少见的路径未列出，合计 ${share(rest.reduce((sum, r) => sum + r.probability, 0))}。`}
        </p>
      </details>
      {tooltip.node}
    </div>
  );
}

/**
 * 恢复链与计算过程：选一个故障模式，看每一环的概率和时间。
 * compare 为真时并排对比措施前后（第 3 步用）；否则只看现状（第 2 步评估时还不出现设计后）。
 */
export default function RecoveryChain({
  compare = false,
}: {
  compare?: boolean;
}) {
  const { model, analysis } = useWorkbench(),
    designModes = useMemo(() => applyMeasures(model).modes, [model]),
    results = analysis.baseline.modules.flatMap((m) => m.modes),
    designResults = analysis.design.modules.flatMap((m) => m.modes),
    ranked = [...results].sort((a, b) => b.lossHours - a.lossHours),
    [picked, setPicked] = useState<string>();
  const modeId = model.modes.some((m) => m.id === picked)
      ? picked!
      : ranked[0]?.id,
    before = model.modes.find((m) => m.id === modeId),
    after = designModes.find((m) => m.id === modeId);
  if (!before || !after) return null;
  const moduleName = (id: string) =>
      model.modules.find((m) => m.id === id)?.name ?? "",
    beforeResult = results.find((m) => m.id === modeId)!,
    afterResult = designResults.find((m) => m.id === modeId)!,
    beforeStages = stageLoss(actualTime(before)),
    afterStages = stageLoss(actualTime(after)),
    beforeTime = recoveryTime(before),
    afterTime = recoveryTime(after),
    // 恢复时间折成整集群等效损失的比例：各级影响范围都是 100% 时就是模式的影响系数
    scope = (time: number, equivalent: number, mode: FaultMode) =>
      time > 0 ? equivalent / time : mode.impact,
    beforeScope = scope(beforeTime, beforeResult.mttrHours, before),
    afterScope = scope(afterTime, afterResult.mttrHours, after),
    beforeLadder = ladderOutcomes(before),
    afterLadder = ladderOutcomes(after),
    values = new Map(
      stageValues(actualTime(compare ? after : before)).map(
        (v) => [v.level, v] as const,
      ),
    ),
    changed = compare && JSON.stringify(before) !== JSON.stringify(after);
  const cell = (value: number) => (value > 0 ? duration(value) : "—");
  const levelText = (
    mode: FaultMode,
    level: RecoveryLevel,
    outcomes: typeof beforeLadder,
  ): ReactNode => {
    const outcome = outcomes.find((o) => o.level === level),
      step = mode.ladder[level];
    if (!outcome) return <span className="rw-muted">不使用</span>;
    if (step.success <= 0)
      return (
        <>
          到达 {share(outcome.reach)} · 现在不具备，转
          {outcome.failTo ? recoveryLevelNames[outcome.failTo] : "—"}
        </>
      );
    return (
      <>
        到达 {share(outcome.reach)} · 成功 {percent(outcome.success, 1)} ·{" "}
        {duration(step.hours) || "0"}
        {step.failHours > 0 && outcome.success < 1
          ? `（失败白费 ${duration(step.failHours)}）`
          : ""}
        {step.impact < 1 ? ` · 影响 ${percent(step.impact, 1)}` : ""}
        {outcome.successTo
          ? ` · 成功后再走${recoveryLevelNames[outcome.successTo]}`
          : ""}
      </>
    );
  };
  // 检测不算恢复链上的一级：检出的很快，漏检的等兜底手段发现，合成一行计入
  const findText = (mode: FaultMode): ReactNode =>
    mode.coverage >= 1 ? (
      <>{duration(mode.detectHours) || "0"}</>
    ) : (
      <>
        检出 {percent(mode.coverage, 1)} × {duration(mode.detectHours) || "0"} +
        漏检 {percent(1 - mode.coverage, 1)} × {duration(mode.lateDetectHours)}
      </>
    );
  const reworkShare = (mode: FaultMode, outcomes: typeof beforeLadder) =>
    outcomes.reduce(
      (sum, o) => sum + (mode.ladder[o.level].rollback ? o.resolved : 0),
      0,
    );
  const rows: [string, ReactNode, number, ReactNode, number, ReactNode][] = [
    ...recoveryLevels
      .filter(
        (level) =>
          beforeLadder.some((o) => o.level === level) ||
          (compare && afterLadder.some((o) => o.level === level)),
      )
      .map((level, index) => {
        const stage = values.get(level),
          saved = stage?.value ?? null,
          // 平衡点：成功率至少做到多少、或耗时最多多长，这一级才不亏
          balance =
            !stage || saved === null
              ? null
              : stage.structural
                ? "成功后仍要走后面的环节，做到 100% 也不划算"
                : stage.breakevenSuccess === null
                  ? "按现在的耗时，成功率 100% 也不划算"
                  : stage.breakevenSuccess > 0
                    ? `成功率 ≥ ${percent(stage.breakevenSuccess, 0)} 才不亏` +
                      (stage.breakevenHours !== null &&
                      Number.isFinite(stage.breakevenHours)
                        ? `，或耗时 ≤ ${duration(stage.breakevenHours)}`
                        : "")
                    : stage.breakevenHours !== null &&
                        Number.isFinite(stage.breakevenHours)
                      ? `失败不耗时，耗时 ≤ ${duration(stage.breakevenHours)} 就不亏`
                      : null;
        return [
          `恢复 ${index + 1} · ${recoveryLevelNames[level]}`,
          levelText(before, level, beforeLadder),
          beforeStages.levels[level],
          levelText(after, level, afterLadder),
          afterStages.levels[level],
          saved === null || Math.abs(saved) < 1e-12 ? null : (
            <span className="rw-stage-value">
              {saved > 0 ? (
                <>每次省 {duration(saved)}</>
              ) : (
                <span className="rw-warn-text">
                  每次反而多花 {duration(-saved)}
                </span>
              )}
              {balance && <small>{balance}</small>}
            </span>
          ),
        ] as [string, ReactNode, number, ReactNode, number, ReactNode];
      }),
    [
      "回滚重算",
      <>
        {duration(before.reworkHours) || "0"} ×{" "}
        {percent(reworkShare(before, beforeLadder), 1)}
      </>,
      beforeStages.rework,
      <>
        {duration(after.reworkHours) || "0"} ×{" "}
        {percent(reworkShare(after, afterLadder), 1)}
      </>,
      afterStages.rework,
      null,
    ],
    [
      "发现故障的等待",
      findText(before),
      beforeStages.detect + beforeStages.late,
      findText(after),
      afterStages.detect + afterStages.late,
      null,
    ],
  ];

  return (
    <section className="rw-card" aria-label="恢复链与计算过程">
      <div className="rw-card-head">
        <h2>恢复链：每一环的概率和时间</h2>
        <label className="rw-inline-select">
          <span>故障模式</span>
          <select
            aria-label="选择故障模式"
            value={modeId}
            onChange={(e) => setPicked(e.target.value)}
          >
            {ranked.map((m) => (
              <option key={m.id} value={m.id}>
                {moduleName(m.moduleId)} · {m.name}（{hours(m.lossHoursPerWeek)}
                /周）
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="rw-hint">
        {before.kind === "slow"
          ? `亚健康不打断任务：先走亚健康检测（检出率 ${percent(before.coverage, 0)}，诊断 ${duration(before.detectHours)}；漏检的约 ${duration(before.lateDetectHours)} 后才发现），检出后快照 / 降载处置。处置完成之前性能下降，这段时间按性能损耗系数 ${percent(before.impact, 0)} 折算成损失。`
          : "故障发生后沿恢复链从小到大走，前一级失败才走下一级。每一环的“概率 × 时间”相加，再加上发现故障的等待，就是单次恢复时间；这里的时间都是实际经过的时间，没有乘" +
            wording("影响范围", "性能损失的比例") +
            "。"}
      </p>
      <div className="rw-chain-figures">
        <ChainFigure
          mode={before}
          label="现状"
          perWeek={beforeResult.ratePerWeek}
        />
        {changed && (
          <ChainFigure
            mode={after}
            label="设计后（已启用措施生效）"
            perWeek={afterResult.ratePerWeek}
          />
        )}
      </div>
      <StageTimes before={before} after={after} changed={changed} />
      <details className="rw-subfold">
        <summary>每一环的概率 × 时间，以及这一级值多少</summary>
        <div className="rw-table-wrap">
          <table className="rw-table rw-chain-table">
            <thead>
              <tr>
                <th>环节</th>
                <th>现状：概率 × 时间</th>
                <th className="is-num">期望耗时</th>
                {compare && (
                  <>
                    <th>设计后：概率 × 时间</th>
                    <th className="is-num">期望耗时</th>
                  </>
                )}
                <th>这一级值多少</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(
                ([
                  name,
                  beforeText,
                  beforeValue,
                  afterText,
                  afterValue,
                  worth,
                ]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td className="rw-muted">{beforeText}</td>
                    <td className="is-num">{cell(beforeValue)}</td>
                    {compare && (
                      <>
                        <td className="rw-muted">{afterText}</td>
                        <td
                          className={
                            "is-num" +
                            (Math.abs(afterValue - beforeValue) > 1e-12
                              ? " is-changed"
                              : "")
                          }
                        >
                          {cell(afterValue)}
                        </td>
                      </>
                    )}
                    <td>{worth ?? <span className="rw-muted">—</span>}</td>
                  </tr>
                ),
              )}
            </tbody>
            <tfoot>
              {(
                [
                  ["单次恢复时间", duration(beforeTime), duration(afterTime)],
                  ...(beforeScope < 1 || afterScope < 1
                    ? ([
                        [
                          before.kind === "slow"
                            ? "× 性能损耗系数（处置完成前性能下降的比例）"
                            : wording(
                                "× 影响范围（一次故障只影响这部分任务）",
                                "× 性能损失（这一级执行期间损失的产能比例）",
                              ),
                          percent(beforeScope, 1),
                          percent(afterScope, 1),
                        ],
                      ] as const)
                    : []),
                  [
                    "× 故障频次（每连续运行一周）",
                    frequency(beforeResult.ratePerWeek),
                    frequency(afterResult.ratePerWeek),
                  ],
                  [
                    "× 运行时间占比（停机时不产生新故障）",
                    percent(analysis.baseline.system.runShare, 1),
                    percent(analysis.design.system.runShare, 1),
                  ],
                  [
                    "= 每周损失",
                    hours(beforeResult.lossHoursPerWeek),
                    hours(afterResult.lossHoursPerWeek),
                  ],
                ] as const
              ).map(([name, beforeValue, afterValue]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td />
                  <td className="is-num">{beforeValue}</td>
                  {compare && (
                    <>
                      <td />
                      <td className="is-num">{afterValue}</td>
                    </>
                  )}
                  <td />
                </tr>
              ))}
            </tfoot>
          </table>
        </div>
        <p className="rw-hint">
          “这一级值多少”按{compare ? "设计后" : "现状"}
          的恢复链算：把这一级拿掉（成功率设为
          0）后，单次恢复时间会增加多少，等于 到达概率 × [成功率 ×
          成功所避免的后续时间 −
          本级耗时]。下面一行是盈亏平衡点：耗时不变时成功率至少做到多少，或成功率不变时耗时最多多长，这一级才不亏。写“反而多花”的级别，是成功率低于平衡点；写“做到
          100%
          也不划算”的，是它成功后并没有避开后面的环节，需要看它是否让后面的环节更快或更可靠（在恢复阶梯里填“接力参数”）。
        </p>
      </details>
    </section>
  );
}

/** 可用度是怎么算出来的：各故障模式的频次 × 单次损失，合成系统可用度。 */
export function ComputationTrace({
  views = ["baseline"],
}: {
  /** 可切换的口径；第 2 步只给现状，第 3 步起才给设计后。 */
  views?: ("baseline" | "design")[];
}) {
  const { model, analysis } = useWorkbench(),
    [picked, setView] = useState<"baseline" | "design">(views[0]),
    view = views.includes(picked) ? picked : views[0],
    assessed = view === "design" ? analysis.design : analysis.baseline,
    system = assessed.system,
    rows = assessed.modules
      .flatMap((module) =>
        module.modes.map((mode) => ({ ...mode, module: module.name })),
      )
      .sort((a, b) => b.lossHours - a.lossHours);
  return (
    <section className="rw-card" aria-label="可用度计算过程">
      <div className="rw-card-head">
        <h2>可用度是怎么算出来的</h2>
        <div
          className="rw-tabs"
          role="tablist"
          aria-label="计算过程显示"
          hidden={views.length < 2}
        >
          {(
            [
              ["baseline", "现状"],
              ["design", "设计后"],
            ] as const
          )
            .filter(([id]) => views.includes(id))
            .map(([id, name]) => (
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
      <div className="rw-table-wrap">
        <table className="rw-table is-compact">
          <thead>
            <tr>
              <th>模块</th>
              <th>故障模式</th>
              <th className="is-num">每卡 FIT</th>
              <th className="is-num">故障频次</th>
              <th className="is-num">× 单次等效损失</th>
              <th className="is-num">÷ 168 h = 损失负荷 ρ</th>
              <th className="is-num">每周损失</th>
              <th className="is-num">占比</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.module}</td>
                <td>{row.name}</td>
                <td className="is-num">
                  {row.fitPerCard >= 100
                    ? row.fitPerCard.toFixed(0)
                    : row.fitPerCard.toPrecision(3)}
                </td>
                <td className="is-num">{frequency(row.ratePerWeek)}</td>
                <td className="is-num">{duration(row.mttrHours)}</td>
                <td className="is-num is-strong">{row.load.toFixed(4)}</td>
                <td className="is-num">{hours(row.lossHoursPerWeek)}</td>
                <td className="is-num">{percent(row.share, 1)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>
                故障损失合计{system.slowRatePerWeek > 0 ? "（含亚健康）" : ""}
              </td>
              {/* 这张表逐行列出全部故障模式，合计行也把亚健康算在内，三列才能对上 */}
              <td className="is-num">
                {frequency(system.ratePerWeek + system.slowRatePerWeek)}
              </td>
              <td className="is-num">
                {duration(
                  system.ratePerWeek + system.slowRatePerWeek > 0
                    ? (system.load * 168) /
                        (system.ratePerWeek + system.slowRatePerWeek)
                    : 0,
                )}
              </td>
              <td className="is-num">{system.load.toFixed(4)}</td>
              <td className="is-num">
                {hours(system.failureLossHoursPerWeek)}
              </td>
              <td className="is-num">100%</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="rw-trace">
        {(
          [
            [
              "① 损失负荷",
              `ρ = Σ 故障频次 × 单次等效损失 ÷ 168 = ${system.load.toFixed(4)}`,
              "每运行 1 小时，平均因故障损失 ρ 小时",
            ],
            [
              "② 运行时间",
              `${model.scenario.hours} ÷ (1 + ${system.load.toFixed(4)}) = ${hours(model.scenario.hours / (1 + system.load))}`,
              "窗口里真正在运行的时间；其余是故障损失",
            ],
            [
              system.reserve > 0 ? "③ 预留与开销" : "③ 公共开销",
              `${hours(model.scenario.hours / (1 + system.load))} × ${percent(system.overhead)} = ${hours(system.overheadLossHours)}`,
              system.reserve > 0
                ? `与故障无关的固定损耗：1 − (1 − 备卡冗余 ${percent(system.reserve)}) × (1 − 公共开销) = ${percent(system.overhead)}`
                : "运行时间里用于保存检查点等的固定损耗",
            ],
            [
              "④ 可用度",
              `A = (1 − ${percent(system.overhead)}) ÷ (1 + ${system.load.toFixed(4)}) = ${percent(system.availability)}`,
              `窗口损失 ${hours(system.lossHours)} = 故障 ${hours(system.failureLossHours)} + ${system.reserve > 0 ? "预留与开销" : "开销"} ${hours(system.overheadLossHours)}`,
            ],
          ] as const
        ).map(([name, formula, note]) => (
          <Fragment key={name}>
            <strong>{name}</strong>
            <code>{formula}</code>
            <span>{note}</span>
          </Fragment>
        ))}
      </div>
    </section>
  );
}
