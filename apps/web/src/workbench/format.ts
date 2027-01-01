/** 四步工作台的数值显示规则，界面与导出报告共用。 */
export const percent = (value: number, digits?: number) => {
  if (!Number.isFinite(value)) return "—";
  const auto = value >= 0.9995 && value < 1 ? 3 : 2;
  let precision = digits ?? auto;
  // 五个九这类目标不能四舍五入成 100%：位数不够时自动加位，保留非零的损失。
  while (
    value < 1 &&
    value >= 0 &&
    Number((value * 100).toFixed(precision)) === 100 &&
    precision < 12
  )
    precision++;
  return (value * 100).toFixed(precision) + "%";
};
/** 比例参数（降低比例、成功率）：最多两位小数，末尾的 0 不写，不把 98.63% 写成 99%。 */
export const ratio = (value: number) =>
  Number.isFinite(value) ? Number((value * 100).toFixed(2)) + "%" : "—";
/** 和目标比高低时用：两位小数下与目标看不出差别、实际又不相等时，加位到能看出高低为止（最多四位）。 */
export const percentAgainst = (value: number, target: number) => {
  let digits = 2;
  while (
    digits < 4 &&
    value !== target &&
    percent(value, digits) === percent(target, digits)
  )
    digits++;
  return percent(value, digits);
};
/** 百分点差值，带正负号。 */
export const points = (value: number, digits = 2) =>
  (value >= 0 ? "+" : "−") + Math.abs(value * 100).toFixed(digits) + " pp";
export const hours = (value: number) => {
  if (!Number.isFinite(value)) return "—";
  // 不到 0.01 小时的量（如单独指定很高目标的模块）保留两位有效数字，避免显示成 0
  if (Math.abs(value) > 0 && Math.abs(value) < 0.00995)
    return Number(value.toPrecision(2)) + " h";
  const digits = Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : 2;
  return count(value, digits) + " h";
};
/** “每个评估窗口”的量怎么称呼：窗口正好一周时说“每周”，否则说“每窗口”。 */
export const perWindow = (windowHours: number) =>
  Math.abs(windowHours - 168) < 1e-9 ? "每周" : "每窗口";
/** 同上，用在“h/周”这类单位里。 */
export const windowUnit = (windowHours: number) =>
  Math.abs(windowHours - 168) < 1e-9 ? "周" : "窗口";
/** 概率：非零但两位小数下显示成 0 的，写成“<0.01%”。 */
export const probability = (value: number, digits = 2) => {
  if (!Number.isFinite(value)) return "—";
  const least = 10 ** -digits;
  return value > 0 && value * 100 < least / 2
    ? "<" + least.toFixed(digits) + "%"
    : (value * 100).toFixed(digits) + "%";
};
export const count = (value: number, digits = 0) =>
  Number.isFinite(value)
    ? value.toLocaleString("zh-CN", {
        maximumFractionDigits: digits,
        minimumFractionDigits: digits,
      })
    : "—";
export const fit = (value: number) =>
  value > 0 && value < 1
    ? // 全系统只有几套的设施折算到每卡后远小于 1，保留两位有效数字
      String(Number(value.toPrecision(2)))
    : count(value, value > 0 && value < 100 ? 1 : 0);
/** 时长自动选择秒、分钟、小时或天。 */
export const duration = (valueHours: number) => {
  if (!Number.isFinite(valueHours)) return "—";
  if (valueHours === 0) return "0";
  const seconds = valueHours * 3600;
  if (seconds < 90) return trim(seconds, seconds < 10 ? 1 : 0) + " 秒";
  if (valueHours < 1.5) return trim(valueHours * 60, 1) + " 分钟";
  if (valueHours < 72) return trim(valueHours, 1) + " 小时";
  return trim(valueHours / 24, 1) + " 天";
};
/**
 * 故障频次，以周为粒度：每周不到 1 次的换成更直观的“每年几次”或“几年一次”。
 */
export const frequency = (perWeek: number) => {
  if (!Number.isFinite(perWeek)) return "—";
  if (perWeek <= 0) return "0";
  if (perWeek >= 100) return count(perWeek) + " 次/周";
  if (perWeek >= 0.95) return trim(perWeek, 1) + " 次/周";
  const perYear = perWeek * (8760 / 168);
  if (perYear >= 0.95) return trim(perYear, 1) + " 次/年";
  return trim(1 / perYear, 1) + " 年 1 次";
};
export const times = (value: number) =>
  !Number.isFinite(value)
    ? "∞"
    : value >= 100
      ? count(value) + "×"
      : value.toFixed(1) + "×";
export const scale = (cards: number) =>
  cards >= 10000 ? trim(cards / 10000, 1) + " 万卡" : count(cards) + " 卡";
function trim(value: number, digits: number) {
  return String(Number(value.toFixed(digits)));
}

/**
 * 把内容保存为本地文件。链接需先挂到页面上，文件名才会生效。
 * 页面托管在不允许直接下载的宿主里（提供 window.claude 的页面）时，改走宿主的保存能力；
 * 宿主不提供时抛出说明，由调用方显示。
 */
export async function saveFile(
  name: string,
  content: string | Blob,
  type: string,
) {
  const filename = name.replace(/[\\/:*?"<>|]/g, "_"),
    blob = content instanceof Blob ? content : new Blob([content], { type }),
    host = (
      window as unknown as {
        claude?: { use?: (name: string) => Promise<unknown> };
      }
    ).claude;
  if (host?.use) {
    const downloads = (await Promise.race([
      host.use("downloads"),
      new Promise((resolve) => window.setTimeout(() => resolve(null), 8000)),
    ])) as {
      save: (request: { filename: string; data: Blob }) => Promise<unknown>;
    } | null;
    if (!downloads)
      throw new Error(
        "这个在线页面不能直接保存文件；需要导出时请使用本地部署的 ReMAP。",
      );
    try {
      await downloads.save({ filename, data: blob });
    } catch (e) {
      // 查看者自己取消不算错误
      if ((e as { code?: string }).code === "declined") return;
      throw new Error(
        "文件没有保存成功：" + ((e as Error).message || "宿主拒绝了这次保存"),
      );
    }
    return;
  }
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 确认对话框。部分宿主不允许弹出对话框：拿不到答复时按“确认”处理，数据仍可通过“恢复默认场景”找回。 */
export function confirmAction(message: string) {
  if ((window as unknown as { claude?: unknown }).claude) return true;
  return window.confirm(message);
}

/** 会话存储：宿主禁用存储时读不到、写不进，都不应影响页面。 */
export const session = {
  get(key: string) {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      sessionStorage.setItem(key, value);
    } catch {
      // 忽略
    }
  },
};

/** 评估窗口的写法：168 小时写成“1 周”，其余折算成周数。 */
export const windowText = (hours: number) =>
  Math.abs(hours - 168) < 1e-9
    ? "1 周，168 小时"
    : `${hours} 小时，约 ${Number((hours / 168).toFixed(2))} 周`;
