import {
  coreModelSchema,
  defaultCoreModel,
  expectedSimulationEvents,
  modelHash,
  targetAtScale,
  tenThousandCardScenario,
  topologyScenario,
  upgradeCoreModel,
  verificationLimits,
  verify,
  type CoreModel,
  type VerificationResult,
} from "../../../packages/core/src/index";

/**
 * 静态版（不带后端）的任务接口：四步工作台用到的那几个请求在浏览器里就地完成。
 * 模型的解析评估本来就在浏览器里算，独立验证的仿真也是纯函数，所以这里只需要管任务清单和保存。
 * 数据只留在当前浏览器（localStorage）；拿不到存储时只保留在内存里，刷新后回到默认场景。
 */
type Task = {
  id: string;
  name: string;
  status: "active" | "archived";
  archived: boolean;
  createdAt: string;
  updatedAt: string;
};
type CoreState = {
  model: CoreModel;
  revision: number;
  savedAt: string | null;
  verification: (VerificationResult & { sequence: number }) | null;
  verificationCount: number;
};
type Saved = { tasks: Task[]; cores: Record<string, CoreState> };

// 默认场景有变化时换一个键：浏览器里存着的旧示例任务不会盖住新的默认值
const storageKey = "remap.static.v15";
export const demoTaskId = "demo";
/** 1 万卡示例任务：与 50 万卡示例任务并列，各存各的，互不覆盖。 */
export const tenThousandTaskId = "demo-10k";
const tenThousandTask = (now: string): Task => ({
  id: tenThousandTaskId,
  name: "1 万卡训练集群可用度设计（示例）",
  status: "active",
  archived: false,
  createdAt: now,
  updatedAt: now,
});
/** 组网口径示例任务：先选组网再评估，与前两个示例任务并列。 */
export const topologyTaskId = "demo-topology";
const topologyTask = (now: string): Task => ({
  id: topologyTaskId,
  name: "组网口径 · 训练集群可用度设计（示例）",
  status: "active",
  archived: false,
  createdAt: now,
  updatedAt: now,
});
/** 示例任务各自的默认场景：没保存过、或“恢复默认场景”时用。 */
const defaultModelOf = (id: string) =>
  id === tenThousandTaskId
    ? tenThousandCardScenario()
    : id === topologyTaskId
      ? topologyScenario()
      : defaultCoreModel();

function read(): Saved {
  try {
    const text = localStorage.getItem(storageKey);
    if (text) {
      const saved = JSON.parse(text) as Saved;
      if (Array.isArray(saved.tasks) && saved.cores) {
        // 之前保存的任务原样保留；只在还没有 1 万卡示例任务时补上
        if (!saved.tasks.some((t) => t.id === tenThousandTaskId))
          saved.tasks.push(tenThousandTask(new Date().toISOString()));
        if (!saved.tasks.some((t) => t.id === topologyTaskId))
          saved.tasks.push(topologyTask(new Date().toISOString()));
        return saved;
      }
    }
  } catch {
    // 存储不可用或内容损坏：从默认场景开始
  }
  const now = new Date().toISOString();
  return {
    tasks: [
      {
        id: demoTaskId,
        name: "50 万卡训练集群可用度设计（示例）",
        status: "active",
        archived: false,
        createdAt: now,
        updatedAt: now,
      },
      tenThousandTask(now),
      topologyTask(now),
    ],
    cores: {},
  };
}
const state = read();
function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // 存储不可用：本次会话内仍然有效
  }
}

