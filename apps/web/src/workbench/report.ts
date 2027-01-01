import {
  allocationMethodInfo,
  applyMeasures,
  assess,
  auditLibraryMeasures,
  checkpointOverhead,
  evidenceStateNames,
  faultKindNames,
  layerOf,
  loadPerTenThousand,
  lossPerEvent,
  measureCategoryNames,
  measureLayerNames,
  measureLayers,
  measureScaleStudy,
  methodNotes,
  originKindNames,
  originKindNotes,
  pathStageOf,
  provenance,
  priorityPath,
  type Analysis,
  type CoreModel,
  type VerificationResult,
} from "../../../../packages/core/src/index";
import { measureCurveSvg } from "./measure-curve";
import {
  buildBrief,
  changePoints,
  citedReferences,
  referenceLocator,
  referenceStatus,
  scaleText,
  sourceCountsText,
  sourceGroups,
  uncertaintyText,
} from "./brief";
import { briefBody, briefScript, briefStyles } from "./brief-html";
import { effectText, ladderText } from "./helpers";
import {
  count,
  duration,
  fit,
  frequency,
  hours,
  percent,
  percentAgainst,
  points,
  saveFile,
  times,
} from "./format";

const escape = (text: unknown) =>
  String(text).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const table = (head: string[], rows: unknown[][]) =>
  `<table><thead><tr>${head.map((h) => `<th>${escape(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table>`;

/**
 * 生成可离线打开的报告：前面是图文汇报页，后面是四步的全部明细表；
 * 数值与界面取自同一份解析结果。
 */
export function buildReport(
  title: string,
  model: CoreModel,
  analysis: Analysis,
  verification: VerificationResult | null,
) {
  // 仍在使用旧版“阶段节省 = 整段恢复时间”口径的措施，其验证结论不再有效。
  const invalidRecovery = auditLibraryMeasures(model).some(
    (issue) => model.measures.find((m) => m.id === issue.id)?.enabled,
  );
  if (invalidRecovery) verification = null;
  const { scenario } = model,
    {
      baseline,
      design,
      allocation,
      baselineGaps,
      designGaps,
      contributions,
      recommendation,
    } = analysis,
    method = allocationMethodInfo[allocation.method],
    enabled = model.measures.filter((m) => m.enabled),
    pinned = allocation.modules.filter((m) => m.pinned),
    path = priorityPath(model),
    study = measureScaleStudy(model),
    layerText = (category: (typeof model.measures)[number]["category"]) =>
      layerOf(category) === "system"
        ? `${measureLayerNames.system} · ${measureCategoryNames[category]}`
        : measureLayerNames[layerOf(category)],
    // 按“组件级 → 系统级”分段累计：每一段做完时的可用度
    stageText = (() => {
      const done = new Set<string>(),
        parts: string[] = [];
      let level = baseline.system;
      for (const layer of measureLayers) {
        const ids = enabled.filter((m) => layerOf(m.category) === layer);
        if (!ids.length) continue;
        for (const m of ids) done.add(m.id);
        const next = assess(model, applyMeasures(model, new Set(done))).system,
          change =
            layer === "component"
              ? `MTBF ${duration(level.mtbfHours)} → ${duration(next.mtbfHours)}`
              : `单次等效损失 ${duration(level.mttrHours)} → ${duration(next.mttrHours)}` +
                (next.reserve < level.reserve - 1e-9
                  ? `，备卡冗余 ${percent(level.reserve)} → ${percent(next.reserve)}`
                  : "") +
                (ids.some((m) => pathStageOf(m) === "overhead")
                  ? `，检查点公共开销 ${percent(checkpointOverhead(level))} → ${percent(checkpointOverhead(next))}`
                  : "");
        parts.push(
          `${measureLayerNames[layer]} ${ids.length} 项（${change}）${points(next.availability - level.availability)}，到 ${percent(next.availability)}`,
        );
        level = next;
      }
      return parts.join("；");
    })(),
    curve = [...scenario.targetCurve].sort((a, b) => a.cards - b.cards),
    // 逐措施的规模曲线：参考规模下单独启用看不出增益（两位小数下是 0.00 pp）的不画，只列出名字
    visible = (m: (typeof study.measures)[number]) =>
      Math.abs(m.points.at(-1)!.gainPp) >= 0.005,
    shownMeasures = study.measures.filter(visible),
    quietMeasures = study.measures.filter((m) => !visible(m)),
    studyScale = scaleText(study.mtbfOnly.cards),
    // 附录：数据来源、口径与参考资料
    sourceRows = provenance(model),
    sources = sourceGroups(model, sourceRows),
    cited = citedReferences(model, sourceRows),
    // 参考资料按清单顺序编号，正文里用 [n] 指过去
    refMark = (ids: readonly string[]) => {
      const marks = ids
        .map((id) => cited.list.findIndex((ref) => ref.id === id) + 1)
        .filter((n) => n > 0);
      return marks.length ? ` [${marks.join("][")}]` : "";
    },
    uncertainty = verification?.uncertainty
      ? uncertaintyText(verification.uncertainty)
      : null;
  const usage = (value: number) =>
    value <= 1 ? "占用 " + percent(value, 0) : "超预算 " + times(value);
  const verdict = invalidRecovery
    ? "旧验证结论已撤回：恢复阶段节省误写为整段恢复时长，需显式修正并重新验证。"
    : !verification
      ? "尚未对当前参数运行仿真验证。"
      : verification.verdict === "pass"
        ? "仿真验证通过。"
        : verification.verdict === "warn"
          ? "仿真数值达标，仍有待确认项。"
          : "仿真验证未通过。";
  const advice = invalidRecovery
    ? "以下数值仅作旧参数审计，不作为目标达成证据。"
    : recommendation.kind === "met"
      ? "当前设计已达标。"
      : recommendation.kind === "tune"
        ? `不用再加机制，建议调整参数：${recommendation.tune
            .map(
              (move) =>
                `${move.name} ${effectText({ param: move.param!, op: move.op!, value: move.from! })} → ${effectText({ param: move.param!, op: move.op!, value: move.to! })}`,
            )
            .join("；")}，可达到 ${percent(recommendation.availability)}。`
        : recommendation.kind === "add"
          ? `建议再启用：${recommendation.add
              .map((id) => model.measures.find((m) => m.id === id)?.name ?? id)
              .join("、")}，可达到 ${percent(recommendation.availability)}。`
          : `当前搜索到的组合为 ${percent(recommendation.ceiling)}，尚未满足全部目标；仅按系统均值估算还需把全部故障率或单次损失再降低 ${percent(recommendation.furtherReduction, 0)}。`;

  const scaleParagraph = `<p><strong>系统目标随规模变化。</strong>规模越大故障越多，在器件与机制水平不变时 A(N) = 1 / (1 + k·N)，其中 k 是每万卡的损失负荷。给定的目标点：${escape(
    curve
      .map(
        (point) =>
          `${scaleText(point.cards)} ${percent(point.target)}（每万卡损失负荷 ${(loadPerTenThousand(point) * 1000).toFixed(2)}‰）`,
      )
      .join("；"),
  )}。当前规模 ${escape(scaleText(scenario.cards))} 的目标为 ${percent(scenario.target)}。</p>`;

  // 报告开头是图文汇报页（与导出的 PPT 同一份内容），后面是全部明细表
  const brief = buildBrief(title, model, analysis, verification);

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escape(title)} · 可用度设计报告</title>
<style>
body{margin:0;font:15px/1.65 system-ui,-apple-system,"Segoe UI",sans-serif;color:#101828}
.detail{max-width:1040px;margin:40px auto;padding:0 24px}${briefStyles}
h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 8px;padding-top:16px;border-top:1px solid #e4e7ec}
p{margin:8px 0}small,.muted{color:#344961}.curves{display:grid;grid-template-columns:1fr;gap:16px}.curves svg{width:100%;fill:#142d48}article{break-inside:avoid;margin:24px 0}
table{border-collapse:collapse;width:100%;margin:12px 0;font-size:13.5px}th,td{padding:7px 10px;border-bottom:1px solid #e4e7ec;text-align:left;vertical-align:top}
th{color:#475467;font-weight:600;background:#f8f9fb}td:not(:first-child){font-variant-numeric:tabular-nums}
.kpis{display:flex;gap:16px;margin:20px 0}.kpis div{flex:1;padding:14px 16px;border:1px solid #e4e7ec;border-radius:10px}
.kpis strong{display:block;font-size:26px}.formula{font-family:ui-monospace,Menlo,Consolas,monospace;background:#f8f9fb;padding:8px 12px;border-radius:6px;margin:8px 0}
.appendix{font-size:13px;line-height:1.6;color:#344054}.appendix h2{font-size:15px;margin:28px 0 6px}.appendix table{font-size:12px}.appendix td{padding:5px 8px}
.refs{padding-left:26px;margin:8px 0}.refs li{margin:6px 0;overflow-wrap:anywhere}.refs small{color:#667085}.refs a{color:#1d5fd0}.refs code{font-size:12px}
@media print{body{margin:0}}
</style></head><body>
${briefBody(brief)}
<div class="detail">
<h1>${escape(title)}</h1>
<p class="muted">可用度设计报告 · ${escape(new Date().toLocaleString("zh-CN"))} · ${escape(scaleText(scenario.cards))} · 窗口 ${scenario.hours} 小时 · 目标 ${percent(scenario.target)}</p>
<div class="kpis">
<div><small>现状</small><strong>${percent(baseline.system.availability)}</strong><small>距目标 ${points(baseline.system.availability - scenario.target)}</small></div>
<div><small>设计后（解析）</small><strong>${percent(design.system.availability)}</strong><small>距目标 ${points(design.system.availability - scenario.target)}</small></div>
<div><small>设计后（仿真）</small><strong>${verification ? percent(verification.design.mean) : "—"}</strong><small>${verification ? `95% 区间 ${percent(verification.design.interval[0])}–${percent(verification.design.interval[1])}` : "未验证"}</small></div>
</div>
<p><strong>结论：</strong>${escape(verdict)}${escape(advice)}</p>
<p class="muted">${escape(model.source)}</p>

<h2>1　目标分配（${escape(method.name)}）</h2>
${
  model.requirements
    ? `<p>已知现状是按责任域分别评估的输入，各域的现状不能同时当作整系统的现状。保持 FIT、检出率与漏检分支不变，未知的中断恢复段按域级约束反求；部件拆分依赖故障库先验，尚不是实测标定。</p>${table(
        [
          "单独评估的范围",
          "参考规模已知现状",
          "参考规模固定目标",
          "当前规模现状",
          "当前规模设计后",
        ],
        analysis.requirements.map((d) => [
          d.name,
          d.baselineAvailability === null
            ? "由模型评估"
            : percent(d.baselineAvailability),
          d.targetAvailability === null
            ? "剩余预算分配"
            : percent(d.targetAvailability),
          d.targetAvailability === null
            ? percent(d.baseline.availability)
            : percentAgainst(d.baseline.availability, d.targetAvailability),
          d.targetAvailability === null
            ? percent(d.design.availability)
            : percentAgainst(d.design.availability, d.targetAvailability),
        ]),
      )}<p>先冻结网络与供电预算，再分配剩余负荷。规模目标：A*(N) = (1 − o) / (1 + ρ* × N / Nref)，ρ* = (1 − o) / Aref − 1。参考规模 ${escape(scaleText(model.requirements.referenceCards))}，Aref = ${percent(model.requirements.systemTarget)}，固定公共开销预算 o = ${percent(model.requirements.overheadBudget)}。不重复放大器件数量或代际倍率。</p>`
    : scaleParagraph
}
<p><strong>两级分配。</strong>${
    pinned.length
      ? `单次故障影响大的模块先单独指定目标：${escape(pinned.map((m) => `${m.name} ${percent(m.availability)}`).join("、"))}；其余损失负荷用“${escape(method.name)}”分给其他模块。`
      : `没有单独指定目标的模块，全部损失负荷用“${escape(method.name)}”分配。`
  }窗口允许的总损失 ${hours(allocation.lossHours)}，其中${design.system.reserve > 0 && !model.requirements ? `备卡冗余（按方案 ${percent(design.system.reserve)}）与公共开销` : "公共开销"} ${hours(allocation.overheadLossHours)}，可分给各模块 ${hours(allocation.failureLossHours)}。系统允许的损失负荷 ρ* = ${allocation.load.toFixed(4)}。</p>
<div class="formula">A = (1 − 备卡冗余) × (1 − 公共开销) / (1 + ρ)，ρ = Σ λᵢ·MTTRᵢ；ρᵢ* = wᵢ·(ρ* − 已指定)，${escape(method.formula)}</div>
${method.reasoning.map((line) => `<p>· ${escape(line)}</p>`).join("")}
${table(
  [
    "模块",
    "分配方式",
    "目标可用度",
    "每周损失预算",
    "降频次：每周故障 ≤",
    "缩短单次损失 ≤",
  ],
  allocation.modules.map((m) => [
    m.name,
    m.pinned ? "单独指定" : "权重 " + percent(m.weight, 1),
    percent(m.availability),
    hours(m.lossHoursPerWeek),
    m.maxRatePerWeek === null ? "—" : frequency(m.maxRatePerWeek),
    m.maxMttrHours === null ? "—" : duration(m.maxMttrHours),
  ]),
)}

<h2>2　可用度评估（现状）</h2>
<p>故障频次按连续运行 168 小时计算（λ×168）；窗口内实际发生的次数会因停机减少，两者分别列出。周损失为 168×(1−A) 的分摊，包含停机、回滚、降速、污染及备卡冗余、公共开销的等效产出损失。</p>
${table(
  [
    "差距排序 / 部件",
    "故障频次（连续运行）",
    "现状周损失",
    "目标周损失",
    "超预算",
    "设计后周损失",
  ],
  [...baselineGaps]
    .sort((a, b) => b.lossHours - b.budgetHours - (a.lossHours - a.budgetHours))
    .map((g, i) => {
      const b = baseline.modules.find((m) => m.id === g.id)!,
        d = design.modules.find((m) => m.id === g.id)!;
      return [
        `${i + 1}. ${b.name}`,
        frequency(b.rate * 168),
        hours((b.lossHours * 168) / scenario.hours),
        hours((g.budgetHours * 168) / scenario.hours),
        hours(((g.lossHours - g.budgetHours) * 168) / scenario.hours),
        hours((d.lossHours * 168) / scenario.hours),
      ];
    }),
)}
<p>每卡故障率 ${fit(baseline.system.fitPerCard)} FIT，系统故障频次 ${escape(frequency(baseline.system.ratePerWeek))}（MTBF ${duration(baseline.system.mtbfHours)}${baseline.system.slowRatePerWeek > 0 ? `；只数打断任务的故障，另有亚健康 ${escape(frequency(baseline.system.slowRatePerWeek))}` : ""}），单次等效损失 ${duration(baseline.system.mttrHours)}，每周损失 ${hours(baseline.system.lossHoursPerWeek)}；窗口内约 ${count(baseline.system.events, 1)} 次故障，损失 ${hours(baseline.system.lossHours)}。</p>
<div class="formula">每周损失 = 故障频次 × 单次等效损失；单次等效损失 = κ·[ c·t检出 + (1−c)·t发现 + Σₖ 到达ₖ·(pₖ·tₖ + (1−pₖ)·fₖ)·κₖ + 回滚重算 ]</div>
${table(
  [
    "模块",
    "FIT / 卡",
    "故障频次",
    "允许频次",
    "单次等效损失",
    "允许单次损失",
    "可用度",
    "目标",
    "每周损失",
    "每周预算",
    "差距",
  ],
  [...baseline.modules]
    .sort((a, b) => b.lossHours - a.lossHours)
    .map((m) => {
      const gap = baselineGaps.find((g) => g.id === m.id)!,
        budget = allocation.modules.find((b) => b.id === m.id)!;
      return [
        m.name,
        fit(m.fitPerCard),
        frequency(m.ratePerWeek),
        budget.maxRatePerWeek === null ? "—" : frequency(budget.maxRatePerWeek),
        duration(m.mttrHours),
        budget.maxMttrHours === null ? "—" : duration(budget.maxMttrHours),
        percent(m.availability),
        percent(budget.availability),
        hours(m.lossHoursPerWeek),
        hours(budget.lossHoursPerWeek),
        usage(gap.usage),
      ];
    }),
)}
${table(
  [
    "故障模式",
    "模块",
    "类型",
    "单件 FIT",
    "检出率",
    "检测",
    "漏检后发现",
    "恢复阶梯（成功率）",
    "回滚重算",
    "单次等效损失",
    "数据来源",
  ],
  model.modes.map((mode) => [
    mode.name,
    model.modules.find((m) => m.id === mode.moduleId)?.name ?? "",
    faultKindNames[mode.kind],
    fit(mode.fit),
    percent(mode.coverage),
    duration(mode.detectHours),
    duration(mode.lateDetectHours),
    ladderText(mode),
    duration(mode.reworkHours),
    duration(lossPerEvent(mode)),
    mode.evidence,
  ]),
)}

<h2>3　机制设计</h2>
<p>已启用 ${enabled.length} 项措施，可用度由 ${percent(baseline.system.availability)} 提升到 ${percent(design.system.availability)}（${points(design.system.availability - baseline.system.availability)}）。${stageText ? `按“组件级 → 系统级”分段累计：${escape(stageText)}。` : ""}贡献按 Shapley 值分摊，各项相加等于总提升。</p>
${table(
  ["措施", "层级", "参数变化", "Shapley 贡献", "单独启用", "证据", "工程依据"],
  enabled.map((m) => {
    const c = contributions.items.find((item) => item.id === m.id)!;
    return [
      m.name,
      layerText(m.category),
      m.effects.map(effectText).join("；") +
        (m.applicability < 1 ? `（适用 ${percent(m.applicability, 0)}）` : ""),
      changePoints(c.shapley),
      changePoints(c.standalone),
      evidenceStateNames[m.evidence],
      m.rationale,
    ];
  }),
)}
${table(
  ["模块", "现状损失", "设计后损失", "预算", "设计后可用度", "设计后与预算"],
  design.modules.map((m) => {
    const gap = designGaps.find((g) => g.id === m.id)!;
    return [
      m.name,
      hours(baseline.modules.find((b) => b.id === m.id)!.lossHours),
      hours(m.lossHours),
      hours(gap.budgetHours),
      percent(m.availability),
      usage(gap.usage),
    ];
  }),
)}
<p><strong>组合收益路径。</strong>从现状出发，每一步加入在已选措施基础上提升最大的一项${
    path.reachedAt === null
      ? "；措施库用尽仍未达标。"
      : `；做到第 ${path.reachedAt} 项即可达标。`
  }</p>
${table(
  ["顺序", "措施", "层级", "这一步再提升", "累计可用度", "当前设计"],
  path.steps
    .slice(0, Math.min(path.steps.length, (path.reachedAt ?? 10) + 3))
    .map((step, index) => [
      index + 1,
      step.name,
      layerText(step.category),
      changePoints(step.gain),
      percent(step.availability),
      step.enabled ? "已启用" : "未启用",
    ]),
)}
<h3>五规模与逐措施收益</h3><p>${escape(study.basis)} 曲线按 ${escape(studyScale)}下的单项提升排序；不以 Shapley 代替单项曲线。组合 Shapley 的基准是未启用候选改进的冻结现状。</p>
<p>仅启用已选 ${study.mtbfOnly.ids.length} 项降 FIT 措施、全部 MTTR 候选关闭：${escape(studyScale)}可用度 ${percent(study.mtbfOnly.baseline)} → ${percent(study.mtbfOnly.availability)}，整系统净减损 ${hours(study.mtbfOnly.savedHours)}/周。</p>
${table(
  ["规模", "目标", "周损失预算", "现状", "组合", "组合周损失"],
  study.rows.map((r) => [
    scaleText(r.cards),
    percent(r.target),
    hours(r.targetLossHours),
    percentAgainst(r.baseline, r.target),
    percentAgainst(r.combination, r.target),
    hours(r.combinationLossHours),
  ]),
)}
${
  quietMeasures.length
    ? `<p class="muted">下面只画单项增益看得出来的 ${shownMeasures.length} 项措施（共 ${study.measures.length} 项）。另外 ${quietMeasures.length} 项在${escape(studyScale)}下单独启用的增益不到 0.01 pp，没有画曲线：${escape(quietMeasures.map((m) => m.name).join("、"))}。</p>`
    : ""
}
${shownMeasures
  .map(
    (m, i) =>
      `<article><h3>${i + 1}. ${escape(m.name)} · ${m.direction === "mtbf" ? "提升 MTBF" : "降低 MTTR"}</h3><p>${escape(studyScale)}单项增益 ${points(m.points.at(-1)!.gainPp / 100)}，整系统净减损 ${hours(m.points.at(-1)!.savedHours)}/周。${m.points.at(-1)!.fixedExposureSavedHours !== null ? `按现状恢复链及运行暴露避免的部件损失 ${hours(m.points.at(-1)!.fixedExposureSavedHours!)}/周。` : ""}${m.mtbfOnlyShapleyPp !== null ? `MTBF 组 Shapley ${changePoints(m.mtbfOnlyShapleyPp / 100)}（所有 MTTR 候选关闭）。` : ""}</p><div class="curves">${measureCurveSvg(m)}</div><details><summary>准确数值</summary>${table(
        ["规模", "目标", "现状", "仅优化该项", "增益", "周损失", "周减损"],
        m.points.map((p) => [
          scaleText(p.cards),
          percent(p.target),
          percentAgainst(p.baseline, p.target),
          percentAgainst(p.availability, p.target),
          changePoints(p.gainPp / 100),
          hours(p.lossHours),
          hours(p.savedHours),
        ]),
      )}</details></article>`,
  )
  .join("")}

<h2>4　机制验证</h2>
${
  verification?.scales
    ? table(
        [
          "规模",
          "目标",
          "仿真均值",
          "95%均值区间",
          "周损失",
          "窗口达标比例",
          "结论",
        ],
        verification.scales.map((s) => [
          scaleText(s.cards),
          percent(s.target),
          percentAgainst(s.mean, s.target),
          `${percentAgainst(s.interval[0], s.target)}–${percentAgainst(s.interval[1], s.target)}`,
          hours(s.weeklyLossHours),
          percent(s.passRatio, 1),
          s.met ? "通过" : "未通过",
        ]),
      )
    : ""
}
${
  verification?.domains
    ? table(
        ["规模", "单独评估的范围", "目标", "仿真均值", "区间下限", "结论"],
        verification.domains.map((d) => [
          scaleText(d.cards),
          d.name,
          percent(d.target),
          percentAgainst(d.mean, d.target),
          percentAgainst(d.interval[0], d.target),
          d.met ? "通过" : "未通过",
        ]),
      )
    : ""
}
${
  verification
    ? `<p>${count(verification.trials)} 个仿真窗口，随机种子 ${verification.seed}，${escape(new Date(verification.createdAt).toLocaleString("zh-CN"))}。达到目标的窗口占 ${percent(verification.design.passRatio, 1)}${verification.design.passInterval ? `（95% 置信区间 ${percent(verification.design.passInterval[0], 1)}–${percent(verification.design.passInterval[1], 1)}，Wilson 区间）` : ""}，要求不低于 ${percent(scenario.passRatio, 0)}；第 5 百分位窗口 ${percent(verification.design.p05)}。</p>
${
  uncertainty
    ? `<p><strong>输入不准时结论还成立吗。</strong>${escape(uncertainty.summary)}影响最大的输入：${escape(uncertainty.drivers.join("；"))}。浮动范围是按来源类型约定的，不是统计出来的。</p>`
    : ""
}
${table(
  ["判定", "结果", "说明"],
  verification.checks.map((c) => [
    c.title,
    c.state === "pass" ? "通过" : c.state === "warn" ? "待确认" : "未通过",
    c.detail,
  ]),
)}
${table(
  ["模块", "仿真损失", "解析损失", "分配预算", "结论"],
  verification.modules.map((m) => [
    m.name,
    hours(m.simulatedLossHours),
    hours(m.analyticLossHours),
    hours(m.budgetHours),
    m.marginal
      ? "预算内（差值在抽样误差内）"
      : m.withinBudget
        ? "预算内"
        : "超出",
  ]),
)}`
    : "<p>尚未对当前参数运行仿真验证，以上“设计后”结果仅为解析评估。</p>"
}
<p class="muted">说明：仿真校核的是公式有没有算错和窗口之间的波动（verification）；模型与现网是否相符（validation）要靠实测数据，目前还没有做。置信区间只反映随机抽样误差，不包含故障率与恢复参数本身的不确定性。标为“设计假设”或“已立项待验证”的措施，其参数需由工程实测确认。</p>

<section class="appendix">
<h2>附录 A　数据来源与假设</h2>
<p>${escape(sourceCountsText(sourceRows))}。${Object.entries(originKindNames)
    .map(
      ([kind, name]) =>
        `${escape(name)}：${escape(originKindNotes[kind as keyof typeof originKindNotes])}`,
    )
    .join("；")}。</p>
${
  sources.length
    ? `<p>下表列出其中出处为反推、假设或没有登记的输入，以及登记出处之后改过取值的，共 ${count(sources.reduce((sum, g) => sum + g.inputs, 0))} 项；参数、取值和出处都相同的并成一行。每一项输入的完整清单在工具的“基础库配置 → 数据来源”里。</p>
${table(
  ["属于谁", "参数", "取值", "来源类型", "说明"],
  sources.map((g) => [
    g.subject,
    g.field,
    g.value,
    g.kindName,
    (g.changed ? g.changed + "；" : "") + g.note + refMark(g.refs),
  ]),
)}`
    : "<p>没有出处为反推、假设或未登记的输入。每一项输入的完整清单在工具的“基础库配置 → 数据来源”里。</p>"
}
<h2>附录 B　口径与方法</h2>
${methodNotes
  .map(
    (note) =>
      `<p><strong>${escape(note.title)}。</strong>${escape(note.text)}${escape(refMark(note.refs))}</p>`,
  )
  .join("")}
<h2>附录 C　参考资料</h2>
<p>只列本报告实际引用到的：各项输入的出处、所用组网和上面“口径与方法”引用的资料。公开资料只用来说明结构或方法，不代表相应厂商的实测失效率。</p>
<ol class="refs">${cited.list
    .map((ref) => {
      const locator = referenceLocator(ref);
      return `<li>${escape(ref.title)}。${escape(ref.by)}${ref.year && !ref.by.includes(String(ref.year)) ? "，" + ref.year : ""}。${
        ref.url
          ? `<a href="${escape(ref.url)}">${escape(ref.url)}</a>`
          : locator
            ? `<code>${escape(locator)}</code>`
            : ""
      }<br><small>用途：${escape(ref.use)}。${escape(referenceStatus(ref))}。</small></li>`;
    })
    .join("")}</ol>
${cited.missing.length ? `<p>引用了但目录里查不到的资料标识：${escape(cited.missing.join("、"))}。</p>` : ""}
</section>
</div>${briefScript}</body></html>`;
}

export function downloadReport(
  title: string,
  model: CoreModel,
  analysis: Analysis,
  verification: VerificationResult | null,
) {
  return saveFile(
    title + "-可用度设计报告.html",
    buildReport(title, model, analysis, verification),
    "text/html;charset=utf-8",
  );
}

/** 一键导出汇报 PPT：与网页报告开头的汇报页同一份内容，白底 16:9，形状和表格可在 PowerPoint 里继续编辑。 */
export async function downloadDeck(
  title: string,
  model: CoreModel,
  analysis: Analysis,
  verification: VerificationResult | null,
) {
  const { briefPptx } = await import("./brief-pptx"),
    pptx = await briefPptx(buildBrief(title, model, analysis, verification));
  await saveFile(
    title + "-可用度提升方案汇报.pptx",
    (await pptx.write({ outputType: "blob" })) as Blob,
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  );
}
