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
  await expect(summary).not.toContainText("59.82%");
  await expect(summary).not.toContainText("95.98%");
  await expect(summary).not.toContainText("距目标");
  // 评估窗口标明是 1 周
  await expect(summary).toContainText("评估窗口（1 周）");
  await expect(steps).toContainText("待评估");
  await expect(steps).toContainText("待设计");
  await expect(steps).toContainText("待验证");
  await expect(page.getByRole("main")).not.toContainText("59.82%");

  // 第 1 步：预算闭合，切换方法后各模块目标随之变化
  const allocation = page.getByRole("region", { name: "分配结果" });
  await expect(page.getByRole("region", { name: "分配方法" })).toContainText(
    "8.40 h",
  );
  await expect(allocation).toContainText("= 8.40 h，与总预算一致");
  // 规模—目标折叠在页面最后，点开才展开：10 万卡 99% 与 50 万卡 95% 是同一个单卡可靠性水平
  const scaleTarget = page.getByRole("region", { name: "规模与目标" });
  await expect(scaleTarget).toHaveCount(0);
  await page.getByText(/^规模与目标：当前 50 万卡，目标 95.00%/).click();
  await expect(scaleTarget).toContainText("1.010 ‰");
  await expect(scaleTarget).toContainText("1.053 ‰");
  await expect(
    scaleTarget.getByRole("img", { name: /规模与可用度/ }),
  ).toBeVisible();
  // 单次故障后果大的模块单独指定目标，不参与按权重分配；说明收在“各模块目标的详细说明”里
  await expect(page.getByRole("region", { name: "高后果模块" })).toHaveCount(0);
  const sitePower = allocation.getByRole("row", { name: /机房供配电/ });
  await expect(sitePower).toContainText("单独指定");
  await expect(sitePower).toContainText("年 1 次");
  const optical = allocation.getByRole("row", { name: /光模块/ });
  // 默认按可达水平分配：预算按第 3 步方案做到的损失占比分，各模块占预算的比例相同；
  // 默认方案达标且有余量，所以各模块都只占用预算的同一比例（约 70%）
  await expect(
    page.getByRole("radio", { name: /按方案可达水平反推/ }),
  ).toBeChecked();
  // 分配方法、公式和单独指定目标的模块折叠着，点开才展开
  await expect(page.getByRole("region", { name: "分配依据" })).toHaveCount(0);
  await page
    .getByText("各模块目标的详细说明：分配方法、公式，以及单独指定目标的模块")
    .click();
  await expect(page.getByRole("region", { name: "高后果模块" })).toContainText(
    "已指定 99.999%",
  );
  await expect(page.getByRole("region", { name: "分配依据" })).toContainText(
    "wᵢ = ρᵢ′ / Σⱼ ρⱼ′",
  );
  await expect(optical).toContainText("0.21 h");
  await expect(optical).toContainText("0.14 h 占 68%");
  await expect(allocation.getByRole("row", { name: /^HBM/ })).toContainText(
    "占 68%",
  );
  await page.getByRole("radio", { name: /ARINC/ }).check();
  await expect(optical).toContainText("2.58 h");
  // 允许的故障频次按“每连续运行一周”计
  await expect(optical).toContainText("≤ 33.9 次/周");
  await expect(allocation).toContainText("= 8.40 h，与总预算一致");
  await expect(
    page
      .getByRole("region", { name: "架构上的目标" })
      .getByRole("group", { name: /^光模块与光链路，目标可用度/ }),
  ).toContainText("2.58 h");
  await expect(page.getByRole("region", { name: "分配依据" })).toContainText(
    "wᵢ = ρᵢ / Σⱼ ρⱼ",
  );
  await page.getByRole("radio", { name: /按方案可达水平反推/ }).check();
  await expect(optical).toContainText("0.21 h");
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
  await expect(summary).toContainText("59.82%");
  await expect(summary).not.toContainText("设计后");
  await expect(summary).not.toContainText("95.98%");
  await expect(steps).toContainText("现状 59.82% · 12 个模块超预算");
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
  // 架构图上每处硬件三行：可用度、每周损失、连续运行一周的故障频次，每行都是“现状 → 改进后”
  await expect(hbm).toContainText("可用度 97.23% → 99.82%");
  await expect(hbm).toContainText("周损失 3.31 h → 0.29 h");
  await expect(hbm).toContainText("频次 71.4 → 28.6 次/周");
  await expect(
    architecture.getByRole("button", { name: /^光模块与光链路，/ }),
  ).toContainText("频次 460.0 → 6.3 次/周");
  await expect(architecture.getByRole("tab", { name: "设计后" })).toHaveCount(
    0,
  );
  // 差距从频次（MTBF）和单次损失（MTTR）两个角度给出，以周为粒度
  const gapTable = page.getByRole("region", { name: "硬件损失差距排序" });
  await expect(gapTable).toHaveCount(0);
  await page.getByText(/^各模块的目标与差距：12 \/ 12 个模块超预算/).click();
  await expect(gapTable).toContainText("缩短单次损失");
  await expect(gapTable.getByRole("row", { name: /^光模块/ })).toContainText(
    "460 次/周",
  );
  // 差距从哪边补：折叠在页面最后，点开后每个模块三根横条，给出降频次、缩短单次损失、两边都做各能压到预算的多少倍
  const lever = page.getByRole("region", { name: "差距从哪边补" });
  await expect(lever).toHaveCount(0);
  await page.getByText("差距从哪边补：降低频次，还是缩短单次损失").click();
  await expect(lever).toContainText("现状超预算的 12 个模块里");
  await expect(lever.getByRole("row", { name: /^光模块/ })).toContainText(
    "两边都做才达标",
  );
  await expect(lever.getByRole("row", { name: /^AICore/ })).toContainText(
    "缩短单次损失即可达标",
  );
  // 第 2 步顶部只留故障频次、每周损失、现状可用度三张卡：不写亚健康次数，也不写单次等效损失
  const stats = page.getByRole("region", { name: "系统现状" });
  await expect(stats).toContainText("打断任务的故障，MTBF 17 分钟");
  await expect(stats).toContainText("现状可用度59.82%");
  await expect(stats).not.toContainText("亚健康");
  await expect(stats).not.toContainText("单次等效损失");
  // 恢复链：进程重调度 → 弹性恢复 → CKPT 回滚 → 人工，每一环的概率和时间
  const chain = page.getByRole("region", { name: "恢复链与计算过程" });
  // 恢复链排在“各模块的目标与差距”前面；每一环的计算表收在恢复链图下面，点开才展开
  await chain.getByText("每一环的概率 × 时间，以及这一级值多少").click();
  expect((await chain.boundingBox())!.y).toBeLessThan(
    (await gapTable.boundingBox())!.y,
  );
  await expect(
    chain.getByRole("img", { name: /光模块光链路失效的恢复链（现状）/ }),
  ).toBeVisible();
  await expect(
    chain.getByRole("img", { name: /光模块光链路失效的恢复链（设计后/ }),
  ).toHaveCount(0);
  // 现状没有弹性恢复：这一级不在链上，进程重调度失败后直接走 CKPT 回滚
  await expect(chain.getByRole("row", { name: /弹性恢复/ })).toHaveCount(0);
  await expect(
    chain.getByRole("row", { name: /^恢复 2 · CKPT 回滚/ }),
  ).toBeVisible();
  // 恢复链只写恢复时间，不乘影响范围：一次恢复 13.5 分钟；影响范围 29.8% 在表尾单列一行
  await expect(chain.getByRole("row", { name: /^单次恢复时间/ })).toContainText(
    "13.5 分钟",
  );
  await expect(chain.getByRole("row", { name: /^× 影响范围/ })).toContainText(
    "29.8%",
  );
  await expect(chain).toContainText("单次恢复时间 13.5 分钟");
  await expect(chain).not.toContainText("单次等效损失");
  await expect(chain).not.toContainText("设计后");
  // 进程重调度成功率只有 30%，但失败不耗时：成功的那 30% 省下后面的回滚
  await expect(
    chain.getByRole("row", { name: /^恢复 1 · 进程重调度/ }),
  ).toContainText("每次省 4 分钟失败不耗时，耗时 ≤ 17.3 分钟 就不亏");
  await page
    .getByText("计算过程：各故障模式的频次 × 单次损失 → 可用度")
    .click();
  await expect(
    page.getByRole("region", { name: "可用度计算过程" }),
  ).toContainText("= 59.82%");
  // 可用度公式里备卡冗余单独一项
  await expect(
    page.getByRole("region", { name: "可用度计算过程" }),
  ).toContainText("备卡冗余 13.00%");
  await hbm.click();
  const drawer = page.getByRole("dialog", { name: "HBM" });
  const fit = drawer.getByLabel("不可纠正错误 的单件故障率");
  await fit.fill("529");
  await fit.press("Enter");
  await expect(drawer).toContainText("可用度 98.26%");
  await expect(drawer).toContainText("CKPT 回滚");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(summary).not.toContainText("59.82%");
  await hbm.click();
  await fit.fill("850");
  await fit.press("Enter");
  await page.keyboard.press("Escape");
  await expect(summary).toContainText("59.82%");

  // 第 3 步：措施分两层，Shapley 贡献、改进程度收益、组合路径与结论
  await page.getByRole("button", { name: "下一步：机制设计" }).click();
  // 到第 3 步才出现设计后：默认方案 12 项措施到 95.98%（漏检后的定期校验已并入“静默故障在线检测”）
  await expect(summary).toContainText("95.98%");
  await expect(steps).toContainText("12 项措施 · 设计达标");
  const advice = page.getByRole("region", { name: "推荐方案" });
  await expect(advice).toContainText(
    "当前设计已达标：设计后 95.98%，余量 +0.98 pp",
  );
  // 达标提示只写结论和余量，不再罗列“只去掉其中一项仍能达标”的措施
  await expect(advice).not.toContainText("只去掉其中一项仍能达标");
  await expect(advice).not.toContainText("不能同时去掉多项");
  await expect(advice).toContainText("下一步用仿真验证");
  await expect(advice.getByRole("button", { name: "采用建议" })).toHaveCount(0);
  // 组合收益：两段内各项不分先后，平等分摊这一段的提升；小字写对哪些对象、故障模式生效
  const path = page.getByRole("region", { name: "组合收益路径" });
  await expect(path).toContainText(
    "系统级高可用机制 7 项，单次等效损失改进到 68 秒，备卡冗余 13.00% → 1.80%，可用度 +20.21 pp 到 95.98%",
  );
  await expect(path).not.toContainText("漏检静默故障定期校验");
  await expect(path.getByRole("row", { name: /^5 容错组网/ })).toContainText(
    "+10.41 pp",
  );
  // 结论：哪些必须做由逐项“只去掉这一项、其余照做”重新评估给出，对照稳健目标（目标 + 1 pp 稳健余量）判断。
  // 默认方案 95.98% 没有多出稳健目标的余量：贡献最大的 8 项（用户点名的 8 项）都必须做，
  // 其中 5 项去掉后跌破目标，CKPT 回滚优化、AICore 压测、HBM 纠错去掉后虽然达标、但留不足稳健余量
  const focusDefault = page.getByRole("region", { name: "重点措施结论" });
  await expect(focusDefault).toContainText("这组措施可达 95.98%");
  await expect(focusDefault).toContainText(
    "按稳健目标（目标之上留 1.00 pp 余量）逐项去掉重新评估：9 项必须做，其中 5 项去掉后跌破目标，4 项去掉后虽然达标、但留不足稳健余量；其余 2 项去掉后几乎不变，“进程重调度”的参数与现状相同、不产生收益",
  );
  await expect(focusDefault).toContainText("只做必须做的这 9 项可到 95.96%");
  for (const [rank, name, must] of [
    [1, "容错组网", true],
    [2, "Hi-One 下一代光模块", true],
    [3, "弹性恢复", true],
    [4, "静默故障在线检测", true],
    [5, "CKPT 回滚优化", true],
    [6, "AICore 静默故障压测", true],
    [7, "亚健康自感知", true],
    [8, "HBM 新纠错技术", true],
    [10, "在线压测增强与筛查", true],
  ] as const)
    await expect(
      focusDefault.getByRole("row", { name: new RegExp(`^${rank} ${name}`) }),
    ).toContainText(must ? "必须做去掉后" : "可作为余量去掉后");
  // 去掉后的可用度写实际算出来的值
  await expect(
    focusDefault.getByRole("row", { name: /^5 CKPT 回滚优化/ }),
  ).toContainText("必须做去掉后 95.39%（−0.59 pp），留不足稳健余量");
  await expect(
    focusDefault.getByRole("row", { name: /^6 AICore 静默故障压测/ }),
  ).toContainText("必须做去掉后 95.24%（−0.74 pp），留不足稳健余量");
  await expect(
    focusDefault.getByRole("row", { name: /^8 HBM 新纠错技术/ }),
  ).toContainText("必须做去掉后 95.73%（−0.25 pp），留不足稳健余量");
  await expect(
    focusDefault.getByRole("row", { name: /^2 Hi-One 下一代光模块/ }),
  ).toContainText("必须做去掉后 90.46%（−5.51 pp）；至少兑现 83%");
  await expect(
    focusDefault.getByRole("row", { name: /^4 静默故障在线检测/ }),
  ).toContainText("必须做去掉后 92.36%（−3.62 pp）");
  // “亚健康自感知”去掉后刚好在目标线下：两位小数会写成 95.00%，这里多写一位
  await expect(
    focusDefault.getByRole("row", { name: /^7 亚健康自感知/ }),
  ).toContainText("必须做去掉后 94.995%（−0.98 pp）");
  await expect(
    focusDefault.getByRole("row", { name: /^9 智能故障管理 Agent/ }),
  ).toContainText("去掉后几乎不变");
  await expect(focusDefault).not.toContainText("可作为余量去掉后");
  await expect(focusDefault).not.toContainText("漏检静默故障定期校验");
  const component = page.getByRole("region", { name: "组件级高可用" });
  await expect(component).toContainText("Hi-One 下一代光模块");
  await expect(component).toContainText("已启用 5 / 7");
  const system = page.getByRole("region", { name: "系统级高可用机制" });
  await expect(system).toContainText("静默故障在线检测");
  // 备卡冗余（容错组网）归在系统级高可用机制里，不单独成一类
  await expect(page.getByRole("region", { name: "容错组网" })).toHaveCount(0);
  await expect(
    system.getByRole("heading", { name: /^备卡冗余/ }),
  ).toBeVisible();
  await expect(system).toContainText("容错组网");
  await expect(system).toContainText("亚健康自感知");
  // 第 3 步不再重复架构图
  await expect(page.getByRole("region", { name: "系统架构图" })).toHaveCount(0);
  const contribution = page.getByRole("region", { name: "各措施的贡献" });
  await expect(contribution).toContainText("+36.16 pp");
  // 分摊值与“单独做”“最后加”并列给出，并解释先后顺序造成的差别
  await expect(contribution).toContainText("单独做 +9.66 pp · 最后加 +2.10 pp");
  // 参数可调：把静默检出率降到 80% 就不达标；一轮推荐不加机制，只把这个参数加码
  const coverage = page.getByLabel("静默故障在线检测 · 检出率", {
    exact: true,
  });
  await expect(coverage).toHaveValue("95");
  await coverage.fill("80");
  await coverage.press("Enter");
  await expect(summary).toContainText("94.39%");
  await expect(advice).toContainText(
    "不用再加机制，调整 1 个参数即可达到 95.50%",
  );
  const tune = advice.getByRole("list", { name: "建议调整的参数" });
  await expect(tune.getByRole("listitem")).toHaveCount(1);
  await expect(tune).toContainText("静默故障在线检测 · 检出率：80% → 90.5%");
  await expect(advice).toContainText("进程重调度标了“参数不改进”，不动");
  // 不达标时没有余量：去掉后可用度会下降的 9 项都必须做，其余 2 项去掉后几乎不变，另有 1 项参数与现状相同
  await expect(focusDefault).toContainText("这组措施只能到 94.39%");
  await expect(focusDefault).toContainText(
    "9 项必须做，去掉其中任何一项差距都会拉大；其余 2 项去掉后几乎不变，“进程重调度”的参数与现状相同、不产生收益",
  );
  await expect(focusDefault).toContainText("只做必须做的这 9 项可到 94.38%");
  await expect(
    focusDefault.getByRole("row", { name: /Hi-One 下一代光模块/ }),
  ).toContainText("必须做去掉后 89.05%（−5.34 pp）");
  await expect(
    focusDefault.getByRole("row", { name: /智能故障管理 Agent/ }),
  ).toContainText("去掉后几乎不变");
  // 采用建议：启用的措施不变，只改这一个参数，设计达标
  await advice.getByRole("button", { name: "采用建议" }).click();
  await expect(advice).toContainText("当前设计已达标");
  await expect(coverage).toHaveValue("90.5");
  await expect(summary).toContainText("95.50%");
  // 改回计划值 95%
  await coverage.fill("95");
  await coverage.press("Enter");
  await expect(summary).toContainText("95.98%");
  // 改进前的参数也能在措施上直接改，并同步到现状评估
  const agentBefore = page.getByLabel(
    "智能故障管理 Agent · 人工恢复 · 耗时（改进前）",
    { exact: true },
  );
  await agentBefore.fill("5");
  await agentBefore.press("Enter");
  await expect(summary).toContainText("59.51%");
  await agentBefore.fill("4");
  await agentBefore.press("Enter");
  await expect(summary).toContainText("59.82%");
  // 系统级按恢复链分为检测、恢复、隔离与弹性、检查点，再加备卡冗余，共五类，候选可展开
  await expect(system).toContainText("已启用 7 / 22");
  for (const group of ["检测", "恢复", "隔离与弹性", "检查点", "备卡冗余"])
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
  // 候选项每类收成一行，点开才列出
  await expect(system).not.toContainText("静默故障干净 step 恢复");
  await system.getByRole("button", { name: /^候选 9 项：/ }).click();
  await expect(system).toContainText("静默故障干净 step 恢复");
  // 弹性恢复成功即恢复、不再走 CKPT 回滚：是系统级里检测恢复类贡献最大的一项
  await expect(
    page.getByRole("article").filter({ hasText: "弹性恢复" }).first(),
  ).toContainText("+5.93 pp");
  // 默认按“先组件级，后系统级”分两段，每段有小计；各段提升多少由模型算出。单次等效损失只写改进到多少
  await expect(path).not.toContainText("7.2 分钟");
  await expect(focusDefault).toContainText("单次等效损失改进到 68 秒");
  await expect(focusDefault).not.toContainText("7.2 分钟");
  await expect(path).toContainText(
    "从现状 59.82% 出发，分 2 段做：组件级高可用 5 项，MTBF 17 分钟 → 51 分钟，可用度 +15.95 pp 到 75.77%",
  );
  await expect(path).toContainText(
    "系统级高可用机制 7 项，单次等效损失改进到 68 秒，备卡冗余 13.00% → 1.80%，可用度 +20.21 pp 到 95.98%",
  );
  await expect(path).toContainText("第一段 · 组件级高可用（升 MTBF）");
  await expect(path).toContainText(
    "第二段 · 系统级高可用机制（降 MTTR、减少备卡冗余）",
  );
  await expect(path).not.toContainText("第三段");
  // 现状那根柱子压短：横轴从 50% 起
  await expect(path).toContainText("横轴从 50% 起，柱子左端已截断");
  // 只列已启用、且有提升的 10 项：没有未启用的算子 ABFT 校验
  await expect(path).toContainText("每一段内各项措施不分先后");
  await expect(path).toContainText("全部做完到 95.98%，达到目标");
  // 段内平等分摊：组件级各项相加 +15.95，光模块占 +11.07；每项下面写对哪些对象、故障模式生效
  const opticalStep = path.getByRole("row", {
    name: /^1 Hi-One 下一代光模块/,
  });
  await expect(opticalStep).toContainText("+11.07 pp");
  await expect(opticalStep).toContainText("70.89%");
  await expect(opticalStep).toContainText(
    "组件级 · 光模块与光链路：光模块光链路失效、光链路异常降速",
  );
  await expect(
    path.getByRole("row", { name: /^3 HBM 新纠错技术/ }),
  ).toContainText("HBM：不可纠正错误");
  // 备卡冗余（容错组网）在系统级里，是系统级占比最大的一项；亚健康自感知整体算一项
  const fabricStep = path.getByRole("row", { name: /^5 容错组网/ });
  await expect(fabricStep).toContainText("+10.41 pp");
  await expect(fabricStep).toContainText("86.18%");
  await expect(fabricStep).toContainText("全系统：降级调度的颗粒度");
  // 静默故障在线检测含漏检后的定期校验，是系统级里第三大的一项
  const sdcStep = path.getByRole("row", { name: /^7 静默故障在线检测/ });
  await expect(sdcStep).toContainText("+3.22 pp");
  await expect(sdcStep).toContainText("92.94%");
  await expect(
    path.getByRole("row", { name: /^9 亚健康自感知/ }),
  ).toContainText("亚健康故障 4 种");
  await expect(path).not.toContainText("漏检静默故障定期校验");
  await expect(path).not.toContainText("算子 ABFT 实时矩阵校验");
  // 机房双路、进程重调度提升不足 0.05 pp：不画，只在图下注明
  await expect(path.getByRole("row", { name: /进程重调度/ })).toHaveCount(0);
  await expect(path.getByRole("row", { name: /机房双路/ })).toHaveCount(0);
  await expect(path.getByRole("row", { name: /^10 / })).toBeVisible();
  await expect(path.getByRole("row", { name: /^11 / })).toHaveCount(0);
  await expect(path).toContainText(
    "提升不足 0.05 pp 的 2 项不在图里：机房双路市电与后备电源、进程重调度。",
  );
  // 不再写“单独做多少”，也不再解释和右上角对不上
  await expect(path).not.toContainText("单独做");
  await expect(path).not.toContainText("对不上");
  // 也可以改成不分层、按提升大小逐项加入
  await path.getByRole("tab", { name: "按提升大小" }).click();
  await expect(
    path.getByRole("row", { name: /^1 Hi-One 下一代光模块/ }),
  ).toContainText("+10.27 pp");
  await path.getByRole("tab", { name: "先组件级，后系统级" }).click();
  // 结论紧跟在组合收益后面，恢复链保留；其余几节折叠在最后，点开才展开
  const focus = page.getByRole("region", { name: "重点措施结论" });
  await expect(focus).toContainText("这组措施可达 95.98%");
  // 改回计划值之后仍是达标的结论：对照稳健目标，9 项必须做
  await expect(focus).toContainText(
    "按稳健目标（目标之上留 1.00 pp 余量）逐项去掉重新评估：9 项必须做，其中 5 项去掉后跌破目标，4 项去掉后虽然达标、但留不足稳健余量；其余 2 项去掉后几乎不变，“进程重调度”的参数与现状相同、不产生收益",
  );
  await expect(focus.getByRole("row", { name: /^1 容错组网/ })).toContainText(
    "至少兑现 91%",
  );
  await expect(
    focus.getByRole("row", { name: /^5 CKPT 回滚优化/ }),
  ).toContainText("必须做去掉后 95.39%（−0.59 pp），留不足稳健余量");
  const designChain = page.getByRole("region", { name: "恢复链与计算过程" });
  const benefit = page.getByRole("region", { name: "各措施值多少" });
  await expect(benefit).toHaveCount(0);
  const foldAt = async (title: string) =>
    (await page.getByText(title, { exact: true }).boundingBox())!.y;
  const pathY = (await path.boundingBox())!.y,
    focusY = (await focus.boundingBox())!.y,
    chainY = (await designChain.boundingBox())!.y;
  expect(pathY).toBeLessThan(focusY);
  expect(focusY).toBeLessThan(chainY);
  expect(chainY).toBeLessThan(
    await foldAt(
      "各措施和恢复链各环节值多少：按计划、做到极限，做到多少才划算",
    ),
  );
  // 设计前后的恢复链对照放在第 3 步：弹性恢复成功即恢复，失败才走 CKPT 回滚
  await designChain.getByText("每一环的概率 × 时间，以及这一级值多少").click();
  await expect(
    designChain.getByRole("img", { name: /光模块光链路失效的恢复链（设计后/ }),
  ).toBeVisible();
  await expect(
    designChain.getByRole("row", { name: /^恢复 2 · 弹性恢复/ }),
  ).toContainText("到达 70.0% · 成功 99.0% · 60 秒");
  await expect(
    designChain.getByRole("row", { name: /^恢复 2 · 弹性恢复/ }),
  ).not.toContainText("成功后再走");
  await expect(
    designChain.getByRole("row", { name: /^单次恢复时间/ }),
  ).toContainText("13.5 分钟");
  await expect(
    designChain.getByRole("row", { name: /^单次恢复时间/ }),
  ).toContainText("2.1 分钟");
  await expect(designChain).not.toContainText("单次等效损失");
  await expect(
    designChain.getByRole("row", { name: /^恢复 1 · 进程重调度/ }),
  ).toContainText("每次反而多花");
  // 各措施值多少
  await page
    .getByText("各措施和恢复链各环节值多少：按计划、做到极限，做到多少才划算")
    .click();
  await benefit.getByRole("button", { name: /^显示全部/ }).click();
  await expect(benefit.getByRole("row", { name: /^进程重调度/ })).toContainText(
    "已启用",
  );
  await expect(
    benefit.getByRole("row", { name: /^CKPT 回滚优化/ }),
  ).toContainText("+0.59 pp");
  // 恢复链各环节值多少：弹性恢复成功即恢复之后，240 秒的进程重调度反而多花时间
  const stages = page.getByRole("region", { name: "恢复链各环节的价值" });
  const processStage = stages.getByRole("row", { name: /^进程重调度/ });
  await expect(processStage).toContainText("−0.48 pp");
  await expect(processStage).toContainText("按现在的耗时，成功率 100% 也不够");
  await expect(stages.getByRole("row", { name: /^弹性恢复/ })).toContainText(
    "+2.10 pp",
  );
  // 现状下还没有弹性恢复：进程重调度失败不耗时，能成功就不亏
  await stages.getByRole("tab", { name: "现状" }).click();
  await expect(processStage).toContainText("失败不耗时，能成功就不亏");
  await expect(processStage).toContainText("耗时 ≤ 17.3 分钟");
  await expect(processStage).toContainText("划算");
  await stages.getByRole("tab", { name: "设计后" }).click();
  // 贡献与相互作用：单项收益之和与合计的差来自相互作用；每项措施给出定位
  await page
    .getByText("相互作用与设计甜点：谁和谁重叠，每个参数做到哪里合适")
    .click();
  const interact = page.getByRole("region", { name: "贡献与相互作用" });
  await expect(interact).toContainText(
    "重叠最大的是“弹性恢复”和“CKPT 回滚优化”（−4.35 pp）",
  );
  const roles = interact.getByRole("table", { name: "每项措施的定位" });
  await expect(roles.getByRole("row", { name: /^弹性恢复/ })).toContainText(
    "被重叠削弱",
  );
  // 分摊贡献按环节汇总：备卡冗余是系统级里的一类
  await expect(interact).toContainText("备卡冗余");
  await expect(interact).toContainText("+9.60 pp");
  // 设计甜点：稳健目标 = 目标 + 余量；没到时给出加码参数或补措施的路线
  const sweet = page.getByRole("region", { name: "设计甜点" });
  await expect(sweet).toContainText("= 96.00%");
  const route = sweet.getByRole("group", { name: "走到甜点的路线" });
  await expect(route).toContainText(
    "从 95.98% 走到 96.01%：1 个参数在计划值上加码，不用再加机制",
  );
  await expect(
    route.getByRole("row", { name: /加码 静默故障在线检测/ }),
  ).toContainText("+0.03 pp");
  await expect(route).not.toContainText("进程重调度");
  await page
    .getByText("计算过程与依据：从参数到可用度，各模块明细，设计方法")
    .click();
  await expect(
    page.getByRole("region", { name: "可用度计算过程" }),
  ).toContainText("= 95.98%");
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
  await expect(summary).toContainText("96.48%");
  await success.fill("30");
  await success.press("Enter");
  await spend.fill("240");
  await spend.press("Enter");
  await expect(summary).toContainText("95.98%");
  await expect(component).toContainText("已启用 5 / 7");
  await expect(system).toContainText("已启用 7 / 22");
  // 达标但还没到稳健目标：按路线加码一个参数后方案落在甜点上
  await route.getByRole("button", { name: "按这条路线调整方案" }).click();
  await expect(summary).toContainText("96.01%");
  await expect(route).toContainText("已经在甜点上");

  // 第 4 步：独立仿真，结果按任务保存
  await page.getByRole("button", { name: "下一步：机制验证" }).click();
  await page.getByLabel("指定随机种子（用于复现）").check();
  await page.getByRole("button", { name: "运行仿真验证" }).click();
  const verdict = page.getByRole("region", { name: "验证结论" });
  await expect(verdict).toContainText("随机种子 20261117", { timeout: 30000 });
  await expect(page.getByRole("region", { name: "逐项判定" })).toContainText(
    "仿真与解析评估一致",
  );
  // 窗口达标比例要求 80%；分布图上方的比例条把达标、主体内未达到、长尾三部分分开
  const windows = page.getByRole("region", { name: "窗口可用度分布" });
  await expect(windows).toContainText("要求不低于 80%");
  await expect(windows).toContainText("未达到（长尾）");
  await expect(windows).toContainText("左侧长尾（合成一根）");
  await expect(
    page.getByRole("region", { name: "各模块预算核验" }),
  ).not.toContainText("超出");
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
  expect(saved.model.allocation.method).toBe("achievable");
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
  await expect(modes.getByRole("row")).toHaveCount(19);
  const fit = modes.getByLabel("光模块光链路失效 的单件故障率（FIT）");
  await fit.fill("1887");
  await fit.press("Enter");
  await expect(summary).not.toContainText("59.82%");
  await fit.fill("3673.47");
  await fit.press("Enter");
  await expect(summary).toContainText("59.82%");
  await modes.getByRole("button", { name: "添加故障模式" }).click();
  await expect(modes.getByRole("row")).toHaveCount(20);
  await modes.getByRole("button", { name: "删除故障模式 新故障模式" }).click();
  await expect(modes.getByRole("row")).toHaveCount(19);

  // 恢复阶梯：每一级的成功率和时间可改
  await modes
    .getByRole("button", { name: "编辑 光模块光链路失效 的恢复阶梯" })
    .click();
  const ladder = page.getByRole("dialog", {
    name: "光模块光链路失效 的恢复阶梯",
  });
  await expect(ladder).toContainText("进程重调度");
  await expect(ladder).toContainText("弹性恢复");
  // 弹性恢复成功即恢复，失败才走下一级（CKPT 回滚）
  await expect(
    ladder.getByLabel("光模块光链路失效 · 弹性恢复成功后"),
  ).toHaveValue("done");
  await expect(
    ladder.getByLabel("光模块光链路失效 · 弹性恢复失败后"),
  ).toHaveValue("next");
  await expect(ladder).toContainText("单次恢复时间 13.5 分钟");
  await expect(ladder).toContainText("等效损失 4 分钟");
  // 接力参数：把弹性恢复改成“成功后再走下一级”时，之后的回滚可以另填一组成功率和耗时
  const elasticThen = ladder.getByLabel("光模块光链路失效 · 弹性恢复成功后");
  await expect(
    ladder.getByLabel("光模块光链路失效 · CKPT 回滚有接力参数"),
  ).toHaveCount(0);
  // 现状没有弹性恢复（成功率 0）时这一级的走法不可改；先让它具备
  await expect(elasticThen).toBeDisabled();
  const elasticSuccess = ladder.getByLabel(
    "光模块光链路失效 · 弹性恢复的成功率（%）",
  );
  await elasticSuccess.fill("99");
  await elasticSuccess.press("Enter");
  await elasticThen.selectOption("next");
  const relay = ladder.getByLabel("光模块光链路失效 · CKPT 回滚有接力参数");
  await relay.check();
  await expect(
    ladder.getByLabel("光模块光链路失效 · CKPT 回滚接力时的成功率（%）"),
  ).toHaveValue("99");
  await relay.uncheck();
  await expect(
    ladder.getByLabel("光模块光链路失效 · CKPT 回滚接力时的成功率（%）"),
  ).toHaveCount(0);
  await elasticThen.selectOption("done");
  await elasticSuccess.fill("0");
  await elasticSuccess.press("Enter");
  await expect(ladder).toContainText("单次恢复时间 13.5 分钟");
  await expect(ladder).toContainText("等效损失 4 分钟");
  await ladder.getByRole("button", { name: "完成" }).click();

  // 措施库：29 项默认措施；删除后可从默认库补回；可新增
  await page.getByRole("tab", { name: /可靠性措施库/ }).click();
  const measures = page.getByRole("region", { name: "可靠性措施库" });
  await expect(measures.getByRole("row")).toHaveCount(30);
  await expect(measures).toContainText("扩展机制库 R-LINK-LOCAL");
  await measures.getByRole("button", { name: "删除措施 链路透明恢复" }).click();
  await expect(measures.getByRole("row")).toHaveCount(29);
  await measures
    .getByRole("button", { name: "补回默认库中缺少的 1 项" })
    .click();
  await expect(measures.getByRole("row")).toHaveCount(30);
  await measures.getByRole("tab", { name: /组件级高可用/ }).click();
  await expect(measures.getByRole("row")).toHaveCount(8);
  await measures.getByRole("tab", { name: /全部/ }).click();
  await measures.getByRole("button", { name: "添加组件级措施" }).click();
  const dialog = page.getByRole("dialog", { name: "添加措施" });
  await dialog.getByLabel("措施名称").fill("光模块链路冗余");
  await dialog.getByLabel("光模块光链路失效").check();
  await dialog.getByRole("button", { name: "添加并启用" }).click();
  await expect(measures.getByRole("row")).toHaveCount(31);
  await expect(summary).not.toContainText("95.98%");
  // 适用比例直接在表中调整
  const share = measures.getByLabel("光模块链路冗余 的适用比例（%）");
  await share.fill("0");
  await share.press("Enter");
  await expect(summary).toContainText("95.98%");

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
    diagram.getByRole("button", { name: /^节点与板级，可用度现状/ }),
  ).toContainText("571 FIT");

  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/tasks/${task.id}/core`)).json()).model
          .measures.length,
    )
    .toBe(30);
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

test("1 万卡场景：从“更多操作”载入，结果按模型算出；恢复默认回到 50 万卡", async ({
  page,
  request,
}) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (dialog) => void dialog.accept());
  const task = await (
    await request.post("/api/tasks", {
      data: { name: "万卡场景 " + Date.now() },
    })
  ).json();
  await page.goto("/?task=" + task.id);
  const steps = page.getByRole("navigation", { name: "四步工作流" }),
    summary = page.getByRole("region", { name: "场景与结论" });
  await expect(summary).toContainText("95.00%");

  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "载入 1 万卡场景" }).click();
  await expect(summary).toContainText("98.50%");
  await expect(page.getByLabel("规模")).toHaveValue("10000");

  // 第 2 步：现状 98.15%，MTBF 30 小时；检查点 10 分钟一次、每次 4 秒，公共开销 0.66%
  await steps.getByRole("button", { name: /可用度评估/ }).click();
  await expect(summary).toContainText("98.15%");
  await expect(page.getByRole("main")).toContainText("MTBF 30 小时");
  await expect(page.getByRole("main")).toContainText("0.66%");

  // 第 3 步：设计后 99.24%；故障快恢拆成光模块和系统级两项，检查点开销不在措施里
  await steps.getByRole("button", { name: /机制设计/ }).click();
  await expect(summary).toContainText("99.24%");
  const path = page.getByRole("region", { name: "组合收益路径" });
  await expect(path).toContainText("两段各提升多少");
  await expect(path).toContainText("MTBF 30 小时 → 52.7 小时");
  await expect(path).toContainText("单次等效损失改进到 3.1 分钟");
  await expect(path).toContainText("目标 98.5%");
  await expect(path).toContainText("系统级快恢");
  await expect(path).not.toContainText("容错组网");
  await expect(path).not.toContainText("公共开销");
  const verdict = page.getByRole("region", { name: "重点措施结论" });
  await expect(verdict).toContainText("光模块故障快恢");
  await expect(verdict).toContainText("Hi-One 下一代光模块");
  await expect(verdict).not.toContainText("检查点保存开销优化");

  // 恢复默认场景：回到 50 万卡，结果不变
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "恢复默认场景" }).click();
  await expect(page.getByLabel("规模")).toHaveValue("500000");
  await expect(summary).toContainText("59.82%");
  await expect(summary).toContainText("95.98%");
  await expect(path).toContainText("两段各提升多少");
  await expect(path).toContainText("容错组网");
  expect(errors).toEqual([]);
});

test("组网口径：先选组网，再评估；恢复分六类统计；不影响默认场景", async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (dialog) => void dialog.accept());
  const task = await (
    await request.post("/api/tasks", {
      data: { name: "组网口径 " + Date.now() },
    })
  ).json();
  await page.goto("/?task=" + task.id);
  const steps = page.getByRole("navigation", { name: "四步工作流" }),
    summary = page.getByRole("region", { name: "场景与结论" }),
    main = page.getByRole("main");
  await expect(summary).toContainText("95.00%");
  // 默认场景没有组网面板
  await expect(page.getByRole("region", { name: "系统组网" })).toHaveCount(0);

  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "载入组网口径场景" }).click();

  // 第 1 步：先定组网。72 卡 pod、16 个 pod 一个超节点，万卡档 9 个超节点 10368 卡
  const topology = page.getByRole("region", { name: "系统组网" }),
    links = topology.getByRole("table", { name: "连接方式" }),
    parts = topology.getByRole("table", { name: "部件数量" });
  await expect(topology).toBeVisible();
  await expect(steps.locator('[aria-current="step"]')).toContainText(
    "组网与目标",
  );
  await expect(summary).toContainText("98.50%");
  await expect(page.getByLabel("规模")).toHaveValue("10368");
  await expect(topology).toContainText("10,368 卡");
  // 各层怎么连、多少条，各种部件多少个，都在表里；现状 MTBF 约为消除光链路问题后的一半
  await expect(topology).toContainText("1 层：全光互联");
  await expect(links).toContainText("20,736");
  await expect(parts.getByLabel("Hi-ONE 数量")).toHaveValue("1");
  await expect(topology).toContainText("14.5 小时");
  // 典型组网分四类列出
  for (const family of ["给定组网", "参考设计", "业界已部署", "未来方向"])
    await expect(topology).toContainText(family);
  // 架构图按组网画，各层连接统一列在“互联”里
  const diagram = page.getByRole("region", { name: "架构上的目标" });
  await expect(diagram).toContainText("代表性超节点 · 1,152 卡");
  await expect(diagram).toContainText("第 1 层 · 超节点内：光，每卡 2 条");
  await expect(main).not.toContainText("光模块");

  // 换一种组网：16 卡 pod、352 卡超节点，单层光互联、没有冗余保护，万卡档 MTBF 10 小时左右
  await topology.getByRole("radio", { name: /^16 卡 pod · 352/ }).click();
  await expect(page.getByLabel("规模")).toHaveValue("10560");
  await expect(topology).toContainText("10.9 小时");
  await expect(topology).toContainText("带保护的光链路占 0%");
  // 50 万卡档：1500 个超节点、528000 卡
  await topology.getByRole("tab", { name: "50 万卡档" }).click();
  await expect(page.getByLabel("规模")).toHaveValue("528000");
  await expect(summary).toContainText("95.00%");
  // 回到 72 卡 pod：50 万卡档 518400 卡，现状 MTBF 17 分钟多
  await topology.getByRole("radio", { name: /^72 卡 pod/ }).click();
  await expect(page.getByLabel("规模")).toHaveValue("518400");
  await expect(topology).toContainText("17.4 分钟");
  // Atlas 950（参考仓库里的组网）：每柜 64 卡、L1 电 + L2 光，部件数量列在表里
  await topology.getByRole("tab", { name: "1 万卡档" }).click();
  await topology.getByRole("radio", { name: /Atlas 950/ }).click();
  await expect(page.getByLabel("规模")).toHaveValue("10240");
  await expect(links).toContainText("2,048");
  await expect(parts.getByLabel("L2 互联设备 数量")).toHaveValue("16");
  // 组网对照：各种组网几层、怎么连
  await topology.getByText("各种组网对照").click();
  const compare = topology.getByRole("table", { name: "组网对照" });
  await expect(compare).toContainText("Meta Catalina");
  await expect(compare).toContainText("pod 外三层交换");
  // 表里的数可以直接改：pod 之间的光链路加倍，条数跟着变
  await topology.getByRole("radio", { name: /^72 卡 pod/ }).click();
  await expect(page.getByLabel("规模")).toHaveValue("10368");
  await links.getByLabel("第 1 层 · 超节点内 条数").fill("4");
  await links.getByLabel("第 1 层 · 超节点内 条数").blur();
  await expect(links).toContainText("41,472");
  await expect(topology).toContainText("已改参数");
  await topology.getByRole("radio", { name: /^72 卡 pod/ }).click();
  await expect(links).toContainText("20,736");
  await expect(topology).not.toContainText("已改参数");

  // 第 2 步：现状 97.34%；每种故障一条恢复链，再合起来分六类统计
  await steps.getByRole("button", { name: /可用度评估/ }).click();
  await expect(summary).toContainText("97.34%");
  const mix = page.getByRole("region", { name: "恢复方式统计" });
  for (const level of [
    "无感恢复",
    "step 级恢复",
    "弹性恢复",
    "进程级恢复",
    "任务级恢复",
    "人工恢复",
  ])
    await expect(mix).toContainText(level);
  // 现状：进程重调度只管单卡计算、内存和软件故障，合计 30.5%（统计占比，不是成功率）
  await expect(mix).toContainText("30.5%");
  await expect(mix).toContainText("66.7%");
  const chains = mix.getByRole("table", { name: "各种故障的恢复链" });
  await expect(chains.getByRole("row", { name: /光链路故障/ })).toContainText(
    "任务级恢复 99.0%",
  );
  await expect(chains.getByRole("row", { name: /不可纠正错误/ })).toContainText(
    "进程级恢复 100.0%",
  );
  await expect(main).toContainText("打断任务的故障，MTBF 14.5 小时");
  for (const word of ["光模块", "影响范围", "影响系数", "就地恢复"])
    await expect(main).not.toContainText(word);

  // 第 3 步：设计后 99.12%；每种故障的恢复链由实际管它的措施组成
  await steps.getByRole("button", { name: /机制设计/ }).click();
  await expect(summary).toContainText("99.12%");
  // 换路重传与降 lane 归组件级：接住的光链路故障算作 MTBF 补偿，其余走弹性恢复
  const linkRow = chains.getByRole("row", { name: /光链路故障/ });
  await expect(linkRow).toContainText("组件级接住 90.0%");
  await expect(linkRow).toContainText("弹性恢复 99.0%");
  const hbmRow = chains.getByRole("row", { name: /不可纠正错误/ });
  await expect(hbmRow).toContainText("HBM 在线修复与隔离");
  await expect(hbmRow).toContainText("无感恢复 80.0%");
  await expect(hbmRow).toContainText("HBM 与软件异常 step 重试");
  // 合起来的占比，以及与给定占比同口径的对照
  const shares = mix.getByRole("table", { name: "各种恢复方式的占比" });
  await expect(shares).toContainText("52.3%");
  await expect(shares).toContainText("33.8%");
  await expect(shares).toContainText("AICore 异常 step 重算");
  const given = mix.getByRole("table", { name: "与给定占比对照" });
  await expect(given).toContainText("71%");
  await expect(given).toContainText("71.5%");
  await expect(given).toContainText("17.0%");
  const path = page.getByRole("region", { name: "组合收益路径" });
  await expect(path).toContainText("MTBF 14.5 小时 → 36.9 小时");
  await expect(path).toContainText("光链路换路重传与降 lane");
  await expect(path).toContainText("系统级措施按恢复方式分开看");
  await expect(path).toContainText("无感恢复");
  for (const word of ["光模块", "影响范围", "影响系数", "就地恢复"])
    await expect(main).not.toContainText(word);
  // 措施库里系统级按恢复方式分组
  const system = page.getByRole("region", { name: "系统级高可用机制" });
  for (const group of ["故障检测", "无感恢复", "step 级恢复", "弹性恢复"])
    await expect(
      system.getByRole("heading", { name: new RegExp("^" + group) }),
    ).toBeVisible();

  // 保存后重新打开仍是组网口径
  await expect(page.getByText("已保存")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("规模")).toHaveValue("10368");
  await expect(summary).toContainText("99.12%");

  // 恢复默认场景：回到 50 万卡，结果不变，组网面板消失
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("menuitem", { name: "恢复默认场景" }).click();
  await expect(page.getByLabel("规模")).toHaveValue("500000");
  await expect(summary).toContainText("59.82%");
  await expect(summary).toContainText("95.98%");
  await steps.getByRole("button", { name: /目标分配/ }).click();
  await expect(page.getByRole("region", { name: "系统组网" })).toHaveCount(0);
  expect(errors).toEqual([]);
});
