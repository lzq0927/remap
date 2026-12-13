import { useEffect, useState } from "react";
import { api, isStatic } from "../api";
import Home, { type Task } from "./Home";
import Workbench from "./Workbench";

const taskUrl = (id?: string) =>
  location.pathname + (id ? "?task=" + encodeURIComponent(id) : "");
/** 把当前任务写进地址栏；页面被嵌在不允许改地址的宿主里时跳过。 */
const remember = (id?: string) => {
  try {
    history.replaceState(null, "", taskUrl(id));
  } catch {
    // 忽略
  }
};
/** 静态版首次打开直接进入示例任务，不停在任务列表上。 */
const staticTask = "demo";

/** 入口：没有打开任务时显示任务主页，否则进入四步工作台。 */
export default function Root() {
  const [task, setTask] = useState<Task>(),
    [opening, setOpening] = useState(
      () => isStatic || new URLSearchParams(location.search).has("task"),
    );
  useEffect(() => {
    const id =
      new URLSearchParams(location.search).get("task") ??
      (isStatic ? staticTask : null);
    if (!id) return;
    void api("/tasks/" + encodeURIComponent(id))
      .then((selected: Task) => {
        if (selected.status === "archived") remember();
        else setTask(selected);
      })
      .catch(() => remember())
      .finally(() => setOpening(false));
  }, []);
  const open = (selected?: Task) => {
    remember(selected?.id);
    setTask(selected);
  };
  if (opening)
    return (
      <p className="rw-loading" role="status">
        正在打开任务…
      </p>
    );
  if (!task) return <Home onOpen={open} />;
  return (
    <Workbench
      key={task.id}
      task={task}
      onHome={() => open()}
      onRename={(name) => setTask({ ...task, name })}
    />
  );
}
