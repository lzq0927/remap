import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  X,
  XCircle,
} from "lucide-react";

/** 提交式数字输入：编辑时保留原文，失焦或回车后校验并提交。 */
export function NumberField({
  value,
  onCommit,
  label,
  suffix,
  min = -Infinity,
  max = Infinity,
  digits = 6,
  factor = 1,
  width,
  disabled,
  grouped,
}: {
  value: number;
  onCommit: (value: number) => void;
  label: string;
  suffix?: string;
  /** 不在编辑时按千分位显示（如 500,000）；聚焦后变回纯数字方便修改。 */
  grouped?: boolean;
  min?: number;
  max?: number;
  /** 显示的最多小数位。 */
  digits?: number;
  /** 显示值 = 存储值 × factor（百分数用 100）。 */
  factor?: number;
  width?: number;
  disabled?: boolean;
}) {
  const shown = String(Number((value * factor).toFixed(digits)));
  const [draft, setDraft] = useState(shown),
    [invalid, setInvalid] = useState(false),
    // 输入超出范围被改写时的提示：显示几秒后自己消失
    [note, setNote] = useState<{ text: string; x: number; y: number }>(),
    [focused, setFocused] = useState(false),
    box = useRef<HTMLSpanElement>(null),
    editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setDraft(shown);
  }, [shown]);
  useEffect(() => {
    if (!note) return;
    const clear = () => setNote(undefined),
      timer = window.setTimeout(clear, 6000);
    // 提示按输入框当时的位置摆放，页面一滚动就对不上了，直接收起
    window.addEventListener("scroll", clear, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", clear, true);
    };
  }, [note]);
  const display = (stored: number) =>
      Number((stored * factor).toFixed(digits)).toLocaleString("zh-CN", {
        maximumFractionDigits: digits,
      }),
    unit = suffix ? (suffix === "%" ? "%" : " " + suffix) : "";
  const commit = () => {
    editing.current = false;
    setFocused(false);
    const parsed = Number(draft.replace(/,/g, "").trim());
    if (draft.trim() === "" || !Number.isFinite(parsed)) {
      setDraft(shown);
      setInvalid(false);
      return;
    }
    const next = Math.min(max, Math.max(min, parsed / factor));
    setInvalid(false);
    setDraft(String(Number((next * factor).toFixed(digits))));
    if (next !== parsed / factor && box.current) {
      const at = box.current.getBoundingClientRect(),
        range =
          Number.isFinite(min) && Number.isFinite(max)
            ? `${display(min)} – ${display(max)}${unit}`
            : Number.isFinite(min)
              ? `不小于 ${display(min)}${unit}`
              : `不大于 ${display(max)}${unit}`;
      setNote({
        text: `超出范围，已改为 ${display(next)}${unit}（允许 ${range}）`,
        x: Math.max(8, Math.min(at.left, window.innerWidth - 300)),
        y: at.bottom + 4,
      });
    } else setNote(undefined);
    if (next !== value) onCommit(next);
  };
  return (
    <span
      ref={box}
      className={"rw-field" + (invalid ? " is-invalid" : "")}
      style={width ? { width } : undefined}
    >
      <input
        aria-label={label}
        inputMode="decimal"
        value={
          grouped && !focused && draft.trim() !== "" && Number.isFinite(+draft)
            ? (+draft).toLocaleString("zh-CN", {
                maximumFractionDigits: digits,
              })
            : draft
        }
        disabled={disabled}
        onFocus={(e) => {
          editing.current = true;
          setFocused(true);
          const input = e.currentTarget;
          // 千分位要先换回纯数字再全选
          if (grouped) window.requestAnimationFrame(() => input.select());
          else input.select();
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          setInvalid(
            e.target.value.trim() !== "" &&
              !Number.isFinite(Number(e.target.value.replace(/,/g, ""))),
          );
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            editing.current = false;
            setDraft(shown);
            setInvalid(false);
            e.currentTarget.blur();
          }
        }}
      />
      {suffix && <span className="rw-field-suffix">{suffix}</span>}
      <span
        className="rw-field-note"
        role="status"
        aria-live="polite"
        style={note ? { left: note.x, top: note.y } : undefined}
      >
        {note?.text}
      </span>
    </span>
  );
}

