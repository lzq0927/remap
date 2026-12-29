import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { analyze, defaultCoreModel } from "../../core/src/index";
import { buildBrief, briefSize } from "../../../apps/web/src/workbench/brief";
import { briefHtml } from "../../../apps/web/src/workbench/brief-html";
import { briefPptx } from "../../../apps/web/src/workbench/brief-pptx";
import { buildReport } from "../../../apps/web/src/workbench/report";

/**
 * 达标的参考方案就是默认场景：漏检后的定期校验已并入“静默故障在线检测”（用户 2026-12-14 确认）。
 */
function metModel() {
  return defaultCoreModel();
}
/** “静默故障在线检测”只做检出率、不含漏检后的定期校验：方案到不了目标。 */
function withoutLateAudit() {
  const model = defaultCoreModel(),
    detection = model.measures.find((m) => m.id === "sdc-detection")!;
  detection.effects = detection.effects.filter(
    (e) => e.param !== "lateDetectHours",
  );
  return model;
}
/** 计划值保守的方案：静默检出率 80%，不达标。 */
function underplanned() {
  const model = metModel(),
    plan = (id: string, value: number) =>
      (model.measures.find((m) => m.id === id)!.effects[0].value = value);
  plan("sdc-detection", 0.8);
  return model;
}
/** 达标方案：在保守方案上采用“只调参数”的一轮推荐（静默故障检出率加码）。 */
function reachingModel() {
  const model = underplanned(),
    recommendation = analyze(model).recommendation;
  model.measures = recommendation.measures!;
  return model;
}
/** 补措施的达标方案：已启用措施的参数都不动，启用推荐补充的一项（参数为设计假设）。 */
function addedModel() {
  const model = underplanned();
  for (const m of model.measures) if (m.enabled) m.hold = true;
  const add = analyze(model).recommendation.add;
  for (const m of model.measures) if (add.includes(m.id)) m.enabled = true;
  return model;
}
/** “关键措施与指标要求”那一页的表格，逐行取文字。 */
const focusRows = (brief: ReturnType<typeof buildBrief>) => {
  const focus = brief.slides
    .find((s) => s.title.startsWith("关键措施与指标要求"))!
    .prims.find((p) => p.t === "table")!;
  return focus.t === "table"
    ? focus.rows.map((row) =>
        row.map((cell) => (typeof cell === "string" ? cell : cell.text)),
      )
    : [];
};
const textsOf = (brief: ReturnType<typeof buildBrief>) =>
  brief.slides
    .flatMap((s) => s.prims)
    .flatMap((p) => (p.t === "text" ? p.runs.map((r) => r.text) : []))
    .join("");

