import { useEffect, useMemo, useState } from "react";
import { Pencil, Search } from "lucide-react";
import {
  benchmarks,
  methodNotes,
  originKindNames,
  originKindNotes,
  originKinds,
  provenance,
  provenanceSectionNames,
  provenanceSections,
  provenanceSummary,
  referenceKindNames,
  referenceKinds,
  referenceOf,
  references,
  setOrigin,
  type Origin,
  type OriginKind,
  type ProvenanceRow,
  type ProvenanceSection,
  type Reference,
} from "../../../../packages/core/src/index";
import { useWorkbench } from "./Workbench";
import { duration, fit, percent } from "./format";
import { Dialog, Fold } from "./ui";

type KindFilter = OriginKind | "none" | null;

/** 一组取值和出处都相同的输入：表里并成一行。 */
interface Group {
  id: string;
  section: ProvenanceSection;
  field: string;
  value: string;
  origin: Origin | null;
  changed: boolean;
  was?: string;
  shared: boolean;
  hint?: string;
  tag?: string;
  rows: ProvenanceRow[];
}

function groupRows(rows: readonly ProvenanceRow[]): Group[] {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const id = [
      row.section,
      row.field,
      row.value,
      row.origin?.kind ?? "none",
      row.origin?.note ?? "",
      row.origin?.date ?? "",
      row.changed ? row.was : "",
      row.tag ?? "",
      // 没有登记出处的，各行带的说明不同就不合并
      row.origin ? "" : (row.hint ?? ""),
    ].join("\u0001");
    const found = groups.get(id);
    if (found) found.rows.push(row);
    else
      groups.set(id, {
        id,
        section: row.section,
        field: row.field,
        value: row.value,
        origin: row.origin,
        changed: row.changed,
        was: row.was,
        shared: row.shared,
        hint: row.hint,
        tag: row.tag,
        rows: [row],
      });
  }
  return [...groups.values()];
}

/** 来源类型的小标签。反推和假设用提醒色，其余用中性色。 */
export function OriginChip({ kind }: { kind: OriginKind | "none" }) {
  return (
    <span
      className={"rw-origin is-" + kind}
      title={kind === "none" ? "还没有登记出处" : originKindNotes[kind]}
    >
      {kind === "none" ? "未登记" : originKindNames[kind]}
    </span>
  );
}

function ReferenceLink({ id }: { id: string }) {
  const reference = referenceOf(id);
  if (!reference) return <span className="rw-ref">{id}</span>;
  return reference.url ? (
    <a
      className="rw-ref"
      href={reference.url}
      target="_blank"
      rel="noreferrer"
      title={reference.use}
    >
      {reference.title}
    </a>
  ) : (
    <span className="rw-ref" title={reference.use}>
      {reference.title}
    </span>
  );
}

function subjects(group: Group) {
  const names = [...new Set(group.rows.map((row) => row.subject))];
  return names.length <= 2
    ? { text: names.join("、"), title: undefined }
    : {
        text: `${names[0]} 等 ${names.length} 项`,
        title: names.join("\n"),
      };
}

/**
 * 数据来源：模型里每一项输入是哪来的（给定、实测、公开资料、基线库、反推、假设），
 * 以及口径与方法、参考资料、与公开数据的量级对照。所有步骤共用。
 */
