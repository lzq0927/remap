import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Database,
  FileDown,
  Presentation,
  MoreHorizontal,
  ShieldCheck,
  Target,
  Wrench,
} from "lucide-react";
import { api, isStatic } from "../api";
import {
  allocationMethodInfo,
  analyze,
  auditRecoveryRoute,
  correctRecoveryRoute,
  novemberReferenceScenario,
  tenThousandCardScenario,
  topologyScenario,
  topologyCounts,
  syncTopology,
  targetAtScale,
  targetFromCurve,
  type Analysis,
  type CoreModel,
  type VerificationResult,
} from "../../../../packages/core/src/index";
import type { Task } from "./Home";
import { confirmAction, session, percent, points, saveFile } from "./format";
import { NumberField, Status, type Tone } from "./ui";
import StepAllocate from "./StepAllocate";
import StepAssess from "./StepAssess";
import StepDesign from "./StepDesign";
import StepVerify from "./StepVerify";
import Library, { type LibraryTab } from "./Library";
import { setNaming } from "./names";
import { downloadDeck, downloadReport } from "./report";

export type SavedVerification = VerificationResult & {
  id: string;
  sequence: number;
};
interface WorkbenchValue {
  model: CoreModel;
  analysis: Analysis;
  /** 在草稿上修改模型；修改后自动重算并保存。 */
  update: (mutate: (draft: CoreModel) => void) => void;
  verification: SavedVerification | null;
  /** 验证结果对应的参数已被修改。 */
  stale: boolean;
  verifying: boolean;
  runVerification: (options: {
    trials: number;
    seed?: number;
  }) => Promise<void>;
  goto: (step: number) => void;
  /** 打开“数据来源”；给了搜索词就直接筛到相关的输入。 */
  showSources: (query?: string) => void;
}
const WorkbenchContext = createContext<WorkbenchValue | null>(null);
export function useWorkbench() {
  const value = useContext(WorkbenchContext);
  if (!value) throw new Error("工作台尚未加载");
  return value;
}

const steps = [
  { id: "allocate", name: "目标分配", icon: Target },
  { id: "assess", name: "可用度评估", icon: Activity },
  { id: "design", name: "机制设计", icon: Wrench },
  { id: "verify", name: "机制验证", icon: ShieldCheck },
] as const;
const purposes = [
  "按规模确定系统目标，影响大的模块单独指定，其余按方法分到每个模块。",
  "由器件失效率、故障模式和恢复链算出现状，从频次和单次损失两个角度找差距。",
  "措施分为组件级和系统级两层，按收益排出重点做哪几项、做到什么程度。",
  "用蒙特卡洛仿真校核所选设计，给出能否达标的结论，以及输入不准时结论稳不稳。",
];