function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}
function parseModel(input: unknown): CoreModel {
  const parsed = coreModelSchema.safeParse(upgradeCoreModel(input));
  if (!parsed.success)
    fail(
      parsed.error.issues
        .slice(0, 8)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("；"),
    );
  const model = parsed.data!;
  if (model.requirements)
    model.scenario.target = targetAtScale(model, model.scenario.cards);
  return model;
}
function taskOf(id: string) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) fail("任务不存在", 404);
  return task!;
}
function coreOf(id: string): CoreState {
  taskOf(id);
  const saved = state.cores[id];
  if (saved) {
    // 早期保存的模型字段可能与现在不同，读取时整理成当前结构
    const parsed = coreModelSchema.safeParse(upgradeCoreModel(saved.model));
    if (parsed.success) return { ...saved, model: parsed.data };
  }
  return {
    model: defaultModelOf(id),
    revision: 0,
    savedAt: null,
    verification: null,
    verificationCount: 0,
  };
}
function touch(task: Task) {
  task.updatedAt = new Date().toISOString();
}
const newId = () =>
  "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function staticApi(
  path: string,
  body?: any,
  method?: string,
): Promise<any> {
  const verb = method ?? (body !== undefined ? "POST" : "GET"),
    [route] = path.split("?"),
    parts = route.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] !== "tasks") fail("静态版不提供这个接口", 404);

  if (parts.length === 1) {
    if (verb === "GET") return { tasks: state.tasks };
    const name = String(body?.name ?? "").trim();
    if (!name) fail("请填写任务名称");
    const now = new Date().toISOString(),
      task: Task = {
        id: newId(),
        name,
        status: "active",
        archived: false,
        createdAt: now,
        updatedAt: now,
      };
    state.tasks.unshift(task);
    persist();
    return task;
  }

  const [, id, action, sub] = parts;
  if (id === "import") fail("静态版不支持导入任务包");
  const task = taskOf(id);

  if (!action) {
    if (verb === "PATCH") {
      const name = String(body?.name ?? "").trim();
      if (!name) fail("请填写任务名称");
      task.name = name;
      touch(task);
      persist();
    }
    return task;
  }
  if (action === "archive" || action === "restore") {
    task.archived = action === "archive";
    task.status = task.archived ? "archived" : "active";
    touch(task);
    persist();
    return task;
  }
  if (action === "copy") {
    const now = new Date().toISOString(),
      copy: Task = {
        id: newId(),
        name: String(body?.name ?? task.name + " 副本"),
        status: "active",
        archived: false,
        createdAt: now,
        updatedAt: now,
      };
    state.tasks.unshift(copy);
    if (state.cores[id])
      state.cores[copy.id] = structuredClone(state.cores[id]);
    persist();
    return copy;
  }
  if (action !== "core") fail("静态版不提供这个接口", 404);

  const core = coreOf(id);
  if (!sub) {
    if (verb === "GET") return { ...core, hash: modelHash(core.model) };
    const model = parseModel(body?.model),
      next = {
        ...core,
        model,
        revision: core.revision + 1,
        savedAt: new Date().toISOString(),
      };
    state.cores[id] = next;
    touch(task);
    persist();
    return {
      revision: next.revision,
      savedAt: next.savedAt,
      hash: modelHash(model),
    };
  }
  if (sub === "reset") {
    const model = defaultModelOf(id),
      next = {
        ...core,
        model,
        revision: core.revision + 1,
        savedAt: new Date().toISOString(),
      };
    state.cores[id] = next;
    touch(task);
    persist();
    return {
      model,
      revision: next.revision,
      savedAt: next.savedAt,
      hash: modelHash(model),
    };
  }
  if (sub === "verify") {
    const trials = body?.trials ?? 2000,
      seed = body?.seed;
    if (
      !Number.isInteger(trials) ||
      trials < verificationLimits.minTrials ||
      trials > verificationLimits.maxTrials ||
      (seed !== undefined &&
        (!Number.isInteger(seed) || seed < 0 || seed > 4294967295))
    )
      fail(
        `仿真次数须为 ${verificationLimits.minTrials}–${verificationLimits.maxTrials} 的整数，种子须为 32 位无符号整数`,
      );
    const events = expectedSimulationEvents(core.model, trials);
    if (events > verificationLimits.maxEvents)
      fail(
        `这次验证约需模拟 ${Math.round(events).toLocaleString("zh-CN")} 次故障，超过上限。请把仿真窗口数减到 ${Math.max(verificationLimits.minTrials, Math.floor((trials * verificationLimits.maxEvents) / events))} 以内，或缩短评估窗口。`,
      );
    // 仿真在页面线程里跑：先让出一帧，让“正在验证”的状态显示出来
    await new Promise((resolve) => setTimeout(resolve, 60));
    const result = verify(core.model, { trials, seed }),
      sequence = core.verificationCount + 1,
      saved = {
        ...result,
        id: `core-verification-${sequence}`,
        sequence,
        modelRevision: core.revision,
      };
    state.cores[id] = {
      ...core,
      verification: saved,
      verificationCount: sequence,
    };
    persist();
    return saved;
  }
  return fail("静态版不提供这个接口", 404);
}
