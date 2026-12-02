"use client";

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { cn } from "cn";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import type * as React from "react";
import {
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type TriggerBridge,
  TriggerCapture,
  useBridgedElement,
  useTriggerBridge,
} from "@/components/ui/lazy-trigger";
import {
  SheetCloseContext,
  SubSheetBackLabel,
  SubSheetContext,
  sheetBackdrop,
  sheetPositioner,
  useSheetClose,
  useSheetSwipe,
  useSubSheet,
} from "@/components/ui/menu-sheet";

/**
 * lazy を付けた ContextMenu の内側で共有する値 (components/ui/lazy-trigger.tsx)。
 * 行やフォルダのように数が多い場所では lazy を付け、初めて右クリック (長押し) されたときに
 * Base UI のメニューを用意する。
 */
type LazyMenu = {
  bridge: TriggerBridge;
  signature: string | null;
  setSignature: (signature: string | null) => void;
  /** Base UI のメニューを用意したか (用意し始めたか)。 */
  armed: boolean;
  rootProps: Omit<ContextMenuPrimitive.Root.Props, "children" | "actionsRef">;
  actionsRef: ContextMenuPrimitive.Root.Props["actionsRef"];
  /** 用意する前に右クリックされた (指が触れた): メニューを用意して、その操作を送り直す。 */
  request: (point: LazyMenuPoint) => void;
  /** 送り直す操作を受け取る (1 度だけ)。 */
  takePoint: () => LazyMenuPoint | null;
};

const LazyMenuContext = createContext<LazyMenu | null>(null);

/** メニューを用意するきっかけになった操作 (右クリックか、指が触れた) と、その位置。 */
type LazyMenuPoint = { kind: "mouse" | "touch"; x: number; y: number };

function ContextMenu({
  lazy = false,
  ...props
}: ContextMenuPrimitive.Root.Props & {
  /**
   * 初めて右クリック (長押し) されたときに、メニューを用意する。数が多い場所 (一覧の行、フォルダ) で使う。
   * ContextMenuTrigger の render には要素を渡し、ContextMenuContent は ContextMenu の直下に置く。
   */
  lazy?: boolean;
}) {
  return lazy ? (
    <LazyContextMenu {...props} />
  ) : (
    <EagerContextMenu {...props} />
  );
}

function EagerContextMenu({
  actionsRef,
  ...props
}: ContextMenuPrimitive.Root.Props) {
  // スマホ幅のシートを下へ払ったときに、メニュー全体を閉じられるようにする。
  const sheet = useSheetClose(actionsRef);
  return (
    // lazy なメニューの中に置いても、こちらはふつうに動かす。
    <LazyMenuContext.Provider value={null}>
      <SheetCloseContext.Provider value={sheet.value}>
        <ContextMenuPrimitive.Root
          data-slot="context-menu"
          actionsRef={sheet.actionsRef}
          {...props}
        />
      </SheetCloseContext.Provider>
    </LazyMenuContext.Provider>
  );
}

function LazyContextMenu({
  children,
  actionsRef,
  ...rootProps
}: ContextMenuPrimitive.Root.Props) {
  const { bridge, signature, setSignature } = useTriggerBridge();
  const [requested, setRequested] = useState(false);
  const point = useRef<LazyMenuPoint | null>(null);
  const value: LazyMenu = {
    bridge,
    signature,
    setSignature,
    // 外から開く指定 (open) があれば、最初から用意する。
    armed:
      requested || rootProps.open === true || rootProps.defaultOpen === true,
    rootProps,
    actionsRef,
    request: (next) => {
      point.current = next;
      setRequested(true);
    },
    takePoint: () => {
      const taken = point.current;
      point.current = null;
      return taken;
    },
  };
  return (
    <LazyMenuContext.Provider value={value}>
      {children}
    </LazyMenuContext.Provider>
  );
}

function ContextMenuPortal({ ...props }: ContextMenuPrimitive.Portal.Props) {
  return (
    <ContextMenuPrimitive.Portal data-slot="context-menu-portal" {...props} />
  );
}

function ContextMenuTrigger({
  className,
  ...props
}: ContextMenuPrimitive.Trigger.Props) {
  const lazy = useContext(LazyMenuContext);
  if (lazy) {
    return (
      <LazyContextMenuTrigger lazy={lazy} className={className} {...props} />
    );
  }
  return (
    <ContextMenuPrimitive.Trigger
      data-slot="context-menu-trigger"
      className={cn("select-none", className)}
      {...props}
    />
  );
}

/**
 * lazy な ContextMenu の受け口。要素は最初からいつも同じ場所に描き、メニューを用意したら、
 * Base UI の Trigger が付けたい属性をこの要素へ移す (用意する前は、右クリックと長押しだけを見る)。
 */