describe("汇报导出：同一份页面内容输出 PPT 和网页", () => {
  it("默认场景：漏检后的定期校验并入“静默故障在线检测”，12 项达标；哪些必须做由评估给出", () => {
    const model = defaultCoreModel(),
      brief = buildBrief("默认场景", model, analyze(model), null),
      texts = textsOf(brief),
      titles = brief.slides.map((s) => s.title);
    expect(titles[1]).toBe(
      "结论：12 项措施可把可用度从 59.8% 提到 96.0%，达到目标",
    );
    expect(texts).not.toContain("漏检静默故障定期校验");
    // 两段的提升由模型算出；段内各项平等分摊，叠加的终点就是方案的可用度
    expect(titles.find((t) => t.startsWith("组合收益："))).toMatch(
      /^组合收益：组件级 \+15\.95 pp，系统级 \+20\.21 pp，逐项叠加到 95\.98%$/,
    );
    expect(texts).toContain("每一段内各项不分先后");
    expect(texts).not.toContain("在已选措施基础上提升最大");
    // 哪些必须做由逐项“去掉后重新评估”得到，对照稳健目标（目标 + 1 pp）判断：
    // 方案 95.98% 没有多出稳健目标的余量，去掉后会下降的 9 项都必须做
    expect(titles).toContain(
      "哪些必须做：方案 95.98% 没有多余的稳健余量，这 9 项缺一不可",
    );
    expect(texts).toContain(
      "对照稳健目标（目标 95.00% 之上留 1.00 pp 余量，用来覆盖窗口之间的波动）判断：5 项去掉后跌破目标，4 项去掉后虽然达标、但留不足稳健余量，都必须做（下降不到 0.05 pp 的不算）。",
    );
    const rows = focusRows(brief);
    // 贡献最大的 8 项（按 Shapley 分摊排序）
    expect(rows.slice(0, 8).map((row) => row[1])).toEqual([
      "容错组网",
      "Hi-One 下一代光模块",
      "弹性恢复",
      "静默故障在线检测",
      "CKPT 回滚优化",
      "AICore 静默故障压测",
      "亚健康自感知",
      "HBM 新纠错技术",
    ]);
    expect(rows.map((row) => row[4].startsWith("必须做"))).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      true,
    ]);
    expect(rows[0][4]).toBe("必须做，兑现 ≥ 91%（≤ 2.8%）");
    expect(rows[3].slice(1, 5)).toEqual([
      "静默故障在线检测",
      "系统级·检测",
      "检出率 90% → 95% 等 2 项",
      "必须做，兑现 ≥ 64%（≥ 93.19%）",
    ]);
    // CKPT 回滚优化、AICore 压测、HBM 纠错去掉后仍在 95% 以上，但留不足稳健余量：也必须做
    expect(rows[4][4]).toBe("必须做（去掉后 −0.59 pp，留不足稳健余量）");
    expect(rows[5][4]).toBe("必须做（去掉后 −0.74 pp，留不足稳健余量）");
    expect(rows[7][4]).toBe("必须做（去掉后 −0.25 pp，留不足稳健余量）");
    expect(rows[8].slice(1, 5)).toEqual([
      "智能故障管理 Agent",
      "系统级·恢复",
      "人工恢复耗时 4 小时 → 60 分钟",
      "去掉后几乎不变",
    ]);
    expect(rows[9][4]).toBe("必须做（去掉后 −0.09 pp，留不足稳健余量）");
    // “亚健康自感知”去掉后是 94.995%，刚好在目标线下：两位小数会写成 95.00%，这里多写一位，看得出低于目标
    expect(texts).toContain("94.995%（−0.98 pp）");
    expect(texts).not.toContain("95.00%（−0.98 pp）");
  });
  it("没有余量的方案（不含漏检后的定期校验）：如实写只到 94.4%，路线给出再启用哪一项，去掉后会下降的都必须做", () => {
    const model = withoutLateAudit(),
      brief = buildBrief("默认场景", model, analyze(model), null),
      texts = textsOf(brief),
      titles = brief.slides.map((s) => s.title);
    expect(titles[1]).toBe("结论：当前方案可到 94.4%，距目标还差 0.61 pp");
    expect(titles[2]).toBe("路线：当前方案到 94.4%，再启用 1 项可达标");
    expect(texts).toContain(
      "还差：再启用 算子 ABFT 实时矩阵校验 可达 95.57%。",
    );
    expect(titles.find((t) => t.startsWith("组合收益："))).toMatch(
      /^组合收益：组件级 \+15\.95 pp，系统级 \+18\.62 pp，逐项叠加到 94\.39%$/,
    );
    // 方案没有余量，去掉后可用度会下降的 9 项都必须做
    expect(titles).toContain(
      "哪些必须做：方案没有余量，去掉这 9 项中的任何一项差距都会拉大",
    );
    const rows = focusRows(brief);
    expect(rows.slice(0, 8).map((row) => row[1])).toEqual([
      "容错组网",
      "Hi-One 下一代光模块",
      "弹性恢复",
      "AICore 静默故障压测",
      "CKPT 回滚优化",
      "静默故障在线检测",
      "亚健康自感知",
      "HBM 新纠错技术",
    ]);
    expect(rows.slice(0, 8).every((row) => row[4].startsWith("必须做"))).toBe(
      true,
    );
    expect(rows[0][4]).toBe("必须做（去掉后 −10.77 pp）");
    expect(rows[8].slice(1, 5)).toEqual([
      "智能故障管理 Agent",
      "系统级·恢复",
      "人工恢复耗时 4 小时 → 60 分钟",
      "去掉后几乎不变",
    ]);
  });

  it("未达标的方案如实给出差距和调哪个参数", () => {
    const model = underplanned(),
      brief = buildBrief("保守方案", model, analyze(model), null),
      texts = textsOf(brief);
    expect(brief.slides[1].title).toContain("距目标还差 0.61 pp");
    expect(texts).toContain("59.82%");
    expect(texts).toContain("94.39%");
    // 一轮推荐不加机制、只调参数：结论页和路线页都写明调哪个参数、调到多少
    expect(texts).toContain(
      "不用再加机制，调整 1 个参数可达 95.50%：静默故障在线检测检出率 80% → 90.5%。",
    );
    expect(brief.slides[2].title).toBe(
      "路线：当前方案到 94.4%，不加机制、调整 1 个参数可达标",
    );
    expect(brief.slides[3].title).toContain("只把“容错组网”做到头也只到");
    expect(texts).toContain(
      "漏检后才发现的等待占 67%，进程重调度本身要用的时间占 17%",
    );
    // 设计甜点页：没到稳健目标时给出加码参数的路线
    const sweet = brief.slides.find((s) => s.title.startsWith("设计甜点"))!;
    expect(sweet.title).toBe(
      "设计甜点：加码 2 个参数，可从 94.4% 提到 96.0%，达到稳健目标",
    );
  });
  it("默认场景：两段各提升多少由模型算出，图元都落在画布内", () => {
    const model = metModel(),
      brief = buildBrief("默认场景", model, analyze(model), null);
    expect(brief.slides.length).toBeGreaterThanOrEqual(10);
    expect(brief.slides[1].title).toBe(
      "结论：12 项措施可把可用度从 59.8% 提到 96.0%，达到目标",
    );
    const texts = textsOf(brief);
    expect(texts).toContain("59.82%");
    expect(texts).toContain("95.98%");
    // 路线页按证据状态分步：用户方案的 11 项已经到 95.97%，“机房双路市电与后备电源”只影响机房供配电自己的目标
    expect(brief.slides[2].title).toBe(
      "路线：12 项措施把可用度从 59.8% 带到 96.0%",
    );
    expect(texts).toContain(
      "已有证据或已立项的 11 项：把可用度从 59.82% 提到 95.97%，高于目标 0.97 pp。",
    );
    expect(texts).toContain("待运行独立验证");
    // 组件级 → 系统级（备卡冗余归在系统级）：结论页、分段页和组合收益页用同一组数
    expect(brief.slides.map((s) => s.title)).toContain(
      "先升 MTBF 再降 MTTR：组件级 +15.95 pp，系统级 +20.21 pp",
    );
    expect(texts).toContain(
      "先升 MTBF：组件级高可用 5 项把 MTBF 从 17 分钟 提到 51 分钟，可用度到 75.77%（+15.95 pp）。",
    );
    expect(texts).toContain(
      "再降 MTTR、减备卡：系统级高可用机制 7 项把单次等效损失从 7.2 分钟 缩到 68 秒，备卡冗余 13.00% → 1.80%，可用度到 95.98%（+20.21 pp）。",
    );
    expect(texts).not.toContain("冗余预留");
    const combined = brief.slides.find((slide) =>
      slide.title.startsWith("组合收益"),
    )!;
    expect(combined.title).toBe(
      "组合收益：组件级 +15.95 pp，系统级 +20.21 pp，逐项叠加到 95.98%",
    );
    // 提升不足 0.05 pp 的机房双路、进程重调度不画，也不计入“其余几项”
    const combinedText = combined.prims
      .flatMap((p) => (p.t === "text" ? p.runs.map((r) => r.text) : []))
      .join("|");
    expect(combinedText).toContain("Hi-One 下一代光模块");
    expect(combinedText).not.toContain("机房双路");
    expect(combinedText).not.toContain("进程重调度");
    expect(combinedText).not.toContain("其余 2 项");
    // 进程重调度一直在用、参数不改进：写“保持”，不写“30% → 30%”
    expect(texts).toContain("进程重调度成功率保持 30%");
    expect(texts).not.toContain("30% → 30%");
    expect(texts).toContain(
      "漏检后才发现的等待占 41%，进程重调度本身要用的时间占 31%",
    );
    // 设计甜点页：到稳健目标不用补措施，加码一个参数；起点和终点一位小数下相同，写到两位
    const sweet = brief.slides.find((s) => s.title.startsWith("设计甜点"))!;
    expect(sweet.title).toBe(
      "设计甜点：加码 1 个参数，可从 95.98% 提到 96.01%，达到稳健目标",
    );
    const sweetTable = sweet.prims.find((p) => p.t === "table")!;
    expect(sweetTable.t === "table" && sweetTable.rows[0][0]).toBe("1");
    expect(JSON.stringify(sweetTable)).toContain("静默故障在线检测");
    expect(JSON.stringify(sweetTable)).toContain("漏检后发现时间");
    expect(texts).toContain("措施之间的相互作用：");
    for (const slide of brief.slides)
      for (const prim of slide.prims) {
        const [x, y, w, h] =
          prim.t === "line"
            ? [
                Math.min(prim.x1, prim.x2),
                Math.min(prim.y1, prim.y2),
                Math.abs(prim.x2 - prim.x1),
                Math.abs(prim.y2 - prim.y1),
              ]
            : [prim.x, prim.y, prim.w, prim.t === "table" ? 0 : prim.h];
        for (const value of [x, y, w, h])
          expect(Number.isFinite(value)).toBe(true);
        expect(x, slide.title).toBeGreaterThanOrEqual(-0.01);
        expect(y, slide.title).toBeGreaterThanOrEqual(-0.01);
        expect(x + w, slide.title).toBeLessThanOrEqual(briefSize.width + 0.01);
        expect(y + h, slide.title).toBeLessThanOrEqual(briefSize.height + 0.01);
      }
  });
  it("达标方案：结论页写明达到目标，PPT 每页一张幻灯片，网页与 PPT 页数一致", async () => {
    const model = reachingModel(),
      analysis = analyze(model),
      brief = buildBrief("达标方案", model, analysis, null);
    expect(analysis.design.system.availability).toBeCloseTo(0.955, 3);
    expect(analysis.recommendation.kind).toBe("met");
    expect(brief.slides[1].title).toBe(
      "结论：12 项措施可把可用度从 59.8% 提到 95.5%，达到目标",
    );
    expect(brief.slides[3].title).toMatch(
      /^关键立项点：“容错组网”的备卡冗余不超过 \d+(\.\d+)?%$/,
    );
    // 组合收益瀑布的终点就是方案的可用度
    const combined = brief.slides.find((slide) =>
      slide.title.startsWith("组合收益"),
    )!;
    expect(combined.title).toMatch(/逐项叠加到 95\.50%$/);
    // 补措施的达标方案：路线页按证据状态分步，已立项的 11 项不够，补上设计假设的 2 项后达标
    const added = addedModel(),
      addedBrief = buildBrief("补措施", added, analyze(added), null);
    expect(addedBrief.slides[2].title).toBe(
      "路线：已有证据或已立项的 11 项只到 94.4%，补上 2 项后达到 95.6%",
    );
    expect(
      addedBrief.slides[2].prims
        .flatMap((p) => (p.t === "text" ? p.runs.map((r) => r.text) : []))
        .join(""),
    ).toContain("“容错组网”不能不做：");
    expect(addedBrief.slides[3].title).toMatch(
      /^关键立项点：“容错组网”的备卡冗余不超过 \d+(\.\d+)?%$/,
    );
    const html = briefHtml(brief);
    expect(html.match(/class="b-slide"/g)).toHaveLength(brief.slides.length);
    expect(html).toContain("95.50%");
    const pptx = await briefPptx(brief),
      zip = await JSZip.loadAsync(
        (await pptx.write({ outputType: "nodebuffer" })) as Buffer,
      ),
      slides = Object.keys(zip.files).filter((name) =>
        /^ppt\/slides\/slide\d+\.xml$/.test(name),
      );
    expect(slides).toHaveLength(brief.slides.length);
    const first = await zip.file("ppt/slides/slide2.xml")!.async("string");
    expect(first).toContain("95.5%");
    // 详细报告开头带同一套汇报页，后面保留全部明细表
    const report = buildReport("达标方案", model, analysis, null);
    expect(report.match(/class="b-slide"/g)).toHaveLength(brief.slides.length);
    expect(report).toContain("1　目标分配");
  }, 30000);
});
