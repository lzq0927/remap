import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { analyze, defaultCoreModel } from "../../core/src/index";
import { buildBrief, briefSize } from "../../../apps/web/src/workbench/brief";
import { briefHtml } from "../../../apps/web/src/workbench/brief-html";
import { briefPptx } from "../../../apps/web/src/workbench/brief-pptx";
import { buildReport } from "../../../apps/web/src/workbench/report";

/** 达标方案：采用“只调参数”的一轮推荐（静默故障检出率、在线压测两个参数加码）。 */
function reachingModel() {
  const model = defaultCoreModel(),
    recommendation = analyze(model).recommendation;
  model.measures = recommendation.measures!;
  return model;
}
/** 补措施的达标方案：已启用措施的参数都不动，启用推荐补充的两项（参数为设计假设）。 */
function addedModel() {
  const model = defaultCoreModel();
  for (const m of model.measures) if (m.enabled) m.hold = true;
  const add = analyze(model).recommendation.add;
  for (const m of model.measures) if (add.includes(m.id)) m.enabled = true;
  return model;
}

describe("汇报导出：同一份页面内容输出 PPT 和网页", () => {
  it("默认场景未达标时如实给出差距，图元都落在画布内", () => {
    const model = defaultCoreModel(),
      brief = buildBrief("默认场景", model, analyze(model), null);
    expect(brief.slides.length).toBeGreaterThanOrEqual(10);
    expect(brief.slides[1].title).toContain("距目标还差 4.03 pp");
    const texts = brief.slides
      .flatMap((s) => s.prims)
      .flatMap((p) => (p.t === "text" ? p.runs.map((r) => r.text) : []))
      .join("");
    expect(texts).toContain("48.82%");
    expect(texts).toContain("90.97%");
    expect(texts).toContain("待运行独立验证");
    // 一轮推荐不加机制、只调参数：结论页和路线页都写明调哪两个参数、调到多少
    expect(texts).toContain(
      "不用再加机制，调整 2 个参数可达 95.14%：静默故障在线检测检出率 95% → 97.5%；在线压测增强与筛查故障率 降低 10% → 降低 50%。",
    );
    expect(brief.slides[2].title).toBe(
      "路线：当前方案到 91.0%，不加机制、调整 2 个参数可达标",
    );
    expect(brief.slides[3].title).toContain("只把“弹性恢复”做到头也只到");
    // 进程重调度一直在用、参数不改进：写“保持”，不写“30% → 30%”
    expect(texts).toContain("进程重调度成功率保持 30%");
    expect(texts).not.toContain("30% → 30%");
    expect(texts).toContain("漏检后发现占 56%，进程重调度占 24%");
    // 设计甜点页：没到稳健目标时先给只加码参数的路线
    const sweet = brief.slides.find((s) => s.title.startsWith("设计甜点"))!;
    expect(sweet.title).toBe(
      "设计甜点：加码 6 个参数，可从 91.0% 提到 96.0%，达到稳健目标",
    );
    const sweetTable = sweet.prims.find((p) => p.t === "table")!;
    expect(sweetTable.t === "table" && sweetTable.rows[0].slice(0, 3)).toEqual([
      "1",
      expect.objectContaining({ text: "加码" }),
      expect.objectContaining({ text: "静默故障在线检测" }),
    ]);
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
    expect(analysis.design.system.availability).toBeCloseTo(0.9514, 3);
    expect(analysis.recommendation.kind).toBe("met");
    expect(brief.slides[1].title).toBe(
      "结论：10 项措施可把可用度从 48.8% 提到 95.1%，达到目标",
    );
    expect(brief.slides[2].title).toMatch(
      /^关键立项点：“Hi-One 下一代光模块”的故障率不超过 \d+ FIT$/,
    );
    // 组合收益瀑布的终点就是方案的可用度
    const combined = brief.slides.find((slide) =>
      slide.title.startsWith("组合收益"),
    )!;
    expect(combined.title).toMatch(/逐项叠加到 95\.14%$/);
    // 补措施的达标方案：路线页按证据状态分步，已立项的 10 项不够，补上设计假设的 2 项后达标
    const added = addedModel(),
      addedBrief = buildBrief("补措施", added, analyze(added), null);
    expect(addedBrief.slides[2].title).toBe(
      "路线：已有证据或已立项的 10 项只到 91.0%，补上 2 项后达到 96.1%",
    );
    expect(
      addedBrief.slides[2].prims
        .flatMap((p) => (p.t === "text" ? p.runs.map((r) => r.text) : []))
        .join(""),
    ).toContain("“弹性恢复”不能不做：");
    expect(addedBrief.slides[3].title).toMatch(
      /^关键立项点：“弹性恢复”的成功率不低于 \d+(\.\d)?%$/,
    );
    const html = briefHtml(brief);
    expect(html.match(/class="b-slide"/g)).toHaveLength(brief.slides.length);
    expect(html).toContain("95.14%");
    const pptx = await briefPptx(brief),
      zip = await JSZip.loadAsync(
        (await pptx.write({ outputType: "nodebuffer" })) as Buffer,
      ),
      slides = Object.keys(zip.files).filter((name) =>
        /^ppt\/slides\/slide\d+\.xml$/.test(name),
      );
    expect(slides).toHaveLength(brief.slides.length);
    const first = await zip.file("ppt/slides/slide2.xml")!.async("string");
    expect(first).toContain("95.1%");
    // 详细报告开头带同一套汇报页，后面保留全部明细表
    const report = buildReport("达标方案", model, analysis, null);
    expect(report.match(/class="b-slide"/g)).toHaveLength(brief.slides.length);
    expect(report).toContain("1　目标分配");
  }, 30000);
});
