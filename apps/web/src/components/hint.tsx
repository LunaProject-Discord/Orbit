"use client";

import {
  type ReactElement,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  TriggerCapture,
  useBridgedElement,
  useTriggerBridge,
} from "@/components/ui/lazy-trigger";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

/** 自身か、中の省略表示 (truncate) の要素が、幅に収まらず切れているか。 */
function isClipped(element: Element): boolean {
  return [element, ...element.querySelectorAll(".truncate")].some(
    (target) => target.scrollWidth > target.clientWidth,
  );
}

/**
 * キーボードで操作し始めたら、すべての説明を用意する (フォーカスが移る前に用意しておかないと、
 * フォーカスしたときの説明が出ないため)。文字の入力だけでは用意しない。
 */
let keyboardUsed = false;
const keyboardListeners = new Set<() => void>();
function subscribeKeyboard(listener: () => void) {
  if (keyboardUsed) return () => {};
  if (keyboardListeners.size === 0) {
    window.addEventListener("keydown", onFirstKeyDown, true);
  }
  keyboardListeners.add(listener);
  return () => {
    keyboardListeners.delete(listener);
  };
}
function onFirstKeyDown(event: KeyboardEvent) {
  const typing =
    event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
  if (typing || event.isComposing) return;
  keyboardUsed = true;
  window.removeEventListener("keydown", onFirstKeyDown, true);
  for (const listener of [...keyboardListeners]) listener();
  keyboardListeners.clear();
}

/**
 * カーソルを合わせたとき (キーボードではフォーカスしたとき) に出す説明。
 * ブラウザーの title 属性の代わりに使う。label が無ければ何も付けない。
 *
 * 説明の部品 (Base UI の Tooltip) は、初めてカーソルを合わせたとき (またはキーボードで操作し始めた
 * とき) に用意する。フォルダやボタンの数だけ最初から用意すると、画面を開いたときの描画が遅くなるため
 * (components/ui/lazy-trigger.tsx)。
 */
export function Hint({
  label,
  shortcut,
  side,
  whenClipped = false,
  children,
}: {
  label: string | null | undefined;
  /** 説明に添えるショートカットキー。 */
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  /** 文字が幅に収まらず切れているときだけ出す (長い名前の全体を見せる用途)。 */
  whenClipped?: boolean;
  /** 説明を付ける要素。 */
  children: ReactElement;
}) {
  const { bridge, signature, setSignature } = useTriggerBridge();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const keyboard = useSyncExternalStore(
    subscribeKeyboard,
    () => keyboardUsed,
    () => false,
  );
  const armed = Boolean(label) && (hovered || keyboard);
  /** 用意する前にカーソルが乗った: 用意ができたら、乗ったことを Base UI へ伝える。 */
  const pendingHover = useRef(false);
  // 用意する前は、カーソルが乗ったことだけを見る (指での操作では説明を出さない)。
  const unarmed: Record<string, unknown> =
    !label || signature !== null
      ? {}
      : {
          onPointerEnter: (event: React.PointerEvent) => {
            if (event.pointerType === "touch") return;
            pendingHover.current = true;
            setHovered(true);
          },
        };
  // biome-ignore lint/correctness/useExhaustiveDependencies: 用意ができたとき (signature が入ったとき) にだけ伝える
  useEffect(() => {
    if (signature === null || !pendingHover.current) return;
    pendingHover.current = false;
    const element = bridge.element;
    // まだカーソルが乗っていれば、乗ったところからやり直す (Base UI は要素の mouseenter を見ている)。
    if (element?.matches(":hover")) {
      element.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    }
  }, [signature]);
  const element = useBridgedElement(bridge, children, [unarmed]);
  return (
    <>
      {element}
      {armed && (
        <Tooltip
          open={open}
          onOpenChange={(next) =>
            setOpen(
              next &&
                (!whenClipped ||
                  (bridge.element !== null && isClipped(bridge.element))),
            )
          }
        >
          <TooltipTrigger
            render={(props) => (
              <TriggerCapture
                props={props}
                bridge={bridge}
                onSignature={setSignature}
              />
            )}
          />
          <TooltipContent side={side} className="break-all">
            {label}
            {shortcut && (
              <kbd className="shrink-0 font-sans text-background/70">
                {shortcut}
              </kbd>
            )}
          </TooltipContent>
        </Tooltip>
      )}
    </>
  );
}
