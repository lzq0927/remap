import {
  allocationMethodInfo,
  levelNamesOf,
  levelNotesOf,
  paramNamesOf,
  slotNamesOf,
  type AllocationMethod,
} from "../../../../packages/core/src/index";

/**
 * 当前工作台用哪套叫法。默认口径和组网口径的恢复级别、参数、架构图位置名称不同；
 * 工作台每次渲染时按打开的模型设定，下面几张名称表随之切换，用法与核心包里的同名表一样。
 */
let current: { topology?: unknown } = {};
export const setNaming = (model: { topology?: unknown }) => {
  current = model;
};
/** 当前是否为组网口径。 */
export const isGraded = () => !!current.topology;
/** 两种口径下说法不同的文字：前一个是默认口径，后一个是组网口径。 */
export const wording = <T>(classic: T, graded: T): T =>
  current.topology ? graded : classic;

const live = <T extends object>(pick: () => T): T =>
  new Proxy({} as T, {
    get: (_, key) => (pick() as Record<PropertyKey, unknown>)[key],
    has: (_, key) => key in pick(),
    ownKeys: () => Reflect.ownKeys(pick()),
    getOwnPropertyDescriptor: (_, key) => ({
      enumerable: true,
      configurable: true,
      value: (pick() as Record<PropertyKey, unknown>)[key],
    }),
  });
export const recoveryLevelNames = live(() => levelNamesOf(current));
export const recoveryLevelNotes = live(() => levelNotesOf(current));
export const measureParamNames = live(() => paramNamesOf(current));
export const diagramSlotNames = live(() => slotNamesOf(current));

/**
 * 分配方法在界面上的叫法。核心包里的“AGREE”“ARINC 比例分配”按损失负荷的占比分，
 * 与手册里按失效率分的原始定义不同，所以写成“某某式”；默认方法的预算由所选方案反推，名称里写明。
 */
const methodNames: Partial<Record<AllocationMethod, string>> = {
  achievable: "按方案可达水平反推",
  agree: "AGREE 式（按复杂度和重要度）",
  arinc: "ARINC 式（按现状损失比例）",
};
export const methodName = (id: AllocationMethod) =>
  methodNames[id] ?? allocationMethodInfo[id].name;
/** 核心包给出的方法说明里提到别的方法时，换成界面上的叫法。 */
export const methodText = (text: string) =>
  text
    .replaceAll("ARINC 比例分配", "ARINC 式分配")
    .replaceAll("按可达水平回分", "按方案可达水平反推");
