import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
test.use({
  storageState: { cookies: [], origins: [] },
  viewport: { width: 1600, height: 1050 },
});

test("固定域工作流：载入、分配、部件周损失、三线收益、参数调整与导出", async ({
  page,
  request,
}) => {
  const task = await (
    await request.post("/api/tasks", {
      data: { name: "固定约束五规模 " + Date.now() },
    })
  ).json();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // 载入约束场景会替换当前任务的全部参数，界面先确认
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/?task=" + task.id);
  // 默认场景的第 1 步不再有“已知现状与固定目标”一节；约束场景从顶栏“更多操作”里载入
  await expect(
    page.getByRole("region", { name: "已知现状与固定目标" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "载入域级约束场景" }).click();
  const requirements = page.getByRole("region", { name: "已知现状与固定目标" });
  await expect(requirements).toContainText("63.00000%");
  await expect(requirements).toContainText("60.00000%");
  await expect(
    requirements.getByLabel("供电与冷却整项固定目标（%）"),
  ).toHaveValue("99.999");
  const steps = page.getByRole("navigation", { name: "四步工作流" });
  await steps.getByRole("button", { name: /可用度评估/ }).click();
  const gaps = page.getByRole("region", { name: "硬件损失差距排序" });
  // 各模块的目标与差距默认折叠，点开标题才渲染表格
  await expect(gaps).toHaveCount(0);
  await page.getByText(/^各模块的目标与差距：/).click();
  const rows = gaps.locator("tbody tr");
  await expect(rows.nth(0)).toHaveAttribute("data-gap-module", "optical");
  await expect(rows.nth(1)).toHaveAttribute("data-gap-module", "aicore");
  await expect(rows.nth(2)).toHaveAttribute("data-gap-module", "hbm");
  const topology = page.getByRole("region", { name: "系统架构图" });
  const optical = topology.getByRole("button", { name: /^光模块，/ });
  // 对比视图里每行都是“现状 → 改进后”
  await expect(optical).toContainText("周损失 36.4 h");
  await expect(optical).toContainText("频次 166.6 → 16.7 次/周");
  // 第 2 步只有对比视图，没有单独的“设计后”页签
  await expect(topology.getByRole("tab", { name: "设计后" })).toHaveCount(0);
  await steps.getByRole("button", { name: /机制设计/ }).click();
  const curves = page.getByRole("region", { name: "逐措施跨规模收益" });
  await expect(curves).toContainText("99.3287%");
  await curves.getByLabel("收益曲线措施分类").selectOption("mtbf");
  await expect(curves.locator("[data-scale-measure]").first()).toHaveAttribute(
    "data-scale-measure",
    "optical-reliability",
  );
  await expect(curves.getByRole("img")).toHaveCount(6);
  await expect(curves.getByRole("img").first()).toContainText("目标");
  await expect(curves.getByRole("img").first()).toContainText("周损失（h）");
  await expect(
    curves.getByRole("img").first().locator(".rw-benefit-band"),
  ).toHaveCount(4);
  await expect(curves.getByRole("img").first()).toContainText("仅优化该项");
  const hbmCurve = curves.locator('[data-scale-measure="hbm-ecc"]');
  await expect(hbmCurve).toContainText("避免的部件损失");
  await expect(hbmCurve).toContainText("只在已选的降故障率措施之间分摊");
  const before = await hbmCurve.locator("p").first().innerText();
  const ratio = page.getByLabel("HBM 纠错增强 · 故障率 FIT的降低比例");
  await ratio.fill("70");
  await ratio.press("Enter");
  await expect(hbmCurve.locator("p").first()).not.toHaveText(before);
  // 第 3 步已去掉故障链前后对照一节，恢复链参数在恢复链卡片里查看
  await expect(
    page.getByText("部件与故障模式：恢复链参数、频次和周损失前后对照", {
      exact: true,
    }),
  ).toHaveCount(0);
  // 导出的文件名含中文，部分 Chromium 构建不保留；按内容核对报告本身
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出报告", exact: true }).click(),
  ]);
  const exported = readFileSync((await download.path())!, "utf8");
  expect(exported).toContain("可用度设计报告");
  expect(exported).toContain("供电与冷却");
  await expect
    .poll(
      async () =>
        (
          await (await request.get(`/api/tasks/${task.id}/core`)).json()
        ).model.measures.find((m: { id: string }) => m.id === "hbm-ecc")
          .effects[0].value,
    )
    .toBe(0.7);
  expect(errors).toEqual([]);
});
