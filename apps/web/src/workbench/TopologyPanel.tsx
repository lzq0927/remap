import { useMemo } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  applyMeasures,
  assess,
  connectionScopeNames,
  connectionScopes,
  countBases,
  linkMedia,
  linkMediumNames,
  presetTopology,
  syncTopology,
  topologyCounts,
  topologyFamilies,
  topologyFamilyNames,
  topologyPresets,
  topologyTiers,
  type CoreModel,
  type CountBasis,
  type Topology,
  type TopologyConnection,
  type TopologyPart,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import { count, duration, percent } from "./format";
import { Disclosure, NumberField, TextField, Toggle } from "./ui";

/** 换了组网或档位后，模型名称跟着改（任务名称不动）。 */
const rename = (draft: CoreModel) => {
  const topology = draft.topology!,
    counts = topologyCounts(topology),
    tier = Number.isInteger(counts.tiers)
      ? `${counts.tiers} 万卡档`
      : `${(counts.cards / 10000).toFixed(1)} 万卡`;
  draft.name = `${tier} · ${topology.name}`;
};
/** 组网里会影响评估和呈现的全部参数，拼成一串用来比较。 */
const signature = (t: Topology) =>
  JSON.stringify([
    t.podName,
    t.cardsPerPod,
    t.spareCardsPerPod,
    t.bladesPerPod,
    t.podsPerSupernode,
    t.supernodesPerTier,
    t.layers,
    t.parts.map((p) => [p.id, p.name, p.per, p.count, p.moduleId ?? ""]),
    t.connections.map((c) => [
      c.id,
      c.name,
      c.scope,
      c.medium,
      c.pattern,
      c.per,
      c.count,
      c.protected,
      c.moduleId ?? "",
    ]),
  ]);
const amount = (value: number) =>
  value === 0
    ? "—"
    : count(value, Number.isInteger(value) || value >= 100 ? 0 : 2);
const freshId = (rows: readonly { id: string }[], stem: string) => {
  for (let n = rows.length + 1; ; n++)
    if (!rows.some((row) => row.id === stem + n)) return stem + n;
};

/**
 * 系统组网：先选一种典型组网和规模档位，再按需要改参数。
 * 集群规模、各种部件和各层连接的数量都从这里算出来，后面几步的评估跟着变。
 */
