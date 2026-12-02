"use client";

import { mergePropsN } from "@base-ui/react/merge-props";
import {
  cloneElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";

/**
 * メニューやツールチップを「使うときに用意する」ための仕組み。
 *
 * Base UI の Trigger (ContextMenu.Trigger、Tooltip.Trigger) は、閉じている間も 1 つずつ多くの
 * 準備をするので、一覧の行やフォルダのように数が多い場所では、画面を開いたときの描画が遅くなる。
 * そこで、最初はふつうの要素だけを描き、初めて使われたとき (右クリック、カーソルを合わせた、など)
 * に Base UI の部品を用意する。
 *
 * 用意するときに要素を描き直すと、中の状態やフォーカスが失われる。それを避けるため、
 * 要素はいつも同じ場所に描いたままにし、Base UI の Trigger には何も描かせずに、
 * Trigger が要素へ付けたい属性と ref だけを受け取って (TriggerCapture)、描いてある要素へ移す。
 */

type Props = Record<string, unknown>;
type Handler = (...args: unknown[]) => unknown;

export type TriggerBridge = {
  /** 属性を移す先の要素 (描いてある要素)。 */
  element: HTMLElement | null;
  /** Trigger がいちばん新しく渡してきた属性 (ref を除く)。まだ用意していなければ null。 */
  latest: Props | null;
  /** Trigger が要素を知るための ref。まだ用意していなければ null。 */
  triggerRef: Ref<HTMLElement> | null;
  /** 属性のうち関数のものを、いつも最新のものを呼ぶ、作り直さない関数にしたもの。 */
  handlers: Map<string, Handler>;
};

function assignRef<T>(ref: Ref<T> | undefined | null, value: T | null): void {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

/** 属性の「形」(関数は名前だけ、ほかは値)。これが変わったときだけ、要素を描き直す。 */
function signatureOf(props: Props): string {
  return Object.keys(props)
    .sort()
    .map((key) => {
      const value = props[key];
      if (typeof value === "function") return key;
      if (value !== null && typeof value === "object") {
        return `${key}=${JSON.stringify(value)}`;
      }
      return `${key}=${String(value)}`;
    })
    .join("|");
}

/**
 * 属性の受け皿。signature は、Trigger を用意して属性を受け取るまで null。
 * 受け取った属性の形が変わると signature が変わり、使っている部品が描き直される。
 */
export function useTriggerBridge(): {
  bridge: TriggerBridge;
  signature: string | null;
  setSignature: (signature: string | null) => void;
} {
  const [signature, setSignature] = useState<string | null>(null);
  const [bridge] = useState<TriggerBridge>(() => ({
    element: null,
    latest: null,
    triggerRef: null,
    handlers: new Map(),
  }));
  return { bridge, signature, setSignature };
}

/** 受け皿に入っている属性。関数は、いつも最新のものを呼ぶ固定の関数にして返す。 */
function bridgedProps(bridge: TriggerBridge): Props {
  const latest = bridge.latest;
  if (!latest) return {};
  const props: Props = {};
  for (const key of Object.keys(latest)) {
    if (typeof latest[key] !== "function") {
      props[key] = latest[key];
      continue;
    }
    let handler = bridge.handlers.get(key);
    if (!handler) {
      handler = (...args) => {
        const current = bridge.latest?.[key];
        return typeof current === "function"
          ? (current as Handler)(...args)
          : undefined;
      };
      bridge.handlers.set(key, handler);
    }
    props[key] = handler;
  }
  return props;
}

/**
 * Base UI の Trigger の render に渡す (`render={(props) => <TriggerCapture props={props} … />}`)。
 * Trigger が要素へ付けたい属性と ref を受け皿へ預け、自分は何も描かない。
 */
export function TriggerCapture({
  props,
  bridge,
  onSignature,
}: {
  /** Trigger の render が受け取った属性。 */
  props: object;
  bridge: TriggerBridge;
  onSignature: (signature: string | null) => void;
}) {
  const {
    ref,
    children: _children,
    ...rest
  } = props as Props & {
    ref?: Ref<HTMLElement>;
    children?: ReactNode;
  };
  // 描画のたびに、最新の属性を預ける。形が変わったときだけ、要素の側を描き直させる。
  useLayoutEffect(() => {
    bridge.latest = rest;
    onSignature(signatureOf(rest));
  });
  // 外したら、預けた属性を片付ける。
  useLayoutEffect(
    () => () => {
      bridge.latest = null;
      onSignature(null);
    },
    [bridge, onSignature],
  );
  // Base UI には、描いてある要素を Trigger の要素として伝える。
  useLayoutEffect(() => {
    bridge.triggerRef = ref ?? null;
    assignRef(ref, bridge.element);
    return () => {
      bridge.triggerRef = null;
      assignRef(ref, null);
    };
  }, [ref, bridge]);
  return null;
}

/**
 * element を、いつも同じ場所に描く。受け皿に属性があれば、それも付ける。
 * 属性の重ね方は Base UI の Trigger と同じ (受け皿 → propSets の順 → 要素自身。className と style は合わせ、
 * イベントの処理は後ろのものから先に呼ぶ)。ref は、要素自身のものと ownRef の両方へ伝える。
 */
export function useBridgedElement(
  bridge: TriggerBridge,
  element: ReactElement,
  propSets: Props[],
  ownRef?: Ref<HTMLElement>,
  children?: ReactNode,
): ReactElement {
  const elementProps = element.props as Props & { ref?: Ref<HTMLElement> };
  const elementRef = elementProps.ref;
  const ref = useMemo(
    () => (node: HTMLElement | null) => {
      bridge.element = node;
      assignRef(elementRef, node);
      assignRef(ownRef, node);
      // 用意したあとで要素が替わったら、Base UI にも伝え直す。
      assignRef(bridge.triggerRef, node);
    },
    [bridge, elementRef, ownRef],
  );
  const merged = mergePropsN<"div">([
    bridgedProps(bridge),
    ...propSets,
    elementProps,
  ] as never) as Props;
  merged.ref = ref;
  return children === undefined
    ? cloneElement(element, merged)
    : cloneElement(element, merged, children);
}