function LazyContextMenuTrigger({
  lazy,
  render,
  className,
  children,
  ref,
  ...props
}: ContextMenuPrimitive.Trigger.Props & { lazy: LazyMenu }) {
  const disabled = lazy.rootProps.disabled === true;
  const { signature, request, takePoint, bridge } = lazy;
  // 用意する前: 右クリック (Android の長押しも届く) と、指が触れたことを見る。
  // 指が触れたら、その場でメニューを用意して、長押しの判定は Base UI に任せる。
  const unarmed: Record<string, unknown> =
    signature !== null
      ? {}
      : {
          onContextMenu: (event: React.MouseEvent) => {
            if (disabled) return;
            event.preventDefault();
            event.stopPropagation();
            request({ kind: "mouse", x: event.clientX, y: event.clientY });
          },
          onTouchStart: (event: React.TouchEvent) => {
            const touch = event.touches[0];
            if (disabled || event.touches.length !== 1 || !touch) return;
            event.stopPropagation();
            request({ kind: "touch", x: touch.clientX, y: touch.clientY });
          },
          // 用意が終わる前に指が離れたら、長押しにしない。
          onTouchEnd: () => void takePoint(),
          onTouchCancel: () => void takePoint(),
          style: { WebkitTouchCallout: "none" },
        };
  // メニューの用意ができたら、きっかけになった操作を送り直す (Base UI の処理が要素に付いた
  // あとなので、ふつうの右クリックや、指が触れたところからの長押しと同じに扱われる)。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 用意ができたとき (signature が入ったとき) にだけ送り直す
  useEffect(() => {
    if (signature === null) return;
    const point = takePoint();
    const element = bridge.element;
    if (!point || !element) return;
    if (point.kind === "mouse") {
      element.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: point.x,
          clientY: point.y,
          button: 2,
        }),
      );
      return;
    }
    if (typeof Touch === "undefined" || typeof TouchEvent === "undefined") {
      return;
    }
    const touch = new Touch({
      identifier: Date.now(),
      target: element,
      clientX: point.x,
      clientY: point.y,
    });
    element.dispatchEvent(
      new TouchEvent("touchstart", {
        bubbles: true,
        cancelable: true,
        touches: [touch],
        targetTouches: [touch],
        changedTouches: [touch],
      }),
    );
  }, [signature]);
  return useBridgedElement(
    bridge,
    isValidElement(render) ? render : <div />,
    [
      unarmed,
      {
        "data-slot": "context-menu-trigger",
        ...props,
        className: cn("select-none", className as string | undefined),
      },
    ],
    ref as React.Ref<HTMLElement> | undefined,
    children as React.ReactNode,
  );
}

type ContextMenuContentProps = ContextMenuPrimitive.Popup.Props &
  Pick<
    ContextMenuPrimitive.Positioner.Props,
    "align" | "alignOffset" | "side" | "sideOffset"
  > & {
    /** スマホ幅のシートの後ろに幕を出す。入れ子のメニューでは出さない。 */
    backdrop?: boolean;
    /** 重なりの順 (z-index) を変えるときなどに使う。 */
    positionerClassName?: string;
  };

function ContextMenuContent(props: ContextMenuContentProps) {
  const lazy = useContext(LazyMenuContext);
  if (!lazy) return <ContextMenuContentBody {...props} />;
  // lazy なメニューは、初めて使われるまで何も用意しない。
  if (!lazy.armed) return null;
  return (
    <ArmedContextMenu lazy={lazy}>
      <ContextMenuContentBody {...props} />
    </ArmedContextMenu>
  );
}

/**
 * lazy な ContextMenu が、使われてから用意する Base UI のメニュー。受け口 (Trigger) は何も描かず、
 * 付けたい属性を LazyContextMenuTrigger の要素へ預ける。
 */
function ArmedContextMenu({
  lazy,
  children,
}: {
  lazy: LazyMenu;
  children: React.ReactNode;
}) {
  const sheet = useSheetClose(lazy.actionsRef);
  const { bridge, setSignature } = lazy;
  return (
    <LazyMenuContext.Provider value={null}>
      <SheetCloseContext.Provider value={sheet.value}>
        <ContextMenuPrimitive.Root
          data-slot="context-menu"
          actionsRef={sheet.actionsRef}
          {...lazy.rootProps}
        >
          <ContextMenuPrimitive.Trigger
            render={(props) => (
              <TriggerCapture
                props={props}
                bridge={bridge}
                onSignature={setSignature}
              />
            )}
          />
          {children}
        </ContextMenuPrimitive.Root>
      </SheetCloseContext.Provider>
    </LazyMenuContext.Provider>
  );
}

