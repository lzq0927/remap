import {
  presetTopology,
  syncTopology,
  topologyCounts,
  topologyPresets,
  topologyTiers,
  type CoreModel,
  type Topology,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import { count, duration, percent } from "./format";
import { NumberField, Toggle } from "./ui";

/** 换了组网或档位后，模型名称跟着改（任务名称不动）。 */
const rename = (draft: CoreModel) => {
  const topology = draft.topology!,
    counts = topologyCounts(topology),
    tier = Number.isInteger(counts.tiers)
      ? `${counts.tiers} 万卡档`
      : `${(counts.cards / 10000).toFixed(1)} 万卡`;
  draft.name = `${tier} · ${topology.name}`;
};

/**
 * 系统组网：先选一种典型组网和规模档位，再按需要改参数。
 * 集群规模、Hi-ONE 和光链路的数量都从这里算出来，后面几步的评估跟着变。
 */
export default function TopologyPanel() {
  const { model, analysis, update } = useWorkbench(),
    topology = model.topology;
  if (!topology) return null;
  const counts = topologyCounts(topology),
    preset = topologyPresets.find((p) => p.preset === topology.preset),
    // 与所选典型组网相比有没有改过参数（超节点数随档位变，不算）
    edited =
      !!preset &&
      (Object.keys(preset) as (keyof Topology)[]).some(
        (key) =>
          key !== "supernodes" &&
          key !== "note" &&
          key in topology &&
          preset[key] !== topology[key],
      ),
    { baseline, design } = analysis,
    linkIds = new Set(
      model.modules.filter((m) => m.unitSource === "link").map((m) => m.id),
    ),
    linkRate = baseline.modules
      .filter((m) => linkIds.has(m.id))
      .reduce((sum, m) => sum + m.interruptRate, 0),
    // 不算光链路时的 MTBF：对应“消除光链路问题后”的口径
    cleared = baseline.system.rate - linkRate,
    set = (mutate: (t: Topology) => void) =>
      update((d) => {
        mutate(d.topology!);
        syncTopology(d);
        rename(d);
      }),
    field = (
      label: string,
      key: Exclude<
        keyof Topology,
        "preset" | "name" | "note" | "linkProtection"
      >,
      options: { min: number; max: number; digits?: number; suffix?: string },
    ) => (
      <label>
        <span>{label}</span>
        <NumberField
          label={label}
          value={topology[key]}
          min={options.min}
          max={options.max}
          digits={options.digits ?? 0}
          suffix={options.suffix}
          onCommit={(v) =>
            set((t) => {
              t[key] = options.digits ? v : Math.round(v);
              if (t.spareCardsPerPod >= t.cardsPerPod)
                t.spareCardsPerPod = t.cardsPerPod - 1;
            })
          }
        />
      </label>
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
        先定怎么组网：集群规模 = 超节点数 × 每个超节点的 pod 数 × 每个 pod
        的卡数，Hi-ONE
        和光链路的数量也由组网算出。选一种典型组网后可以直接改下面的参数，架构图和后面几步的评估随之更新。
      </p>
      <div className="rw-topology-presets" role="radiogroup" aria-label="组网">
        {topologyPresets.map((item) => {
          const active = item.preset === topology.preset;
          return (
            <button
              key={item.preset}
              role="radio"
              aria-checked={active}
              className={active ? "is-active" : ""}
              onClick={() =>
                update((d) => {
                  d.topology = presetTopology(item.preset, counts.tiers);
                  syncTopology(d);
                  rename(d);
                })
              }
            >
              <strong>
                {item.name}
                {active && edited && <em>已改参数</em>}
              </strong>
              <span>{item.summary}</span>
            </button>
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
              : `${count(counts.pods)} 个 pod`,
          ],
          [
            "超节点",
            count(topology.supernodes) + " 个",
            `每个 ${count(counts.cardsPerSupernode)} 卡、${topology.podsPerSupernode} 个 pod`,
          ],
          [
            "Hi-ONE",
            count(counts.hiOne) + " 个",
            `每卡 ${Number(topology.hiOnePerCard.toFixed(2))} 个`,
          ],
          [
            "光链路",
            count(counts.links) + " 条",
            `折合每卡 ${counts.linksPerCard.toFixed(2)} 条`,
          ],
        ].map(([label, value, hint]) => (
          <div key={label} className="rw-stat">
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{hint}</small>
          </div>
        ))}
      </div>
      <div className="rw-topology-mtbf" role="group" aria-label="系统 MTBF">
        <div>
          <span>现状 MTBF</span>
          <strong>{duration(baseline.system.mtbfHours)}</strong>
          <small>现状没有换路重传和降 lane，光链路故障直接打断任务</small>
        </div>
        <div>
          <span>消除光链路问题后</span>
          <strong>{duration(cleared > 0 ? 1 / cleared : Infinity)}</strong>
          <small>不算光链路的中断；其余故障率按万卡 30 小时标定</small>
        </div>
        <div>
          <span>方案后 MTBF</span>
          <strong>{duration(design.system.mtbfHours)}</strong>
          <small>
            第 3 步方案生效后，可用度 {percent(baseline.system.availability)} →{" "}
            {percent(design.system.availability)}
          </small>
        </div>
      </div>

      <div className="rw-form rw-topology-form">
        {field("每个 pod 的卡数（含备份）", "cardsPerPod", {
          min: 1,
          max: 4096,
          suffix: "卡",
        })}
        {field("其中备份卡", "spareCardsPerPod", {
          min: 0,
          max: 4095,
          suffix: "卡",
        })}
        {field("每个 pod 的刀片数（0 表示不分）", "bladesPerPod", {
          min: 0,
          max: 4096,
          suffix: "个",
        })}
        {field("每个超节点的 pod 数", "podsPerSupernode", {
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
        {field("每卡 Hi-ONE 数", "hiOnePerCard", {
          min: 0,
          max: 64,
          digits: 2,
          suffix: "个",
        })}
        {field("每卡光链路数", "linksPerCard", {
          min: 0,
          max: 64,
          digits: 3,
          suffix: "条",
        })}
        {field("每个超节点对外的光链路数", "uplinksPerSupernode", {
          min: 0,
          max: 100000,
          suffix: "条",
        })}
        <label className="rw-topology-switch">
          <span>有冗余链路，可以换路重传、降 lane</span>
          <span>
            <Toggle
              label="有冗余链路，可以换路重传、降 lane"
              checked={topology.linkProtection}
              onChange={(next) => set((t) => void (t.linkProtection = next))}
            />
            <em>
              {topology.linkProtection
                ? "具备：对应措施可在第 3 步启用"
                : "不具备：对应措施不生效"}
            </em>
          </span>
        </label>
      </div>
      {topology.note && (
        <p className="rw-hint rw-topology-note">{topology.note}</p>
      )}
    </section>
  );
}