export default function Workbench({
  task,
  onHome,
  onRename,
}: {
  task: Task;
  onHome: () => void;
  onRename: (name: string) => void;
}) {
  const prefix = "/tasks/" + encodeURIComponent(task.id);
  const [model, setModel] = useState<CoreModel>(),
    [verification, setVerification] = useState<SavedVerification | null>(null),
    [error, setError] = useState(""),
    [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved"),
    [verifying, setVerifying] = useState(false),
    [menu, setMenu] = useState(false),
    [exporting, setExporting] = useState(false),
    [library, setLibrary] = useState<LibraryTab | false>(false),
    [sourceQuery, setSourceQuery] = useState(""),
    [step, setStep] = useState(() => {
      const saved = Number(session.get("remap.step." + task.id));
      return Number.isInteger(saved) && saved >= 0 && saved < 4 ? saved : 0;
    });
  const latest = useRef<CoreModel | null>(null),
    pending = useRef<CoreModel | null>(null),
    timer = useRef<number | undefined>(undefined),
    saving = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    void api(prefix + "/core")
      .then((state) => {
        latest.current = state.model;
        setModel(state.model);
        setVerification(state.verification);
      })
      .catch((e) => setError((e as Error).message));
  }, [prefix]);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return saving.current;
    pending.current = null;
    setSaveState("saving");
    saving.current = saving.current
      .then(() => api(prefix + "/core", { model: next }, "PUT"))
      .then(() => {
        if (!pending.current) setSaveState("saved");
      })
      .catch((e) => {
        setSaveState("error");
        setError("保存失败：" + (e as Error).message);
      });
    return saving.current;
  }, [prefix]);
  useEffect(() => () => void flush(), [flush]);

  const update = useCallback(
    (mutate: (draft: CoreModel) => void) => {
      if (!latest.current) return;
      const draft = structuredClone(latest.current);
      mutate(draft);
      latest.current = draft;
      pending.current = draft;
      setModel(draft);
      setError("");
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), 500);
    },
    [flush],
  );
  const goto = useCallback(
    (next: number) => {
      const bounded = Math.max(0, Math.min(3, next));
      setLibrary(false);
      setStep(bounded);
      session.set("remap.step." + task.id, String(bounded));
      window.scrollTo({ top: 0 });
    },
    [task.id],
  );
  const showSources = useCallback((query = "") => {
    setSourceQuery(query);
    setLibrary("sources");
    window.scrollTo({ top: 0 });
  }, []);
  const analysis = useMemo(() => (model ? analyze(model) : null), [model]);
  const runVerification = useCallback(
    async (options: { trials: number; seed?: number }) => {
      setVerifying(true);
      setError("");
      try {
        await flush();
        setVerification(await api(prefix + "/core/verify", options));
      } catch (e) {
        setError("验证失败：" + (e as Error).message);
      } finally {
        setVerifying(false);
      }
    },
    [flush, prefix],
  );

  if (!model || !analysis)
    return (
      <p className={"rw-loading" + (error ? " is-bad" : "")} role="status">
        {error || "正在加载工作台…"}
      </p>
    );

  // 恢复级别、参数和架构图位置的叫法随口径切换：子组件渲染之前先定下来
  setNaming(model);
  const target = model.scenario.target,
    current = analysis.baseline.system.availability,
    designed = analysis.design.system.availability,
    stale = !!verification && verification.modelHash !== analysis.hash,
    overBudget = analysis.baselineGaps.filter((g) => g.status !== "met").length,
    enabled = model.measures.filter((m) => m.enabled).length;
  const verifyTone: Tone =
    !verification || stale
      ? "idle"
      : verification.verdict === "pass"
        ? "good"
        : verification.verdict === "warn"
          ? "warn"
          : "bad";
  // 结论按步骤逐步揭示：第 1 步只看目标，第 2 步才出现现状，第 3 步起才出现设计后和验证结论。
  // 基础库不属于某一步，按全部可见处理。
  // 2026-12-13 之前建的任务里，弹性恢复还是“成功后再走 CKPT 回滚”的旧走法
  const oldRoute = auditRecoveryRoute(model);
  const showCurrent = library || step >= 1,
    showDesign = library || step >= 2;
  const summaries: { text: string; tone: Tone }[] = [
    {
      text: `${allocationMethodInfo[model.allocation.method].name} · ${model.modules.length} 个模块`,
      tone: analysis.allocation.feasible ? "good" : "bad",
    },
    !showCurrent
      ? { text: "待评估", tone: "idle" }
      : {
          text:
            current >= target
              ? `现状 ${percent(current)} · 已达标`
              : `现状 ${percent(current)} · ${overBudget} 个模块超预算`,
          tone: current >= target ? "good" : "bad",
        },
    !showDesign
      ? { text: "待设计", tone: "idle" }
      : {
          text:
            designed >= target
              ? `${enabled} 项措施 · 设计达标`
              : `${enabled} 项措施 · 还差 ${((target - designed) * 100).toFixed(2)} pp`,
          tone: designed >= target ? "good" : "warn",
        },
    !showDesign
      ? { text: "待验证", tone: "idle" }
      : {
          text: !verification
            ? "尚未验证"
            : stale
              ? "参数已变，需重新验证"
              : verification.verdict === "pass"
                ? "验证通过"
                : verification.verdict === "warn"
                  ? "通过，有待确认项"
                  : "未通过",
          tone: verifyTone,
        },
  ];
  const value: WorkbenchValue = {
    model,
    analysis,
    update,
    verification,
    stale,
    verifying,
    runVerification,
    goto,
    showSources,
  };
  const StepView = [StepAllocate, StepAssess, StepDesign, StepVerify][step];
  // 组网口径：第 1 步从组网开始，后面几步按中断和恢复方式的口径说明
  const stepList = model.topology
      ? steps.map((item, index) =>
          index === 0 ? { ...item, name: "组网与目标" } : item,
        )
      : steps,
    purposeList = model.topology
      ? [
          "先定怎么组网，规模和部件数量由组网算出；再按规模确定系统目标，分到每个模块。",
          "由组网、器件失效率、故障模式和恢复链算出现状，标在架构图上；看每种故障最后以哪种方式恢复。",
          "措施分为组件级和系统级两层；系统级按无感、step 级、弹性、进程级、任务级、人工恢复分开，各管各的故障，收益分开看。",
          purposes[3],
        ]
      : purposes;
  // 轨道从现状与目标中较低者下方留出余量起算，便于看清三个位置。
  const floor = Math.max(
      0,
      Math.min(
        showCurrent ? current : target,
        showDesign ? designed : target,
        target,
      ) - 0.08,
    ),
    position = (v: number) =>
      Math.max(0, Math.min(100, ((v - floor) / (1 - floor)) * 100));

  return (
    <WorkbenchContext.Provider value={value}>
      <div className="rw-app">
        <header className="rw-topbar">
          <button className="rw-brand" onClick={onHome} title="返回任务主页">
            <span className="rw-logo" aria-hidden>
              R
            </span>
            <span>ReMAP</span>
          </button>
          <ChevronRight size={16} className="rw-crumb" aria-hidden />
          <input
            className="rw-task-name"
            aria-label="任务名称"
            defaultValue={task.name}
            maxLength={120}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (!name) e.target.value = task.name;
              else if (name !== task.name)
                void api(prefix, { name }, "PATCH")
                  .then(() => onRename(name))
                  .catch((err) => setError((err as Error).message));
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <span className="rw-save" role="status">
            {saveState === "saving"
              ? "正在保存…"
              : saveState === "error"
                ? "保存失败"
                : "已保存"}
          </span>
          <button
            className={"rw-button" + (library ? " is-active" : "")}
            aria-pressed={!!library}
            onClick={() => {
              setLibrary(library ? false : "modes");
              window.scrollTo({ top: 0 });
            }}
          >
            <Database size={16} aria-hidden />
            基础库配置
          </button>
          <button
            className="rw-button"
            onClick={() =>
              void downloadReport(
                task.name,
                model,
                analysis,
                stale ? null : verification,
              ).catch((e) => setError((e as Error).message))
            }
          >
            <FileDown size={16} aria-hidden />
            导出报告
          </button>
          <button
            className="rw-button"
            disabled={exporting}
            title="导出立项汇报 PPT：白底 16:9，图表可在 PowerPoint 里继续编辑"
            onClick={async () => {
              setExporting(true);
              try {
                await downloadDeck(
                  task.name,
                  model,
                  analysis,
                  stale ? null : verification,
                );
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setExporting(false);
              }
            }}
          >
            <Presentation size={16} aria-hidden />
            {exporting ? "正在生成…" : "导出 PPT"}
          </button>
          <div className="rw-menu">
            <button
              className="rw-icon-button"
              aria-label="更多操作"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <MoreHorizontal size={18} />
            </button>
            {menu && (
              <div
                className="rw-menu-list"
                role="menu"
                onClick={() => setMenu(false)}
              >
                <button
                  role="menuitem"
                  onClick={() => {
                    void saveFile(
                      task.name + "-模型.json",
                      JSON.stringify(model, null, 2),
                      "application/json",
                    ).catch((e) => setError((e as Error).message));
                  }}
                >
                  导出模型参数（JSON）
                </button>
                <button role="menuitem" onClick={() => showSources()}>
                  数据来源与口径
                </button>
                <button
                  role="menuitem"
                  onClick={() => {
                    if (
                      confirmAction(
                        "恢复默认场景会覆盖当前任务的全部参数，验证记录保留。确定继续？",
                      )
                    )
                      void flush()
                        .then(() => api(prefix + "/core/reset", {}))
                        .then((state) => {
                          latest.current = state.model;
                          setModel(state.model);
                        })
                        .catch((e) => setError((e as Error).message));
                  }}
                >
                  恢复默认场景
                </button>
                {!model.requirements && (
                  <button
                    role="menuitem"
                    title="2026-11-19 约束研究的输入：50 万卡网络单独 63%、非网络合计 60%；系统目标 95%、网络 98%、供电与冷却 99.999%。与默认场景是两套独立的输入"
                    onClick={() => {
                      if (
                        confirmAction(
                          "载入后会用 2026-11-19 的约束研究场景替换当前任务的全部参数（故障模式、措施和目标）。继续？",
                        )
                      )
                        update((d) => {
                          delete d.topology;
                          // 出处跟着场景走：换了场景，原来的登记不再适用
                          delete d.origins;
                          delete d.originValues;
                          Object.assign(d, novemberReferenceScenario());
                        });
                    }}
                  >
                    载入域级约束场景
                  </button>
                )}
                <button
                  role="menuitem"
                  title="1 万卡的独立输入：目标 98.5%，现状 MTBF 30 小时，光模块换 Hi-One 后 MTBF 1200 小时；不设备卡和容错组网，检查点公共开销单列。与默认的 50 万卡场景互不影响，“恢复默认场景”可回到 50 万卡"
                  onClick={() => {
                    if (
                      confirmAction(
                        "载入后会用 1 万卡场景替换当前任务的全部参数（规模、目标、故障模式和措施）；之后可用“恢复默认场景”回到 50 万卡。继续？",
                      )
                    )
                      update((d) => {
                        delete d.requirements;
                        delete d.topology;
                        delete d.origins;
                        delete d.originValues;
                        Object.assign(d, tenThousandCardScenario());
                      });
                  }}
                >
                  载入 1 万卡场景
                </button>
                <button
                  role="menuitem"
                  title="组网口径：先选组网（pod、超节点、各层怎么连、部件数量），再评估；系统 MTBF 只数打断任务的故障，恢复分无感 / step 级 / 弹性 / 进程级 / 任务级 / 人工六类，不按恢复域折算。与默认场景、1 万卡场景互不影响"
                  onClick={() => {
                    if (
                      confirmAction(
                        "载入后会用组网口径的场景替换当前任务的全部参数（组网、规模、目标、故障模式和措施）；之后可用“恢复默认场景”回到原来的场景。继续？",
                      )
                    )
                      update((d) => {
                        delete d.requirements;
                        delete d.origins;
                        delete d.originValues;
                        Object.assign(d, topologyScenario());
                      });
                  }}
                >
                  载入组网口径场景
                </button>
                {!isStatic && (
                  <button
                    role="menuitem"
                    onClick={() =>
                      void flush().then(() =>
                        location.assign(
                          location.pathname +
                            "?task=" +
                            encodeURIComponent(task.id) +
                            "&ui=classic",
                        ),
                      )
                    }
                  >
                    打开专家模式（经典工作台）
                  </button>
                )}
              </div>
            )}
          </div>
        </header>

        <section className="rw-summary" aria-label="场景与结论">
          <div className="rw-scenario">
            <label>
              <span>规模</span>
              <NumberField
                label="集群规模（卡）"
                value={model.scenario.cards}
                min={1}
                max={10000000}
                digits={0}
                suffix="卡"
                width={132}
                onCommit={(v) =>
                  update((d) => {
                    if (d.topology) {
                      // 组网口径：规模由组网给出，改规模就是改超节点数
                      d.topology.supernodes = Math.max(
                        1,
                        Math.round(
                          v / topologyCounts(d.topology).cardsPerSupernode,
                        ),
                      );
                      syncTopology(d);
                      return;
                    }
                    // 规模变了，目标跟着“规模—目标”对照走
                    d.scenario.cards = Math.round(v);
                    // 有域级要求时按参考规模折算，否则查“规模—目标”对照
                    const next = d.requirements
                      ? targetAtScale(d, d.scenario.cards)
                      : targetFromCurve(
                          d.scenario.targetCurve,
                          d.scenario.cards,
                        );
                    if (next) d.scenario.target = next;
                  })
                }
              />
            </label>
            <label>
              <span>
                评估窗口（
                {Math.abs(model.scenario.hours - 168) < 1e-9
                  ? "1 周"
                  : `约 ${Number((model.scenario.hours / 168).toFixed(2))} 周`}
                ）
              </span>
              <NumberField
                label="评估窗口（小时）"
                value={model.scenario.hours}
                min={1}
                max={8760}
                digits={1}
                suffix="小时"
                width={112}
                onCommit={(v) => update((d) => void (d.scenario.hours = v))}
              />
            </label>
            <label>
              <span>可用度目标</span>
              <NumberField
                label="可用度目标（%）"
                value={model.scenario.target}
                factor={100}
                min={0.01}
                max={0.99999}
                digits={3}
                suffix="%"
                width={104}
                onCommit={(v) =>
                  update((d) => {
                    d.scenario.target = v;
                    if (d.requirements) {
                      // 有域级要求时，把当前规模的目标折算回参考规模
                      const r = d.requirements;
                      r.systemTarget =
                        v > 1 - r.overheadBudget
                          ? v
                          : (1 - r.overheadBudget) /
                            (1 +
                              (((1 - r.overheadBudget) / v - 1) *
                                r.referenceCards) /
                                d.scenario.cards);
                      return;
                    }
                    // 直接改目标，等于给当前规模指定一个目标点；组网口径按名义规模（档数 × 1 万）记
                    const curve = d.scenario.targetCurve,
                      cards = d.topology
                        ? topologyCounts(d.topology).nominalCards
                        : d.scenario.cards,
                      at = curve.findIndex((p) => p.cards === cards);
                    if (at >= 0) curve[at].target = v;
                    else if (curve.length < 12)
                      curve.push({ cards, target: v });
                  })
                }
              />
            </label>
          </div>
          <div className="rw-kpis">
            {!showCurrent && (
              <div className="rw-kpi is-lead">
                <span>目标</span>
                <strong>{percent(target)}</strong>
                <small>现状在第 2 步评估，设计后在第 3 步给出</small>
              </div>
            )}
            {showCurrent && (
              <div className={"rw-kpi" + (showDesign ? "" : " is-lead")}>
                <span>现状</span>
                <strong>{percent(current)}</strong>
                <small className={current >= target ? "is-good" : "is-bad"}>
                  {current >= target
                    ? "已达标"
                    : "距目标 " + points(current - target)}
                </small>
              </div>
            )}
            {showDesign && (
              <>
                <ArrowRight size={18} className="rw-kpi-arrow" aria-hidden />
                <div className="rw-kpi is-lead">
                  <span>设计后</span>
                  <strong>{percent(designed)}</strong>
                  <small className={designed >= target ? "is-good" : "is-bad"}>
                    {designed >= target
                      ? "达标，余量 " + points(designed - target)
                      : "距目标 " + points(designed - target)}
                  </small>
                </div>
              </>
            )}
            <div
              className="rw-track"
              role="img"
              aria-label={[
                showCurrent && `现状 ${percent(current)}`,
                showDesign && `设计后 ${percent(designed)}`,
                `目标 ${percent(target)}`,
              ]
                .filter(Boolean)
                .join("，")}
            >
              <div className="rw-track-bar">
                {showDesign && (
                  <span
                    className="rw-track-gain"
                    style={{
                      left: position(Math.min(current, designed)) + "%",
                      width:
                        Math.abs(position(designed) - position(current)) + "%",
                    }}
                  />
                )}
                {showCurrent && (
                  <i
                    className="is-current"
                    style={{ left: position(current) + "%" }}
                  />
                )}
                {showDesign && (
                  <i
                    className="is-design"
                    style={{ left: position(designed) + "%" }}
                  />
                )}
                <i
                  className="is-target"
                  style={{ left: position(target) + "%" }}
                >
                  <b>目标 {percent(target)}</b>
                </i>
              </div>
              <div className="rw-track-scale">
                <span>{percent(floor, 0)}</span>
                <span>100%</span>
              </div>
            </div>
          </div>
        </section>

        <nav className="rw-steps" aria-label="四步工作流">
          {stepList.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={
                  "rw-step" + (index === step && !library ? " is-active" : "")
                }
                aria-current={index === step && !library ? "step" : undefined}
                onClick={() => goto(index)}
              >
                <span className="rw-step-index">
                  <Icon size={16} aria-hidden />
                </span>
                <span className="rw-step-text">
                  <strong>
                    {index + 1}　{item.name}
                  </strong>
                  <Status tone={summaries[index].tone}>
                    {summaries[index].text}
                  </Status>
                </span>
              </button>
            );
          })}
        </nav>

        {error && (
          <p className="rw-alert is-bad" role="alert">
            {error}
          </p>
        )}

        {oldRoute.length > 0 && (
          <section className="rw-advice is-warn" aria-label="恢复链走法待更新">
            <div>
              <strong>
                这个任务保存的恢复链还是旧走法：弹性恢复成功后再走 CKPT
                回滚、失败转人工（{oldRoute.length} 个故障模式）。
              </strong>
              <p>
                按旧走法，弹性恢复成功后还要回滚，省不下时间，收益会算成很小甚至为负。现在的走法是弹性恢复成功即恢复（不回滚、不重算），失败才走
                CKPT
                回滚。改了之后可用度会变，已有的验证结果需要重新运行；只改走法，不动措施的启用状态和参数——要连默认十项措施一起换，用右上角“更多操作
                → 恢复默认场景”。
              </p>
            </div>
            <button
              className="rw-button is-primary"
              onClick={() =>
                update((d) => {
                  const fixed = correctRecoveryRoute(d);
                  d.modes = fixed.modes;
                  d.measures = fixed.measures;
                })
              }
            >
              改为成功即恢复
            </button>
          </section>
        )}

        {library ? (
          <main className="rw-main">
            <Library
              title={task.name}
              onBack={() => setLibrary(false)}
              tab={library}
              onTab={setLibrary}
              sourceQuery={sourceQuery}
            />
          </main>
        ) : (
          <main className="rw-main">
            <header className="rw-step-head">
              <h1>
                第 {step + 1} 步　{stepList[step].name}
              </h1>
              <p>{purposeList[step]}</p>
            </header>
            <StepView />
            <footer className="rw-step-nav">
              {step > 0 ? (
                <button className="rw-button" onClick={() => goto(step - 1)}>
                  <ArrowLeft size={16} aria-hidden />
                  上一步：{stepList[step - 1].name}
                </button>
              ) : (
                <span />
              )}
              <button
                className="rw-source-link"
                onClick={() => showSources()}
                title="每一项输入是给定的、实测的、来自公开资料的，还是反推或假设的"
              >
                本页数据的来源
              </button>
              {step < 3 ? (
                <button
                  className="rw-button is-primary"
                  onClick={() => goto(step + 1)}
                >
                  下一步：{stepList[step + 1].name}
                  <ArrowRight size={16} aria-hidden />
                </button>
              ) : (
                <span />
              )}
            </footer>
          </main>
        )}
      </div>
    </WorkbenchContext.Provider>
  );
}
