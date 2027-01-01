import { describe, expect, it } from "vitest";
import {
  analyze,
  benchmarks,
  coreModelSchema,
  defaultCoreModel,
  methodNotes,
  modelHash,
  originKinds,
  provenance,
  provenanceSummary,
  referenceOf,
  references,
  setOrigin,
  tenThousandCardScenario,
  topologyPresets,
  topologyScenario,
  type CoreModel,
} from "../src/index";

const scenarios: Array<[string, () => CoreModel]> = [
  ["默认 50 万卡", defaultCoreModel],
  ["1 万卡", tenThousandCardScenario],
  ["组网口径", () => topologyScenario()],
];

describe("数据来源登记", () => {
  it.each(scenarios)("%s：每一项输入都登记了出处", (_name, build) => {
    const model = build(),
      rows = provenance(model),
      summary = provenanceSummary(rows);
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.filter((row) => !row.origin).map((row) => row.key)).toEqual([]);
    // 刚载入的场景没有“登记后改过”的项
    expect(summary.changed).toBe(0);
    expect(summary.kinds.reduce((sum, k) => sum + k.count, 0)).toBe(
      summary.total,
    );
    for (const row of rows) {
      expect(originKinds).toContain(row.origin!.kind);
      expect(row.origin!.note.trim().length).toBeGreaterThan(3);
      // 引用的参考资料都在目录里
      for (const ref of row.origin!.refs ?? [])
        expect(referenceOf(ref), `${row.key} → ${ref}`).toBeDefined();
    }
    // 键不重复：界面按键登记和修改出处
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it.each(scenarios)(
    "%s：带出处的模型通过校验，出处不进模型指纹",
    (_name, build) => {
      const model = build(),
        bare = structuredClone(model);
      delete bare.origins;
      delete bare.originValues;
      expect(coreModelSchema.safeParse(model).success).toBe(true);
      expect(modelHash(bare)).toBe(modelHash(model));
      expect(analyze(bare).design.system.availability).toBe(
        analyze(model).design.system.availability,
      );
    },
  );

  it("改了数，出处标为“登记后改过”并给出登记时的取值", () => {
    const model = defaultCoreModel(),
      before = provenance(model).find((row) => row.key === "scenario.target")!;
    expect(before.changed).toBe(false);
    model.scenario.target = 0.96;
    const after = provenance(model).find(
      (row) => row.key === "scenario.target",
    )!;
    expect(after.changed).toBe(true);
    expect(after.was).toBe(before.value);
    expect(provenanceSummary(provenance(model)).changed).toBe(1);
    // 重新登记出处后，以当前取值为准
    setOrigin(model, "scenario.target", {
      kind: "given",
      note: "评审会确定的新目标",
      date: "2027-01-01",
      refs: [],
    });
    const again = provenance(model).find(
      (row) => row.key === "scenario.target",
    )!;
    expect(again.changed).toBe(false);
    expect(again.origin!.note).toBe("评审会确定的新目标");
  });

  it("按一类登记的出处对这一类的每一项都生效，单独登记的优先", () => {
    const model = defaultCoreModel(),
      rows = provenance(model),
      shared = rows.filter((row) => row.shared);
    expect(shared.length).toBeGreaterThan(0);
    const one = shared[0];
    setOrigin(model, one.key, {
      kind: "measured",
      note: "现网三个月统计",
      refs: [],
    });
    const after = provenance(model).find((row) => row.key === one.key)!;
    expect(after.shared).toBe(false);
    expect(after.origin!.kind).toBe("measured");
    // 同一类的其他项不受影响
    expect(provenance(model).filter((row) => row.shared).length).toBe(
      shared.length - 1,
    );
  });
});

describe("参考资料与口径说明", () => {
  it("参考资料编号不重复，公开资料都有可查的出处", () => {
    expect(new Set(references.map((r) => r.id)).size).toBe(references.length);
    for (const ref of references) {
      expect(ref.title.trim().length).toBeGreaterThan(3);
      expect(ref.use.trim().length).toBeGreaterThan(3);
      if (ref.kind === "internal") expect(ref.path, ref.id).toBeTruthy();
      else expect(ref.url, `${ref.id} 缺少链接`).toBeTruthy();
      if (ref.url) expect(ref.url).toMatch(/^https:\/\//);
    }
  });

  it("量级对照和口径说明引用的资料都在目录里", () => {
    for (const item of [...benchmarks, ...methodNotes])
      for (const ref of item.refs ?? [])
        expect(referenceOf(ref), `${ref}`).toBeDefined();
    expect(methodNotes.map((note) => note.id)).toEqual(
      expect.arrayContaining([
        "availability",
        "formula",
        "simulation",
        "uncertainty",
      ]),
    );
  });

  it("组网预设引用的资料都在目录里，文字里不出现“光模块”", () => {
    for (const preset of topologyPresets) {
      for (const ref of preset.refs ?? [])
        expect(referenceOf(ref), `${preset.name} → ${ref}`).toBeDefined();
      expect(JSON.stringify(preset)).not.toContain("光模块");
    }
    const model = topologyScenario();
    expect(
      JSON.stringify(
        provenance(model).map((row) => [
          row.subject,
          row.field,
          row.origin?.note,
        ]),
      ),
    ).not.toContain("光模块");
  });
});
