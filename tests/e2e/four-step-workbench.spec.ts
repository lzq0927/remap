import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";

// 默认界面：不设置 remap.ui，进入四步工作台。
test.use({ storageState: { cookies: [], origins: [] } });

test("四步工作台：分配、评估、设计、验证共用一份模型并保存", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const name = "四步回归 " + Date.now();

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "系统可用度设计与评估" }),
  ).toBeVisible();
  await page.getByLabel("新任务名称").fill(name);
  await page.getByRole("button", { name: "新建任务" }).click();

  const steps = page.getByRole("navigation", { name: "四步工作流" });
  await expect(steps.getByRole("button")).toHaveCount(4);
  await expect(steps.locator('[aria-current="step"]')).toContainText(
    "目标分配",
  );
  const summary = page.getByRole("region", { name: "场景与结论" });
  // 结论按步骤逐步揭示：第 1 步只有目标，看不到现状和设计后
  await expect(summary).toContainText("95.00%");
  await expect(summary).toContainText("现状在第 2 步评估，设计后在第 3 步给出");
  await expect(summary).not.toContainText("59.62%");
  await expect(summary).not.toContainText("95.11%");
  await expect(summary).not.toContainText("距目标");
  await expect(steps).toContainText("待评估");
  await expect(steps).toContainText("待设计");
  await expect(steps).toContainText("待验证");
  await expect(page.getByRole("main")).not.toContainText("59.62%");

  // 第 1 步：预算闭合，切换方法后各模块目标随之变化
  const allocation = page.getByRole("region", { name: "分配结果" });
  await expect(page.getByRole("region", { name: "分配方法" })).toContainText(
    "8.40 h",
  );
  await expect(allocation).toContainText("= 8.40 h，与总预算一致");
  // 规模—目标：10 万卡 99% 与 50 万卡 95% 是同一个单卡可靠性水平
  const scaleTarget = page.getByRole("region", { name: "规模与目标" });
  await expect(scaleTarget).toContainText("1.010 ‰");
  await expect(scaleTarget).toContainText("1.053 ‰");
  await expect(
    scaleTarget.getByRole("img", { name: /规模与可用度/ }),
  ).toBeVisible();
  // 单次故障后果大的模块单独指定目标，不参与按权重分配
  await expect(page.getByRole("region", { name: "高后果模块" })).toContainText(
    "已指定 99.999%",
  );
  const sitePower = allocation.getByRole("row", { name: /机房供配电/ });
  await expect(sitePower).toContainText("单独指定");
  await expect(sitePower).toContainText("年 1 次");
  const optical = allocation.getByRole("row", { name: /光模块/ });
  await expect(optical).toContainText("3.25 h");
  // 允许的故障频次按“每连续运行一周”计
  await expect(optical).toContainText("≤ 37.5 次/周");
  await page.getByRole("radio", { name: /ARINC/ }).check();
  await expect(optical).toContainText("2.25 h");
  await expect(allocation).toContainText("= 8.40 h，与总预算一致");
  await expect(
    page
      .getByRole("region", { name: "架构上的目标" })
      .getByRole("group", { name: /^光模块，目标可用度/ }),
  ).toContainText("2.25 h");
  await expect(page.getByRole("region", { name: "分配依据" })).toContainText(
    "wᵢ = ρᵢ / Σⱼ ρⱼ",
  );
  // 架构图的目标视图只标目标和预算，不带现状
  await expect(
    page.getByRole("region", { name: "架构上的目标" }),
  ).not.toContainText("现状");

  // 第 2 步：模块现状与差距；修改故障率后现状立即更新
  await page.getByRole("button", { name: "下一步：可用度评估" }).click();
  await expect(steps.locator('[aria-current="step"]')).toContainText(
    "可用度评估",
  );
  // 第 2 步出现现状，仍然看不到设计后
  await expect(summary).toContainText("59.62%");
  await expect(summary).not.toContainText("设计后");
  await expect(summary).not.toContainText("95.11%");
  await expect(steps).toContainText("现状 59.62% · 12 个模块超预算");
  await expect(steps).toContainText("待设计");
  await expect(page.getByRole("main")).not.toContainText("设计后");
  const architecture = page.getByRole("region", { name: "系统架构图" });
  // 架构图按硬件拓扑绘制，指标标在对应硬件上：现状与目标可用度、FIT、损失与预算
  await expect(
    architecture.getByRole("img", { name: "系统架构图（现状）" }),
  ).toBeVisible();
  await expect(architecture).toContainText("代表性超节点 · 1024 NPU 模组");
  await expect(architecture).toContainText("互联柜 1");
  await expect(
    architecture.getByRole("button", { name: /可用度/ }),
  ).toHaveCount(14);
  await expect(architecture).toContainText("机房供配电 · 全系统共用");
  const hbm = architecture.getByRole("button", { name: /^HBM，/ });
  await expect(hbm).toContainText("96.32%");
  await expect(hbm).toContainText("99.69%");
  // 架构图上标每周损失和连续运行一周的故障频次
  await expect(hbm).toContainText("周损失 4.40 h");
  await expect(hbm).toContainText("71.4次/周");
  await expect(architecture.getByRole("tab", { name: "设计后" })).toHaveCount(
    0,
  );
  // 差距从频次（MTBF）和单次损失（MTTR）两个角度给出，以周为粒度
  const gapTable = page.getByRole("region", { name: "硬件损失差距排序" });
  await expect(gapTable).toContainText("缩短单次损失");
  await expect(gapTable.getByRole("row", { name: /^光模块/ })).toContainText(
    "317 次/周",
  );
  // 差距从哪边补：每个模块三根横条，给出降频次、缩短单次损失、两边都做各能压到预算的多少倍
  const lever = page.getByRole("region", { name: "差距从哪边补" });
  await expect(lever).toContainText("现状超预算的 12 个模块里");
  await expect(lever.getByRole("row", { name: /^光模块/ })).toContainText(
    "任选一边都能达标",
  );
  await expect(lever.getByRole("row", { name: /^AICore/ })).toContainText(
    "缩短单次损失即可达标",
  );
  // 恢复链：进程重调度 → 弹性恢复 → CKPT 回滚 → 人工，每一环的概率和时间
  const chain = page.getByRole("region", { name: "恢复链与计算过程" });
  // 恢复链排在“各模块的目标与差距”前面
  expect((await chain.boundingBox())!.y).toBeLessThan(
    (await gapTable.boundingBox())!.y,
  );
  await expect(
    chain.getByRole("img", { name: /光模块失效的恢复链（现状）/ }),
  ).toBeVisible();
  await expect(
    chain.getByRole("img", { name: /光模块失效的恢复链（设计后/ }),
  ).toHaveCount(0);
  // 现状没有弹性恢复：这一级不在链上，进程重调度失败后直接走 CKPT 回滚
  await expect(chain.getByRole("row", { name: /弹性恢复/ })).toHaveCount(0);
  await expect(
    chain.getByRole("row", { name: /^恢复 2 · CKPT 回滚/ }),
  ).toBeVisible();
  // 影响范围 40%：实际恢复 13.5 分钟，折成整任务的等效损失是 5.4 分钟
  await expect(chain.getByRole("row", { name: /^单次等效损失/ })).toContainText(
    "5.4 分钟",
  );
  await expect(chain).not.toContainText("设计后");
  // 进程重调度成功率只有 30%，但失败不耗时：成功的那 30% 省下后面的回滚
  await expect(
    chain.getByRole("row", { name: /^恢复 1 · 进程重调度/ }),
  ).toContainText("每次省 1.6 分钟失败不耗时，耗时 ≤ 17.3 分钟 就不亏");
  await expect(
    page.getByRole("region", { name: "可用度计算过程" }),
  ).toContainText("= 59.62%");
  // 可用度公式里冗余预留单独一项：128 张的降级调度颗粒度 ÷ 1024 张的调度域
  await expect(
    page.getByRole("region", { name: "可用度计算过程" }),
  ).toContainText("冗余预留 12.50%");
  await hbm.click();
  const drawer = page.getByRole("dialog", { name: "HBM" });
  const fit = drawer.getByLabel("不可纠正错误 的单件故障率");
  await fit.fill("529");
  await fit.press("Enter");
  await expect(drawer).toContainText("可用度 97.68%");
  await expect(drawer).toContainText("CKPT 回滚");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(summary).not.toContainText("59.62%");
  await hbm.click();
  await fit.fill("850");
  await fit.press("Enter");
  await page.keyboard.press("Escape");
  await expect(summary).toContainText("59.62%");

  // 第 3 步：措施分三类，Shapley 贡献、改进程度收益、组合路径与结论
  await page.getByRole("button", { name: "下一步：机制设计" }).click();
  // 到第 3 步才出现设计后：默认方案 11 项措施，达到 95%
  await expect(summary).toContainText("95.11%");
  await expect(steps).toContainText("11 项措施 · 设计达标");
  const advice = page.getByRole("region", { name: "推荐方案" });
  await expect(advice).toContainText(
    "当前设计已达标：设计后 95.11%，余量 +0.11 pp",
  );
  const component = page.getByRole("region", { name: "组件级高可用" });
  await expect(component).toContainText("Hi-One 下一代光模块");
  await expect(component).toContainText("已启用 4 / 7");
  const system = page.getByRole("region", { name: "系统级高可用机制" });
  await expect(system).toContainText("静默故障在线检测");
  // 第三类：容错组网，减少为降级调度预留的冗余算力
  const tolerant = page.getByRole("region", { name: "容错组网" });
  await expect(tolerant).toContainText("减少冗余预留 · 已启用 1 / 1");
  await expect(tolerant).toContainText("降级调度的颗粒度 ÷ 调度域规模");
  const contribution = page.getByRole("region", { name: "各措施的贡献" });
  await expect(contribution).toContainText("+35.49 pp");
  // 分摊值与“单独做”“最后加”并列给出，并解释先后顺序造成的差别
  await expect(contribution).toContainText(
    "单独做 +13.39 pp · 最后加 +2.71 pp",
  );
  // 参数可调：把静默检出率降到 95% 就不达标；一轮推荐不加机制，只把这个参数调回去
  const coverage = page.getByLabel("静默故障在线检测 · 检出率", {
    exact: true,
  });
  await coverage.fill("95");
  await coverage.press("Enter");
  await expect(summary).toContainText("93.19%");
  await expect(advice).toContainText(
    "不用再加机制，调整 1 个参数即可达到 95.11%",
  );
  const tune = advice.getByRole("list", { name: "建议调整的参数" });
  await expect(tune.getByRole("listitem")).toHaveCount(1);
  await expect(tune).toContainText("静默故障在线检测 · 检出率：95% → 99%");
  await expect(advice).toContainText("进程重调度标了“参数不改进”，不动");
  // 采用建议：启用的措施不变，只改这一个参数，设计达标
  await advice.getByRole("button", { name: "采用建议" }).click();
  await expect(advice).toContainText("当前设计已达标");
  await expect(coverage).toHaveValue("99");
  await expect(summary).toContainText("95.11%");
  // 改进前的参数也能在措施上直接改，并同步到现状评估
  const agentBefore = page.getByLabel(
    "智能故障管理 Agent · 人工恢复 · 耗时（改进前）",
    { exact: true },
  );
  await agentBefore.fill("5");
  await agentBefore.press("Enter");
  await expect(summary).toContainText("59.22%");
  await agentBefore.fill("4");
  await agentBefore.press("Enter");
  await expect(summary).toContainText("59.62%");
  // 系统级按恢复链分为检测、恢复、隔离与弹性、检查点四类，候选可展开
  await expect(system).toContainText("已启用 6 / 22");
  for (const group of ["检测", "恢复", "隔离与弹性", "检查点"])
    await expect(
      system.getByRole("heading", { name: new RegExp("^" + group) }),
    ).toBeVisible();
  await expect(system).toContainText("智能故障管理 Agent");
  await expect(system).toContainText("CKPT 回滚优化");
  // 进程重调度一直在用：在方案里，标着“参数不改进”
  const processCard = page
    .getByRole("article")
    .filter({ hasText: "进程重调度" })
    .first();
  await expect(processCard).toContainText("参数不改进");
  await expect(
    processCard.getByRole("switch", { name: "停用 进程重调度" }),
  ).toBeChecked();
  await system
    .getByRole("button", { name: /显示全部 \d+ 项候选/ })
    .first()
    .click();
  await expect(system).toContainText("链路透明恢复");
  // 各措施值多少、组合收益瀑布
  const benefit = page.getByRole("region", { name: "各措施值多少" });
  // 弹性恢复成功即恢复、不再走 CKPT 回滚：是贡献最大的一项
  await expect(
    page.getByRole("article").filter({ hasText: "弹性恢复" }).first(),
  ).toContainText("+8.07 pp");
  await benefit.getByRole("button", { name: /^显示全部/ }).click();
  await expect(benefit.getByRole("row", { name: /^进程重调度/ })).toContainText(
    "已启用",
  );
  await expect(
    benefit.getByRole("row", { name: /^CKPT 回滚优化/ }),
  ).toContainText("+0.61 pp");
  const path = page.getByRole("region", { name: "组合收益路径" });
  // 默认按“组件级 → 系统级 → 容错组网”分三段排，每段有小计；三段各提升多少由模型算出
  await expect(path).toContainText(
    "从现状 59.62% 出发，分 3 段做：组件级高可用 4 项，MTBF 17 分钟 → 51.4 分钟，可用度 +15.20 pp 到 74.82%",
  );
  await expect(path).toContainText("可用度 +9.05 pp 到 83.87%");
  await expect(path).toContainText(
    "容错组网 1 项，冗余预留 12.50% → 0.78%，可用度 +11.23 pp 到 95.11%",
  );
  await expect(path).toContainText("第一段 · 组件级高可用（升 MTBF）");
  await expect(path).toContainText("MTBF 17 分钟 → 51.4 分钟");
  // 只排已启用的 11 项，和上面打开的机制一一对应：有静默故障在线检测，没有未启用的漏检定期校验
  await expect(path).toContainText("这里排的就是上面已启用的 11 项措施");
  await expect(path).toContainText("全部 11 项做完到 95.11%");
  await expect(
    path.getByRole("row", { name: /^6 静默故障在线检测/ }),
  ).toContainText("83.17%");
  await expect(path).not.toContainText("漏检静默故障定期校验");
  await expect(path.getByRole("row", { name: /^10 进程重调度/ })).toContainText(
    "参数不改进",
  );
  // 组合收益排在“各措施值多少”前面
  expect((await path.boundingBox())!.y).toBeLessThan(
    (await benefit.boundingBox())!.y,
  );
  await expect(path).toContainText("第二段 · 系统级高可用机制（降 MTTR）");
  await expect(path).toContainText("第三段 · 容错组网（减少冗余预留）");
  await expect(path.getByRole("row", { name: /^11 容错组网/ })).toContainText(
    "+11.23 pp",
  );
  await expect(
    path.getByRole("row", { name: /^1 Hi-One 下一代光模块/ }),
  ).toContainText("67.35%");
  // 也可以改成不分层、按提升大小排
  await path.getByRole("tab", { name: "按提升大小" }).click();
  await expect(path.getByRole("row", { name: /^1 弹性恢复/ })).toContainText(
    "73.01%",
  );
  await path.getByRole("tab", { name: "组件级 → 系统级 → 容错组网" }).click();
  await expect(path).toContainText("为什么和右上“各措施的贡献”对不上");
  // 恢复链各环节值多少：弹性恢复成功即恢复之后，240 秒的进程重调度反而多花时间
  const stages = page.getByRole("region", { name: "恢复链各环节的价值" });
  const processStage = stages.getByRole("row", { name: /^进程重调度/ });
  await expect(processStage).toContainText("−0.62 pp");
  await expect(processStage).toContainText("按现在的耗时，成功率 100% 也不够");
  await expect(stages.getByRole("row", { name: /^弹性恢复/ })).toContainText(
    "+2.71 pp",
  );
  await expect(stages.getByRole("row", { name: /^CKPT 回滚/ })).toContainText(
    "+0.28 pp",
  );
  // 现状下还没有弹性恢复：进程重调度失败不耗时，能成功就不亏
  await stages.getByRole("tab", { name: "现状" }).click();
  await expect(processStage).toContainText("失败不耗时，能成功就不亏");
  await expect(processStage).toContainText("耗时 ≤ 17.3 分钟");
  await expect(processStage).toContainText("+3.53 pp");
  await expect(processStage).toContainText("划算");
  await stages.getByRole("tab", { name: "设计后" }).click();
  // 贡献与相互作用：单项收益之和与合计的差来自相互作用；每项措施给出定位
  const interact = page.getByRole("region", { name: "贡献与相互作用" });
  await expect(interact).toContainText("单独做的收益相加是 +48.27 pp");
  await expect(interact).toContainText(
    "重叠最大的是“弹性恢复”和“CKPT 回滚优化”（−5.75 pp）",
  );
  const roles = interact.getByRole("table", { name: "每项措施的定位" });
  await expect(roles.getByRole("row", { name: /^弹性恢复/ })).toContainText(
    "被重叠削弱",
  );
  await expect(
    roles.getByRole("row", { name: /^静默故障在线检测/ }),
  ).toContainText("被重叠削弱");
  // 分摊贡献按环节汇总：容错组网单列一类
  await expect(interact).toContainText("减少冗余预留（容错组网） 1 项+9.98 pp");
  // 设计甜点：稳健目标 = 目标 + 余量；没到时先给只加码参数的路线，不加机制
  const sweet = page.getByRole("region", { name: "设计甜点" });
  await expect(sweet).toContainText("= 96.00%");
  const route = sweet.getByRole("group", { name: "走到甜点的路线" });
  await expect(route).toContainText("从 95.11% 走到 96.00%：启用 2 项措施");
  await expect(
    route.getByRole("row", { name: /启用 通信与算子重执行 按计划值启用/ }),
  ).toContainText("+0.51 pp");
  await expect(route).not.toContainText("进程重调度");
  // 不允许加码时只靠措施库的计划值：补两项措施
  await route.getByLabel("参数加码上限").selectOption("0");
  await expect(route).toContainText("从 95.11% 走到 96.05%：启用 3 项措施");
  await route.getByLabel("参数加码上限").selectOption("0.5");
  // 设计前后的恢复链对照放在第 3 步：弹性恢复成功即恢复，失败才走 CKPT 回滚
  const designChain = page.getByRole("region", { name: "恢复链与计算过程" });
  await expect(
    designChain.getByRole("img", { name: /光模块失效的恢复链（设计后/ }),
  ).toBeVisible();
  await expect(
    designChain.getByRole("row", { name: /^恢复 2 · 弹性恢复/ }),
  ).toContainText("到达 70.0% · 成功 99.0% · 60 秒");
  await expect(
    designChain.getByRole("row", { name: /^恢复 2 · 弹性恢复/ }),
  ).not.toContainText("成功后再走");
  await expect(
    designChain.getByRole("row", { name: /^单次等效损失/ }),
  ).toContainText("5.4 分钟");
  await expect(
    designChain.getByRole("row", { name: /^单次等效损失/ }),
  ).toContainText("51 秒");
  await expect(
    designChain.getByRole("row", { name: /^恢复 1 · 进程重调度/ }),
  ).toContainText("每次反而多花");
  await expect(
    page.getByRole("region", { name: "可用度计算过程" }),
  ).toContainText("= 95.11%");
  // 进程重调度的参数仍然可以手动改：做到 95% / 60 秒看值多少，再改回去
  const success = page.getByLabel("进程重调度 · 进程重调度 · 成功率", {
    exact: true,
  });
  await success.fill("95");
  await success.press("Enter");
  // 进程重调度失败不消耗时间：措施上只有成功率和耗时两个参数
  await expect(
    page.getByLabel("进程重调度 · 进程重调度 · 失败耗时", { exact: true }),
  ).toHaveCount(0);
  const spend = page.getByLabel("进程重调度 · 进程重调度 · 耗时", {
    exact: true,
  });
  await spend.fill("60");
  await spend.press("Enter");
  await expect(summary).toContainText("95.77%");
  await success.fill("30");
  await success.press("Enter");
  await spend.fill("240");
  await spend.press("Enter");
  await expect(summary).toContainText("95.11%");
  // 结论：重点做哪几项、做到什么程度
  const focus = page.getByRole("region", { name: "重点措施结论" });
  await expect(focus).toContainText("这组措施可达 95.11%");
  await expect(component).toContainText("已启用 4 / 7");
  await expect(system).toContainText("已启用 6 / 22");
  // 达标但还没到稳健目标：按路线补措施后方案落在甜点上
  await route.getByRole("button", { name: "按这条路线调整方案" }).click();
  await expect(summary).toContainText("96.00%");
  await expect(route).toContainText("已经在甜点上");
  await expect(
    page
      .getByRole("region", { name: "架构上的设计结果" })
      .getByRole("group", { name: /^光模块，设计后可用度/ }),
  ).toContainText("4.2次/周");

  // 第 4 步：独立仿真，结果按任务保存
  await page.getByRole("button", { name: "下一步：机制验证" }).click();
  await page.getByLabel("指定随机种子（用于复现）").check();
  await page.getByRole("button", { name: "运行独立验证" }).click();
  const verdict = page.getByRole("region", { name: "验证结论" });
  await expect(verdict).toContainText("随机种子 20261117", { timeout: 30000 });
  await expect(page.getByRole("region", { name: "逐项判定" })).toContainText(
    "仿真与解析评估一致",
  );
  await expect(
    page.getByRole("img", { name: "窗口可用度直方图" }),
  ).toBeVisible();

  const taskId = new URL(page.url()).searchParams.get("task")!;
  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/tasks/${taskId}/core`)).json())
          .revision,
    )
    .toBeGreaterThan(0);
  const saved = await (await request.get(`/api/tasks/${taskId}/core`)).json();
  expect(saved.model.allocation.method).toBe("arinc");
  expect(saved.verification.seed).toBe(20261117);
  expect(saved.verification.modelHash).toBe(saved.hash);

  // 重新打开后恢复到同一步和同一结果；修改参数后提示验证已过期
  await page.reload();
  await expect(steps.locator('[aria-current="step"]')).toContainText(
    "机制验证",
  );
  await expect(verdict).toContainText("随机种子 20261117");
  const target = page.getByLabel("可用度目标（%）");
  await target.fill("96");
  await target.press("Enter");
  await expect(verdict).toContainText("结果已过期");

  // 一键导出：汇报 PPT（.pptx）与带图文汇报页的网页报告
  const [deck] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出 PPT" }).click(),
  ]);
  expect(
    readFileSync((await deck.path())!)
      .subarray(0, 2)
      .toString(),
  ).toBe("PK");
  const [report] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "导出报告", exact: true }).click(),
  ]);
  const html = readFileSync((await report.path())!, "utf8");
  expect(html).toContain('class="b-slide"');
  expect(html).toContain("立项汇报 · 可用度提升方案");
  expect(html).toContain("1　目标分配");
  expect(errors).toEqual([]);
});

test("基础库配置：故障模式库、措施库和架构模块可以增删改并立即生效", async ({
  page,
  request,
}) => {
  const task = await (
    await request.post("/api/tasks", { data: { name: "基础库 " + Date.now() } })
  ).json();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/?task=" + task.id);
  const summary = page.getByRole("region", { name: "场景与结论" });
  await page.getByRole("button", { name: "基础库配置" }).click();
  await expect(page.getByRole("heading", { name: "基础库配置" })).toBeVisible();

  // 故障模式库：改故障率立即反映到现状；可新增和删除
  const modes = page.getByRole("region", { name: "故障模式库" });
  await expect(modes.getByRole("row")).toHaveCount(16);
  const fit = modes.getByLabel("光模块失效 的单件故障率（FIT）");
  await fit.fill("1887");
  await fit.press("Enter");
  await expect(summary).not.toContainText("59.62%");
  await fit.fill("3775.49");
  await fit.press("Enter");
  await expect(summary).toContainText("59.62%");
  await modes.getByRole("button", { name: "添加故障模式" }).click();
  await expect(modes.getByRole("row")).toHaveCount(17);
  await modes.getByRole("button", { name: "删除故障模式 新故障模式" }).click();
  await expect(modes.getByRole("row")).toHaveCount(16);

  // 恢复阶梯：每一级的成功率和时间可改
  await modes
    .getByRole("button", { name: "编辑 光模块失效 的恢复阶梯" })
    .click();
  const ladder = page.getByRole("dialog", { name: "光模块失效 的恢复阶梯" });
  await expect(ladder).toContainText("进程重调度");
  await expect(ladder).toContainText("弹性恢复");
  // 弹性恢复成功即恢复，失败才走下一级（CKPT 回滚）
  await expect(ladder.getByLabel("光模块失效 · 弹性恢复成功后")).toHaveValue(
    "done",
  );
  await expect(ladder.getByLabel("光模块失效 · 弹性恢复失败后")).toHaveValue(
    "next",
  );
  await expect(ladder).toContainText("单次等效损失 5.4 分钟");
  // 接力参数：把弹性恢复改成“成功后再走下一级”时，之后的回滚可以另填一组成功率和耗时
  const elasticThen = ladder.getByLabel("光模块失效 · 弹性恢复成功后");
  await expect(
    ladder.getByLabel("光模块失效 · CKPT 回滚有接力参数"),
  ).toHaveCount(0);
  // 现状没有弹性恢复（成功率 0）时这一级的走法不可改；先让它具备
  await expect(elasticThen).toBeDisabled();
  const elasticSuccess = ladder.getByLabel(
    "光模块失效 · 弹性恢复的成功率（%）",
  );
  await elasticSuccess.fill("99");
  await elasticSuccess.press("Enter");
  await elasticThen.selectOption("next");
  const relay = ladder.getByLabel("光模块失效 · CKPT 回滚有接力参数");
  await relay.check();
  await expect(
    ladder.getByLabel("光模块失效 · CKPT 回滚接力时的成功率（%）"),
  ).toHaveValue("99");
  await relay.uncheck();
  await expect(
    ladder.getByLabel("光模块失效 · CKPT 回滚接力时的成功率（%）"),
  ).toHaveCount(0);
  await elasticThen.selectOption("done");
  await elasticSuccess.fill("0");
  await elasticSuccess.press("Enter");
  await expect(ladder).toContainText("单次等效损失 5.4 分钟");
  await ladder.getByRole("button", { name: "完成" }).click();

  // 措施库：30 项默认措施；删除后可从默认库补回；可新增
  await page.getByRole("tab", { name: /可靠性措施库/ }).click();
  const measures = page.getByRole("region", { name: "可靠性措施库" });
  await expect(measures.getByRole("row")).toHaveCount(31);
  await expect(measures).toContainText("扩展机制库 R-LINK-LOCAL");
  await measures.getByRole("button", { name: "删除措施 链路透明恢复" }).click();
  await expect(measures.getByRole("row")).toHaveCount(30);
  await measures
    .getByRole("button", { name: "补回默认库中缺少的 1 项" })
    .click();
  await expect(measures.getByRole("row")).toHaveCount(31);
  await measures.getByRole("tab", { name: /组件级高可用/ }).click();
  await expect(measures.getByRole("row")).toHaveCount(8);
  await measures.getByRole("tab", { name: /全部/ }).click();
  await measures.getByRole("button", { name: "添加组件级措施" }).click();
  const dialog = page.getByRole("dialog", { name: "添加措施" });
  await dialog.getByLabel("措施名称").fill("光模块链路冗余");
  await dialog.getByLabel("光模块失效").check();
  await dialog.getByRole("button", { name: "添加并启用" }).click();
  await expect(measures.getByRole("row")).toHaveCount(32);
  await expect(summary).not.toContainText("95.11%");
  // 适用比例直接在表中调整
  const share = measures.getByLabel("光模块链路冗余 的适用比例（%）");
  await share.fill("0");
  await share.press("Enter");
  await expect(summary).toContainText("95.11%");

  // 架构模块：可以指定每个模块标注在架构图的哪个硬件上
  await page.getByRole("tab", { name: /架构模块/ }).click();
  const modules = page.getByRole("region", { name: "架构模块" });
  await expect(modules.getByRole("row")).toHaveCount(13);
  await expect(modules.getByLabel("机房供配电 的数量口径")).toHaveValue(
    "fixed",
  );
  await expect(modules.getByLabel("机房供配电 的指定目标（%）")).toHaveValue(
    "99.999",
  );
  await modules
    .getByLabel("节点与板级 在架构图上的位置")
    .selectOption({ label: "不画在图上" });
  await page.getByRole("button", { name: "返回四步流程" }).click();
  await page
    .getByRole("navigation", { name: "四步工作流" })
    .getByRole("button", { name: /可用度评估/ })
    .click();
  const diagram = page.getByRole("region", { name: "系统架构图" });
  await expect(diagram).toContainText("没有画在图上的模块");
  await expect(
    diagram.getByRole("button", { name: /^节点与板级，现状可用度/ }),
  ).toContainText("497 FIT");

  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/tasks/${task.id}/core`)).json()).model
          .measures.length,
    )
    .toBe(31);
  expect(errors).toEqual([]);
});

test("专家模式保留经典工作台，并可返回四步工作台", async ({
  page,
  request,
}) => {
  const task = await (
    await request.post("/api/tasks", {
      data: { name: "专家模式 " + Date.now() },
    })
  ).json();
  await page.goto("/?task=" + task.id);
  await page.getByRole("button", { name: "更多操作" }).click();
  await page
    .getByRole("menuitem", { name: "打开专家模式（经典工作台）" })
    .click();
  await expect(page).toHaveURL(/ui=classic/);
  await expect(
    page.getByRole("heading", { name: "可靠性设计与评估", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "← 返回四步工作台" }).click();
  await expect(
    page.getByRole("navigation", { name: "四步工作流" }),
  ).toBeVisible();
});