function ContextMenuContentBody({
  className,
  align = "start",
  alignOffset = 4,
  side = "right",
  sideOffset = 0,
  backdrop = true,
  positionerClassName,
  ...props
}: ContextMenuContentProps) {
  const swipe = useSheetSwipe();
  return (
    <ContextMenuPrimitive.Portal>
      {backdrop && <ContextMenuPrimitive.Backdrop className={sheetBackdrop} />}
      <ContextMenuPrimitive.Positioner
        // ポップオーバー (z-[70]) の中の行から開いても、その手前に出す
        // (折りたたんだサイドバーのポップアップなど)。デスクトップ版のタイトルバー (z-[60]) よりも手前。
        className={cn(
          "isolate z-[70] outline-none",
          sheetPositioner,
          positionerClassName,
        )}
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          data-menu-sheet=""
          className={cn(
            "z-50 max-h-(--available-height) min-w-36 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-md bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 outline-none data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          {...props}
          ref={swipe}
        />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuGroup({ ...props }: ContextMenuPrimitive.Group.Props) {
  return (
    <ContextMenuPrimitive.Group data-slot="context-menu-group" {...props} />
  );
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: ContextMenuPrimitive.GroupLabel.Props & {
  inset?: boolean;
}) {
  return (
    <ContextMenuPrimitive.GroupLabel
      data-slot="context-menu-label"
      data-menu-sheet-label=""
      data-inset={inset}
      className={cn(
        "px-2 py-1.5 text-xs font-medium text-muted-foreground data-inset:pl-8",
        className,
      )}
      {...props}
    />
  );
}

function ContextMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: ContextMenuPrimitive.Item.Props & {
  inset?: boolean;
  variant?: "default" | "destructive";
}) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "group/context-menu-item relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm pointer-coarse:min-h-11 outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-inset:pl-8 data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 focus:*:[svg]:text-accent-foreground data-[variant=destructive]:*:[svg]:text-destructive",
        className,
      )}
      {...props}
    />
  );
}

function ContextMenuSub({
  open: openProp,
  onOpenChange,
  ...props
}: ContextMenuPrimitive.SubmenuRoot.Props) {
  // スマホ幅のシートに「戻る」を出すため、開閉をここで持つ。
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const sheet = useMemo(() => ({ close: () => setOpenState(false) }), []);
  return (
    <SubSheetContext.Provider value={sheet}>
      <ContextMenuPrimitive.SubmenuRoot
        data-slot="context-menu-sub"
        open={open}
        onOpenChange={(next, details) => {
          setOpenState(next);
          onOpenChange?.(next, details);
        }}
        {...props}
      />
    </SubSheetContext.Provider>
  );
}

function ContextMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: ContextMenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean;
}) {
  return (
    <ContextMenuPrimitive.SubmenuTrigger
      data-slot="context-menu-sub-trigger"
      data-menu-sheet-sub-trigger=""
      data-inset={inset}
      className={cn(
        "flex cursor-default items-center rounded-sm px-2 py-1.5 text-sm pointer-coarse:min-h-11 outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-inset:pl-8 data-open:bg-accent data-open:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto" />
    </ContextMenuPrimitive.SubmenuTrigger>
  );
}

function ContextMenuSubContent({
  title,
  children,
  ...props
}: React.ComponentProps<typeof ContextMenuContent> & {
  /** スマホ幅のシートで、戻る行に出す名前。 */
  title?: string;
}) {
  const sheet = useSubSheet();
  return (
    <ContextMenuContent
      data-slot="context-menu-sub-content"
      className="shadow-lg"
      side="right"
      backdrop={false}
      {...props}
    >
      {/* スマホ幅では前のシートに重ねて出すので、戻る行を先頭に置く。 */}
      <ContextMenuItem
        closeOnClick={false}
        onClick={() => sheet?.close()}
        className="text-muted-foreground sm:hidden"
      >
        <SubSheetBackLabel title={title} />
      </ContextMenuItem>
      {children}
    </ContextMenuContent>
  );
}

function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  ...props
}: ContextMenuPrimitive.CheckboxItem.Props & {
  inset?: boolean;
}) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      data-slot="context-menu-checkbox-item"
      data-inset={inset}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm pointer-coarse:min-h-11 outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-inset:pl-8 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      checked={checked}
      {...props}
    >
      <span className="pointer-events-none absolute right-2">
        <ContextMenuPrimitive.CheckboxItemIndicator>
          <CheckIcon />
        </ContextMenuPrimitive.CheckboxItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  );
}

function ContextMenuRadioGroup({
  ...props
}: ContextMenuPrimitive.RadioGroup.Props) {
  return (
    <ContextMenuPrimitive.RadioGroup
      data-slot="context-menu-radio-group"
      {...props}
    />
  );
}

function ContextMenuRadioItem({
  className,
  children,
  inset,
  ...props
}: ContextMenuPrimitive.RadioItem.Props & {
  inset?: boolean;
}) {
  return (
    <ContextMenuPrimitive.RadioItem
      data-slot="context-menu-radio-item"
      data-inset={inset}
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm pointer-coarse:min-h-11 outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-inset:pl-8 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <span className="pointer-events-none absolute right-2">
        <ContextMenuPrimitive.RadioItemIndicator>
          <CheckIcon />
        </ContextMenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.RadioItem>
  );
}

function ContextMenuSeparator({
  className,
  ...props
}: ContextMenuPrimitive.Separator.Props) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      data-menu-sheet-separator=""
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

function ContextMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="context-menu-shortcut"
      data-menu-sheet-shortcut=""
      className={cn(
        "ml-auto text-xs tracking-widest text-muted-foreground group-focus/context-menu-item:text-accent-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
};