export default function Sources({ query: initial }: { query?: string }) {
  const { model, analysis, update } = useWorkbench(),
    rows = useMemo(() => provenance(model), [model]),
    summary = useMemo(() => provenanceSummary(rows), [rows]),
    [kind, setKind] = useState<KindFilter>(null),
    [section, setSection] = useState<ProvenanceSection | null>(null),
    [query, setQuery] = useState(initial ?? ""),
    [onlyChanged, setOnlyChanged] = useState(false),
    [editing, setEditing] = useState<Group | null>(null);
  useEffect(() => setQuery(initial ?? ""), [initial]);
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return groupRows(
      rows.filter(
        (row) =>
          (!kind || (row.origin?.kind ?? "none") === kind) &&
          (!section || row.section === section) &&
          (!onlyChanged || row.changed) &&
          words.every((word) =>
            [
              row.subject,
              row.field,
              row.value,
              row.origin?.note,
              row.hint,
              row.tag,
            ]
              .join(" ")
              .toLowerCase()
              .includes(word),
          ),
      ),
    );
  }, [rows, kind, section, onlyChanged, query]);
  // 这份模型引用到的参考资料：出处里引用的、组网预设带的，加上口径与方法里引用的
  const cited = useMemo(() => {
    const ids = new Set<string>();
    for (const row of rows)
      for (const id of row.origin?.refs ?? []) ids.add(id);
    for (const note of methodNotes) for (const id of note.refs) ids.add(id);
    for (const item of benchmarks) for (const id of item.refs) ids.add(id);
    return ids;
  }, [rows]);
  const weak = rows.filter(
      (row) =>
        !row.origin ||
        row.origin.kind === "derived" ||
        row.origin.kind === "assumed",
    ).length,
    baseline = analysis.baseline.system,
    design = analysis.design.system,
    interrupts = baseline.mtbfHours > 0 ? 1 / baseline.mtbfHours : 0;

  return (
    <div className="rw-stack">
      <section className="rw-card" aria-label="来源汇总">
        <div className="rw-card-head">
          <h2>每一项输入是哪来的</h2>
          <span className="rw-hint">
            共 {summary.total} 项输入
            {summary.changed > 0 && `，${summary.changed} 项登记后改过`}
          </span>
        </div>
        <p className="rw-lead">
          {weak > 0 ? (
            <>
              其中 <b>{weak}</b>{" "}
              项是反推或假设（或还没登记），结论对它们的依赖程度见第 4
              步“输入不准对结论影响多大”。
            </>
          ) : (
            "全部输入都有给定、实测或资料出处。"
          )}
          {model.source && (
            <span className="rw-source-note"> {model.source}</span>
          )}
        </p>
        <div className="rw-origin-summary" role="group" aria-label="按来源筛选">
          <button
            className={kind === null ? "is-active" : ""}
            aria-pressed={kind === null}
            onClick={() => setKind(null)}
          >
            全部 <small>{summary.total}</small>
          </button>
          {summary.kinds.map((item) => (
            <button
              key={item.kind}
              className={kind === item.kind ? "is-active" : ""}
              aria-pressed={kind === item.kind}
              title={
                item.kind === "none"
                  ? "还没有登记出处"
                  : originKindNotes[item.kind]
              }
              onClick={() => setKind(kind === item.kind ? null : item.kind)}
            >
              <OriginChip kind={item.kind} /> <small>{item.count}</small>
            </button>
          ))}
        </div>
        <div className="rw-origin-filters">
          <label className="rw-search">
            <Search size={15} aria-hidden />
            <input
              aria-label="搜索输入项"
              placeholder="搜索模块、故障、措施或说明"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select
            aria-label="按类别筛选"
            value={section ?? ""}
            onChange={(e) =>
              setSection((e.target.value || null) as ProvenanceSection | null)
            }
          >
            <option value="">全部类别</option>
            {provenanceSections.map((id) => (
              <option key={id} value={id}>
                {provenanceSectionNames[id]}
              </option>
            ))}
          </select>
          {summary.changed > 0 && (
            <label className="rw-check">
              <input
                type="checkbox"
                checked={onlyChanged}
                onChange={(e) => setOnlyChanged(e.target.checked)}
              />
              只看登记后改过的
            </label>
          )}
        </div>
        <div className="rw-table-wrap">
          <table className="rw-table is-sources">
            <caption className="rw-visually-hidden">
              各项输入的取值和出处
            </caption>
            <thead>
              <tr>
                <th scope="col">输入</th>
                <th scope="col">取值</th>
                <th scope="col">来源</th>
                <th scope="col">说明</th>
                <th scope="col" aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {shown.map((group) => {
                const who = subjects(group);
                return (
                  <tr key={group.id}>
                    <th scope="row">
                      <span title={who.title}>{who.text}</span>
                      <small>
                        {provenanceSectionNames[group.section]} · {group.field}
                        {group.tag && ` · ${group.tag}`}
                      </small>
                    </th>
                    <td className="is-value">
                      {group.value}
                      {group.changed && (
                        <small className="rw-origin-changed">
                          登记时是 {group.was}，之后改过
                        </small>
                      )}
                    </td>
                    <td>
                      <OriginChip kind={group.origin?.kind ?? "none"} />
                      {group.origin?.date && <small>{group.origin.date}</small>}
                    </td>
                    <td className="is-note">
                      {group.origin?.note ||
                        (group.origin ? "" : group.hint) || (
                          <span className="rw-hint">没有说明</span>
                        )}
                      {group.origin &&
                        group.hint &&
                        group.hint !== group.origin.note && (
                          <small>{group.hint}</small>
                        )}
                      {(group.origin?.refs.length ?? 0) > 0 && (
                        <small>
                          参考：
                          {group.origin!.refs.map((id, index) => (
                            <span key={id}>
                              {index > 0 && "；"}
                              <ReferenceLink id={id} />
                            </span>
                          ))}
                        </small>
                      )}
                    </td>
                    <td>
                      <button
                        className="rw-icon-button"
                        aria-label={`修改“${who.text} · ${group.field}”的出处`}
                        title="登记或修改出处"
                        onClick={() => setEditing(group)}
                      >
                        <Pencil size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && (
                <tr>
                  <td colSpan={5} className="rw-hint">
                    没有符合条件的输入。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="rw-hint">
          取值和出处都相同的输入并成一行。改了数之后，表里会标出“登记后改过”，提醒出处对应的已经不是现在的值；点右侧的笔可以重新登记。
        </p>
      </section>

      <Fold title="口径与方法：指标怎么定义，算法出自哪里">
        <section className="rw-card" aria-label="口径与方法">
          <dl className="rw-method-notes">
            {methodNotes.map((note) => (
              <div key={note.id}>
                <dt>{note.title}</dt>
                <dd>
                  {note.text}
                  <small>
                    参考：
                    {note.refs.map((id, index) => (
                      <span key={id}>
                        {index > 0 && "；"}
                        <ReferenceLink id={id} />
                      </span>
                    ))}
                  </small>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </Fold>

      <Fold title="与公开数据的量级对照">
        <section className="rw-card" aria-label="量级对照">
          <p className="rw-lead">
            公开文献里同一类量的数值，只用来判断量级是否合理，不是本模型输入的出处。本模型现状：系统
            MTBF {duration(baseline.mtbfHours)}，折合每卡约{" "}
            {fit((interrupts / model.scenario.cards) * 1e9)}{" "}
            FIT（只数打断任务的故障）；备卡冗余 {percent(baseline.reserve ?? 0)}
            ，方案后 {percent(design.reserve ?? 0)}。
          </p>
          <div className="rw-table-wrap">
            <table className="rw-table is-sources">
              <thead>
                <tr>
                  <th scope="col">对照的量</th>
                  <th scope="col">公开文献里的说法</th>
                  <th scope="col">出处</th>
                </tr>
              </thead>
              <tbody>
                {benchmarks.map((item) => (
                  <tr key={item.topic}>
                    <th scope="row">{item.topic}</th>
                    <td className="is-note">{item.finding}</td>
                    <td className="is-note">
                      {item.refs.map((id, index) => (
                        <span key={id}>
                          {index > 0 && "；"}
                          <ReferenceLink id={id} />
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </Fold>

      <Fold title={`参考资料（${cited.size} 份）`}>
        <section className="rw-card" aria-label="参考资料">
          {referenceKinds.map((refKind) => {
            const list = references.filter(
              (reference) =>
                reference.kind === refKind && cited.has(reference.id),
            );
            return list.length ? (
              <div key={refKind} className="rw-reference-group">
                <h3>{referenceKindNames[refKind]}</h3>
                <ul className="rw-references">
                  {list.map((reference) => (
                    <ReferenceItem key={reference.id} reference={reference} />
                  ))}
                </ul>
              </div>
            ) : null;
          })}
          <p className="rw-hint">
            公开资料只用来说明结构或方法，不代表相应厂商的实测失效率。标“只核对到题录”的没有打开原文。
          </p>
        </section>
      </Fold>

      {editing && (
        <OriginDialog
          group={editing}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            update((draft) => {
              for (const row of editing.rows) setOrigin(draft, row.key, next);
            });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function ReferenceItem({ reference }: { reference: Reference }) {
  return (
    <li>
      <span className="rw-reference-title">
        {reference.url ? (
          <a href={reference.url} target="_blank" rel="noreferrer">
            {reference.title}
          </a>
        ) : (
          reference.title
        )}
      </span>
      <small>
        {reference.by}
        {reference.year ? `，${reference.year}` : ""}
        {reference.path && (
          <>
            {" · "}
            <code>{reference.path}</code>
          </>
        )}
        {reference.kind !== "internal" &&
          (reference.checked
            ? ` · ${reference.checked} 打开核对`
            : " · 只核对到题录")}
      </small>
      <p>{reference.use}</p>
    </li>
  );
}

function OriginDialog({
  group,
  onClose,
  onSave,
}: {
  group: Group;
  onClose: () => void;
  onSave: (origin: Origin) => void;
}) {
  const [kind, setKind] = useState<OriginKind>(group.origin?.kind ?? "given"),
    [note, setNote] = useState(group.origin?.note ?? ""),
    [date, setDate] = useState(
      group.origin?.date ?? new Date().toISOString().slice(0, 10),
    ),
    who = subjects(group);
  return (
    <Dialog
      title="登记出处"
      onClose={onClose}
      footer={
        <>
          <button className="rw-button" onClick={onClose}>
            取消
          </button>
          <button
            className="rw-button is-primary"
            onClick={() =>
              onSave({
                kind,
                note: note.trim().slice(0, 800),
                ...(/^\d{4}-\d{2}-\d{2}$/.test(date) ? { date } : {}),
                refs: group.origin?.refs ?? [],
              })
            }
          >
            保存
          </button>
        </>
      }
    >
      <div className="rw-origin-form">
        <p>
          <b>{who.text}</b> · {group.field}，现值 {group.value}
          {group.rows.length > 1 && `（${group.rows.length} 项一起登记）`}
        </p>
        <label>
          <span>来源类型</span>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as OriginKind)}
          >
            {originKinds.map((id) => (
              <option key={id} value={id}>
                {originKindNames[id]}
              </option>
            ))}
          </select>
          <small>{originKindNotes[kind]}</small>
        </label>
        <label>
          <span>说明</span>
          <textarea
            rows={4}
            maxLength={800}
            value={note}
            placeholder="谁在什么时候给的、由哪个数换算来的，或者取这个值的理由"
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <label>
          <span>日期</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      </div>
    </Dialog>
  );
}