export default function TopologyPanel() {
  const { model, analysis, update } = useWorkbench(),
    topology = model.topology;
  // 各种典型组网放在同一套故障库和措施下比较（都按 1 个万卡档）
  const comparison = useMemo(
    () =>
      !model.topology
        ? []
        : topologyPresets.map((preset) => {
            const draft = structuredClone(model);
            draft.topology = presetTopology(preset.preset, 1);
            syncTopology(draft);
            const counts = topologyCounts(draft.topology),
              before = assess(draft, applyMeasures(draft, new Set())).system,
              after = assess(draft, applyMeasures(draft)).system;
            return { preset, counts, before, after };
          }),
    [model],
  );
  if (!topology) return null;
  const counts = topologyCounts(topology),
    preset = topologyPresets.find((p) => p.preset === topology.preset),
    // 英文名（如 pod）与前后的中文之间留空格
    pod = /^[\x20-\x7e]+$/.test(topology.podName)
      ? ` ${topology.podName} `
      : topology.podName,
    basisName = (per: CountBasis) =>
      per === "card" ? "每卡" : per === "pod" ? `每${pod}`.trim() : "每超节点",
    // 与所选典型组网相比有没有改过参数（超节点数随档位变，不算）
    edited = !!preset && signature(preset) !== signature(topology),
    { baseline, design } = analysis,
    modules = model.modules.filter((m) => m.unitSource),
    set = (mutate: (t: Topology) => void) =>
      update((d) => {
        mutate(d.topology!);
        syncTopology(d);
        rename(d);
      }),
    field = (
      label: string,
      key:
        | "cardsPerPod"
        | "spareCardsPerPod"
        | "bladesPerPod"
        | "podsPerSupernode"
        | "supernodes"
        | "supernodesPerTier",
      options: { min: number; max: number; suffix?: string },
    ) => (
      <label>
        <span>{label}</span>
        <NumberField
          label={label}
          value={topology[key]}
          min={options.min}
          max={options.max}
          digits={0}
          suffix={options.suffix}
          onCommit={(v) =>
            set((t) => {
              t[key] = Math.round(v);
              if (t.spareCardsPerPod >= t.cardsPerPod)
                t.spareCardsPerPod = t.cardsPerPod - 1;
            })
          }
        />
      </label>
    ),
    basisSelect = (
      row: TopologyPart | TopologyConnection,
      onChange: (per: CountBasis) => void,
    ) => (
      <select
        aria-label={row.name + " 按什么配"}
        value={row.per}
        onChange={(e) => onChange(e.target.value as CountBasis)}
      >
        {countBases.map((per) => (
          <option key={per} value={per}>
            {basisName(per)}
          </option>
        ))}
      </select>
    ),
    moduleSelect = (
      row: TopologyPart | TopologyConnection,
      onChange: (moduleId: string) => void,
    ) => (
      <select
        aria-label={row.name + " 对应的故障模块"}
        value={row.moduleId ?? ""}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">不单独计故障</option>
        {modules.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    );

  return (
    <section className="rw-card rw-topology" aria-label="系统组网">
      <div className="rw-card-head">
        <h2>系统组网</h2>
        <div className="rw-tabs" role="tablist" aria-label="万卡档位">
          {topologyTiers.map((tier) => (
            <button
              key={tier}
              role="tab"
              aria-selected={counts.tiers === tier}
              className={counts.tiers === tier ? "is-active" : ""}
              onClick={() =>
                set((t) => void (t.supernodes = t.supernodesPerTier * tier))
              }
            >
              {tier} 万卡档
            </button>
          ))}
        </div>
      </div>
      <p className="rw-hint">
        先定怎么组网：集群规模 = 超节点数 × 每个超节点的{pod}数 × 每个{pod}
        的卡数；每种部件配多少、各层怎么连、多少条，都列在下面两张表里，可以直接改，架构图和后面几步的评估随之更新。
      </p>
      <div role="radiogroup" aria-label="组网">
        {topologyFamilies.map((family) => {
          const items = topologyPresets.filter((p) => p.family === family);
          return (
            <div key={family} className="rw-topology-family">
              <h3>{topologyFamilyNames[family]}</h3>
              <div className="rw-topology-presets">
                {items.map((item) => {
                  const active = item.preset === topology.preset;
                  return (
                    <button
                      key={item.preset}
                      role="radio"
                      aria-checked={active}
                      className={active ? "is-active" : ""}
                      onClick={() =>
                        update((d) => {
                          d.topology = presetTopology(
                            item.preset,
                            Math.max(1, Math.round(counts.tiers)),
                          );
                          syncTopology(d);
                          rename(d);
                        })
                      }
                    >
                      <strong>
                        {item.name}
                        {active && edited && <em>已改参数</em>}
                      </strong>
                      <b>{item.layers}</b>
                      <span>{item.summary}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="rw-stats is-four rw-topology-stats">
        {[
          [
            "集群规模",
            count(counts.cards) + " 卡",
            counts.spareCards > 0
              ? `${count(counts.workingCards)} 工作 + ${count(counts.spareCards)} 备份`
              : `${count(counts.pods)} 个${pod}`,
          ],
          [
            "超节点",
            count(topology.supernodes) + " 个",
            `每个 ${count(counts.cardsPerSupernode)} 卡、${topology.podsPerSupernode} 个${pod}`,
          ],
          [
            "现状 MTBF",
            duration(baseline.system.mtbfHours),
            `可用度 ${percent(baseline.system.availability)}`,
          ],
          [
            "方案后 MTBF",
            duration(design.system.mtbfHours),
            `可用度 ${percent(design.system.availability)}；只数打断任务的故障`,
          ],
        ].map(([label, value, hint]) => (
          <div key={label} className="rw-stat">
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{hint}</small>
          </div>
        ))}
      </div>

      <h3 className="rw-topology-title">
        连接方式
        {topology.layers && <span>{topology.layers}</span>}
      </h3>
      <div className="rw-table-wrap">
        <table className="rw-table rw-topology-table" aria-label="连接方式">
          <thead>
            <tr>
              <th>层</th>
              <th>范围</th>
              <th>介质</th>
              <th>怎么连</th>
              <th>按什么配</th>
              <th className="is-num">条数</th>
              <th className="is-num">每超节点</th>
              <th className="is-num">全集群</th>
              <th>冗余保护</th>
              <th>故障算在</th>
              <th aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {counts.connections.map((row, index) => {
              const patch = (mutate: (c: TopologyConnection) => void) =>
                set((t) => mutate(t.connections[index]));
              return (
                <tr key={row.id}>
                  <td>
                    <TextField
                      label={row.name + " 名称"}
                      value={row.name}
                      fallback={row.name}
                      onCommit={(v) => patch((c) => void (c.name = v))}
                    />
                  </td>
                  <td>
                    <select
                      aria-label={row.name + " 范围"}
                      value={row.scope}
                      onChange={(e) =>
                        patch(
                          (c) =>
                            void (c.scope = e.target
                              .value as TopologyConnection["scope"]),
                        )
                      }
                    >
                      {connectionScopes.map((scope) => (
                        <option key={scope} value={scope}>
                          {connectionScopeNames[scope].replaceAll("pod", pod)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      aria-label={row.name + " 介质"}
                      value={row.medium}
                      onChange={(e) =>
                        patch(
                          (c) =>
                            void (c.medium = e.target
                              .value as TopologyConnection["medium"]),
                        )
                      }
                    >
                      {linkMedia.map((medium) => (
                        <option key={medium} value={medium}>
                          {linkMediumNames[medium]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="rw-topology-how">
                    <TextField
                      label={row.name + " 怎么连"}
                      value={row.pattern}
                      maxLength={200}
                      onCommit={(v) => patch((c) => void (c.pattern = v))}
                    />
                    {row.note && <small>{row.note}</small>}
                  </td>
                  <td>
                    {basisSelect(row, (per) =>
                      patch((c) => void (c.per = per)),
                    )}
                  </td>
                  <td className="is-num">
                    <NumberField
                      label={row.name + " 条数"}
                      value={row.count}
                      min={0}
                      max={1e7}
                      digits={2}
                      onCommit={(v) => patch((c) => void (c.count = v))}
                    />
                  </td>
                  <td className="is-num">{amount(row.perSupernode)}</td>
                  <td className="is-num">{amount(row.total)}</td>
                  <td>
                    <Toggle
                      label={row.name + " 有冗余保护"}
                      checked={row.protected}
                      onChange={(next) =>
                        patch((c) => void (c.protected = next))
                      }
                    />
                  </td>
                  <td>
                    {moduleSelect(row, (moduleId) =>
                      patch((c) => {
                        if (moduleId) c.moduleId = moduleId;
                        else delete c.moduleId;
                      }),
                    )}
                  </td>
                  <td>
                    <button
                      className="rw-icon-button"
                      aria-label={"删除 " + row.name}
                      title="删除这一层"
                      onClick={() =>
                        set((t) => void t.connections.splice(index, 1))
                      }
                    >
                      <Trash2 size={15} aria-hidden />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="rw-topology-actions">
        <button
          className="rw-button"
          disabled={topology.connections.length >= 16}
          onClick={() =>
            set(
              (t) =>
                void t.connections.push({
                  id: freshId(t.connections, "link-"),
                  name: "新的一层",
                  scope: "supernode",
                  medium: "optical",
                  pattern: "",
                  per: "card",
                  count: 0,
                  protected: false,
                  note: "",
                }),
            )
          }
        >
          <Plus size={15} aria-hidden />
          添加一层连接
        </button>
        <span className="rw-hint">
          条数填 0
          表示这一层不单独计链路故障（如背板电互联，故障算在部件上）。“冗余保护”指链路出错时能换路重传或降
          lane：带保护的光链路占 <b>{percent(counts.protectedShare, 0)}</b>
          ，第 3 步里对应的组件级措施（接住的故障算作 MTBF
          补偿）按这个比例生效。
        </span>
      </div>

      <h3 className="rw-topology-title">部件数量</h3>
      <div className="rw-table-wrap">
        <table className="rw-table rw-topology-table" aria-label="部件数量">
          <thead>
            <tr>
              <th>部件</th>
              <th>按什么配</th>
              <th className="is-num">数量</th>
              <th className="is-num">每超节点</th>
              <th className="is-num">全集群</th>
              <th>故障算在</th>
              <th>说明</th>
              <th aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {counts.parts.map((row, index) => {
              const patch = (mutate: (p: TopologyPart) => void) =>
                set((t) => mutate(t.parts[index]));
              return (
                <tr key={row.id}>
                  <td>
                    <TextField
                      label={row.name + " 名称"}
                      value={row.name}
                      fallback={row.name}
                      onCommit={(v) => patch((p) => void (p.name = v))}
                    />
                  </td>
                  <td>
                    {basisSelect(row, (per) =>
                      patch((p) => void (p.per = per)),
                    )}
                  </td>
                  <td className="is-num">
                    <NumberField
                      label={row.name + " 数量"}
                      value={row.count}
                      min={0}
                      max={1e7}
                      digits={2}
                      onCommit={(v) => patch((p) => void (p.count = v))}
                    />
                  </td>
                  <td className="is-num">{amount(row.perSupernode)}</td>
                  <td className="is-num">{amount(row.total)}</td>
                  <td>
                    {moduleSelect(row, (moduleId) =>
                      patch((p) => {
                        if (moduleId) p.moduleId = moduleId;
                        else delete p.moduleId;
                      }),
                    )}
                  </td>
                  <td className="rw-topology-how">
                    <small>{row.note}</small>
                  </td>
                  <td>
                    <button
                      className="rw-icon-button"
                      aria-label={"删除 " + row.name}
                      title="删除这种部件"
                      onClick={() => set((t) => void t.parts.splice(index, 1))}
                    >
                      <Trash2 size={15} aria-hidden />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="rw-topology-actions">
        <button
          className="rw-button"
          disabled={topology.parts.length >= 24}
          onClick={() =>
            set(
              (t) =>
                void t.parts.push({
                  id: freshId(t.parts, "part-"),
                  name: "新部件",
                  per: "pod",
                  count: 1,
                  note: "",
                }),
            )
          }
        >
          <Plus size={15} aria-hidden />
          添加部件
        </button>
        <span className="rw-hint">
          “故障算在”选了模块的行，该模块的数量取自这里（多行相加，折合到每卡）；其余部件的故障率在第
          2 步的故障库里按每卡填。
        </span>
      </div>

      <div className="rw-form rw-topology-form">
        {field(`每个${pod}的卡数（含备份）`, "cardsPerPod", {
          min: 1,
          max: 4096,
          suffix: "卡",
        })}
        {field("其中备份卡", "spareCardsPerPod", {
          min: 0,
          max: 4095,
          suffix: "卡",
        })}
        {field(`每个${pod}的刀片或节点数`, "bladesPerPod", {
          min: 0,
          max: 4096,
          suffix: "个",
        })}
        {field(`每个超节点的${pod}数`, "podsPerSupernode", {
          min: 1,
          max: 4096,
          suffix: "个",
        })}
        {field("超节点数", "supernodes", {
          min: 1,
          max: 100000,
          suffix: "个",
        })}
        {field("每个万卡档的超节点数", "supernodesPerTier", {
          min: 1,
          max: 10000,
          suffix: "个",
        })}
      </div>
      {topology.note && (
        <p className="rw-hint rw-topology-note">{topology.note}</p>
      )}

      <Disclosure title="各种组网对照：几层、怎么连、同一套故障率下的结果">
        <div className="rw-table-wrap">
          <table className="rw-table rw-topology-compare" aria-label="组网对照">
            <thead>
              <tr>
                <th>组网</th>
                <th>层数与连接</th>
                <th className="is-num">万卡档规模</th>
                <th className="is-num">光链路 / 卡</th>
                <th className="is-num">带保护</th>
                <th className="is-num">MTBF 与可用度（现状 → 方案后）</th>
              </tr>
            </thead>
            <tbody>
              {comparison.map(({ preset: item, counts: c, before, after }) => (
                <tr
                  key={item.preset}
                  className={
                    item.preset === topology.preset ? "is-current" : ""
                  }
                >
                  <td>
                    <b>{item.name}</b>
                    <small>{topologyFamilyNames[item.family]}</small>
                  </td>
                  <td className="rw-topology-how">
                    {item.layers}
                    {item.connections.map((link) => (
                      <small key={link.id}>
                        {link.name}（{linkMediumNames[link.medium]}）：
                        {link.pattern}
                      </small>
                    ))}
                  </td>
                  <td className="is-num">
                    {count(c.cards)} 卡
                    <small>
                      {item.supernodesPerTier} × {count(c.cardsPerSupernode)}
                    </small>
                  </td>
                  <td className="is-num">{c.linksPerCard.toFixed(2)}</td>
                  <td className="is-num">{percent(c.protectedShare, 0)}</td>
                  <td className="is-num">
                    {duration(before.mtbfHours)} → {duration(after.mtbfHours)}
                    <small>
                      {percent(before.availability)} →{" "}
                      {percent(after.availability)}
                    </small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="rw-hint">
          各种组网都换到当前这套故障库和措施下、按 1
          个万卡档算，只比较结构带来的差别：光链路多少条、有没有冗余保护。“业界已部署”“未来方向”的结构取自公开资料，条数是按各层不收敛数出来的，故障率不是这些厂商的实测；出处见选中该组网后表格下方的说明。
        </p>
      </Disclosure>
    </section>
  );
}