/** 提交式文本输入：失焦或回车后提交；不允许为空时退回备用文字。 */
export function TextField({
  value,
  onCommit,
  label,
  fallback,
  maxLength = 80,
  placeholder,
  className,
}: {
  value: string;
  onCommit: (value: string) => void;
  label: string;
  /** 输入为空时使用的文字；不提供则允许为空。 */
  fallback?: string;
  maxLength?: number;
  placeholder?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      className={className}
      aria-label={label}
      value={draft}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        const next = draft.trim() || fallback || "";
        setDraft(next);
        if (next !== value) onCommit(next);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

const durationUnits = [
  { id: "s", name: "秒", perHour: 3600 },
  { id: "m", name: "分钟", perHour: 60 },
  { id: "h", name: "小时", perHour: 1 },
] as const;
type DurationUnit = (typeof durationUnits)[number]["id"];
const naturalUnit = (valueHours: number): DurationUnit =>
  valueHours * 3600 < 600 ? "s" : valueHours < 2 ? "m" : "h";

/** 时长输入：数值加单位，内部统一存小时。 */
export function DurationField({
  value,
  onCommit,
  label,
  disabled,
}: {
  value: number;
  onCommit: (valueHours: number) => void;
  label: string;
  disabled?: boolean;
}) {
  const [unit, setUnit] = useState<DurationUnit>(() => naturalUnit(value));
  const perHour = durationUnits.find((u) => u.id === unit)!.perHour;
  return (
    <span className="rw-duration">
      <NumberField
        label={label}
        value={value}
        factor={perHour}
        digits={unit === "h" ? 3 : 2}
        min={0}
        max={8760}
        disabled={disabled}
        onCommit={onCommit}
      />
      <select
        aria-label={label + "的单位"}
        value={unit}
        disabled={disabled}
        onChange={(e) => setUnit(e.target.value as DurationUnit)}
      >
        {durationUnits.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
    </span>
  );
}

export type Tone = "good" | "warn" | "bad" | "idle";
const toneIcon = {
  good: CheckCircle2,
  warn: AlertTriangle,
  bad: XCircle,
  idle: CircleDashed,
};
/** 状态标签：图标加文字，不单靠颜色表达。 */
export function Status({
  tone,
  children,
}: {
  tone: Tone;
  children: ReactNode;
}) {
  const Icon = toneIcon[tone];
  return (
    <span className={"rw-status is-" + tone}>
      <Icon size={14} aria-hidden />
      {children}
    </span>
  );
}

/** 预算占用条：满格即用完预算，超出时保持满格并换色。 */
export function Meter({
  ratio,
  tone,
  label,
}: {
  ratio: number;
  tone: Tone;
  label: string;
}) {
  return (
    <span
      className={"rw-meter is-" + tone}
      role="img"
      aria-label={label}
      title={label}
    >
      <span style={{ width: Math.max(2, Math.min(1, ratio) * 100) + "%" }} />
    </span>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={"rw-toggle" + (checked ? " is-on" : "")}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

export function Formula({ children }: { children: ReactNode }) {
  return <div className="rw-formula">{children}</div>;
}

/** 可折叠的方法说明，默认收起，避免干扰主要操作。 */
export function Disclosure({
  title,
  children,
  defaultOpen = false,
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details className="rw-disclosure" open={defaultOpen}>
      <summary>
        <ChevronDown size={16} aria-hidden />
        {title}
      </summary>
      <div className="rw-disclosure-body">{children}</div>
    </details>
  );
}

/** 默认折叠、点开才渲染的一节：里面可以直接放一整张卡片，卡片的边框和标题由折叠条接管。 */
export function Fold({
  title,
  children,
  multi = false,
  id,
}: {
  title: string;
  children: ReactNode;
  /** 里面放了几节：各节保留自己的小标题，之间用分隔线隔开。 */
  multi?: boolean;
  /** 页面别处要直接展开这一节时用（openFold）。 */
  id?: string;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      id={id}
      className={"rw-disclosure is-fold" + (multi ? " is-multi" : "")}
      onToggle={(e) => {
        if (e.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        <ChevronDown size={16} aria-hidden />
        {title}
      </summary>
      <div className="rw-disclosure-body">{opened && children}</div>
    </details>
  );
}

/** 展开某个折叠节并滚动到它，焦点落在它的标题上。 */
export function openFold(id: string) {
  const fold = document.getElementById(id) as HTMLDetailsElement | null;
  if (!fold) return;
  fold.open = true;
  fold.scrollIntoView({ block: "start", behavior: "smooth" });
  fold.querySelector("summary")?.focus({ preventScroll: true });
}

/**
 * 弹出层的焦点：打开时焦点进到弹出层里（里面已有自动聚焦的输入框就不动），
 * Tab 只在弹出层内循环，关闭后焦点回到打开它的那个控件。
 */
function useModalFocus() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const layer = ref.current,
      opener = document.activeElement as HTMLElement | SVGElement | null;
    if (layer && !layer.contains(document.activeElement)) layer.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !layer) return;
      const items = [
        ...layer.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])',
        ),
      ].filter(
        (item) =>
          !item.hasAttribute("disabled") && item.getClientRects().length > 0,
      );
      if (!items.length) return;
      const first = items[0],
        last = items[items.length - 1],
        inside = layer.contains(document.activeElement);
      if (e.shiftKey && (!inside || document.activeElement === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      if (opener && opener.isConnected && "focus" in opener) opener.focus();
    };
  }, []);
  return ref;
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);
}

/** 右侧抽屉：编辑模块与故障模式时不离开当前页面。 */
export function Drawer({
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const id = useId(),
    layer = useModalFocus();
  useEscape(onClose);
  return (
    <div className="rw-overlay" onMouseDown={onClose}>
      <aside
        ref={layer}
        tabIndex={-1}
        className="rw-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header>
          <div>
            <h2 id={id}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            type="button"
            className="rw-icon-button"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <div className="rw-drawer-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </aside>
    </div>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const id = useId(),
    layer = useModalFocus();
  useEscape(onClose);
  return (
    <div className="rw-overlay is-centered" onMouseDown={onClose}>
      <section
        ref={layer}
        tabIndex={-1}
        className="rw-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header>
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            className="rw-icon-button"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <div className="rw-dialog-body">{children}</div>
        <footer>{footer}</footer>
      </section>
    </div>
  );
}

/** 图表悬停提示：跟随指针，数值在前、名称在后。 */
export function useTooltip() {
  const [tip, setTip] = useState<{
    x: number;
    y: number;
    content: ReactNode;
  } | null>(null);
  const bind = (content: ReactNode) => ({
    onPointerMove: (e: React.PointerEvent) =>
      setTip({ x: e.clientX, y: e.clientY, content }),
    onPointerLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent) => {
      const box = (e.currentTarget as Element).getBoundingClientRect();
      setTip({ x: box.left + box.width / 2, y: box.top, content });
    },
    onBlur: () => setTip(null),
  });
  /** 直接指定位置显示（图表的十字准线用）。 */
  const show = (x: number, y: number, content: ReactNode) =>
      setTip({ x, y, content }),
    hide = () => setTip(null);
  // 量出提示框的实际大小再摆位置：默认在指针右上方，碰到视口右边改到左侧，碰到上边改到下方
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tip) return;
    const w = el.offsetWidth,
      h = el.offsetHeight,
      vw = document.documentElement.clientWidth,
      vh = window.innerHeight;
    let left = tip.x + 14;
    if (left + w > vw - 8) left = tip.x - 14 - w;
    let top = tip.y - 12 - h;
    if (top < 8) top = tip.y + 18;
    el.style.left = Math.max(8, Math.min(left, vw - w - 8)) + "px";
    el.style.top = Math.max(8, Math.min(top, vh - h - 8)) + "px";
  });
  const node = tip && (
    <div
      ref={box}
      className="rw-tooltip"
      role="tooltip"
      style={{ transform: "none" }}
    >
      {tip.content}
    </div>
  );
  return { bind, show, hide, node };
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rw-empty">{children}</p>;
}
