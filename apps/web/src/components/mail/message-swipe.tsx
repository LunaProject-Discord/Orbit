"use client";

import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { startsDrawerOpen } from "@/lib/drawer-swipe";
import {
  insideSidewaysScroller,
  insideTextField,
  pinchZoomed,
  shouldCommit,
  swipeAxis,
  swipeThreshold,
} from "@/lib/swipe";
import { eventTime, WheelStream } from "@/lib/wheel-gesture";
import {
  createWheelInertia,
  isFingerUp,
  settledHoldMs,
} from "@/lib/wheel-inertia";
import { logWheel } from "@/lib/wheel-log";

/** 開いているメールを、ある向きへスワイプしたときに行うこと。 */
export type MessageSwipeSide = {
  /** 後ろに出す文言とアイコン。 */
  label: string;
  icon: LucideIcon;
  /** 離せば行う位置まで来たときの色。 */
  color: string;
  /** 表示中のメールが画面から無くなる (別のメールへ移る、削除するなど) か。 */
  exits: boolean;
  run: () => void;
};

type Direction = "left" | "right";

/**
 * スワイプした先に、今のメールと横に並べて出すもの (隣のメールの表示)。
 * key は表示するメールを表す値。同じ key のあいだは作り直さない (本文の枠を読み込み直さない)。
 */
export type MessageSwipePeek = { key: string; node: ReactNode };

/**
 * 本文の iframe の中の文書を、スワイプを受け取る対象に加える。
 * 指の動きは iframe の外へ伝わらないので、iframe の中にも同じ処理を登録する。
 * 戻り値を呼ぶと登録を外す。スワイプできない場所では null。
 */
export const SwipeSurfaceContext = createContext<
  ((surface: Document) => () => void) | null
>(null);

/** 指を離したあと、元の位置へ戻る / 画面の外へ出るまでの時間 (ms)。 */
const SETTLE_MS = 180;
/** トラックパッドの横スクロールが止まったとみなすまでの時間 (ms)。 */
const WHEEL_END_MS = 110;
/** 横のスクロールに任せたあと、これだけ動きが途切れるまではスワイプを始めない (ms)。 */
const WHEEL_SCROLL_GAP_MS = 300;
/** 画面の端から始めた動きは、端末の「戻る」などの操作に任せる (px)。 */
const EDGE_PX = 20;
/** その向きに行うことが無いときに、指に対して動かす割合。 */
const RESIST = 0.15;
/** メールを開いてから、隣のメールの表示を用意するまでの時間 (ms)。続けて移るときは用意しない。 */
const PEEK_DELAY_MS = 350;
/**
 * 隣のメールへ移ったあと、移った先の表示 (本文の枠など) ができあがるまで、
 * スワイプで見せていた隣のメールの表示を上に重ねておく時間の上限 (ms)。
 */
const LANDING_MAX_MS = 1500;

function motionOff(): boolean {
  return (
    document.documentElement.dataset.motion === "off" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

type Props = {
  /** 左へスワイプしたときに行うこと。null なら、少しだけ動いて戻る。 */
  left: MessageSwipeSide | null;
  right: MessageSwipeSide | null;
  /** スワイプを受け付けない。 */
  disabled?: boolean;
  /** トラックパッドの横スクロール (2 本指の横の動き) でも操作する。 */
  wheel?: boolean;
  /** 表示中のメールを表す値。変わったら、ずらした位置を戻す。 */
  resetKey: string;
  /**
   * 左右へスワイプしたときに、今のメールと横に並べて出す隣のメール。left は左へ払ったときに
   * 右から入ってくるもの。出すものがある向きでは、後ろの文言の代わりにこれを指に合わせて動かす。
   */
  peeks?: { left: MessageSwipePeek | null; right: MessageSwipePeek | null };
  children: ReactNode;
};

/**
 * 開いているメールを左右にスワイプして操作するための枠。中身を指に合わせて横へずらし、
 * 後ろに何をするかを出す。十分にずらして離すと行う。縦の動きはスクロールに任せる。
 *
 * 一覧の行 (SwipeRow) と違い、本文の iframe の上でも受け取れるように touch イベントを使う
 * (iframe の中の文書にも SwipeSurfaceContext 経由で登録する)。
 */
export function MessageSwipe({
  left,
  right,
  disabled = false,
  wheel = false,
  resetKey,
  peeks,
  children,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<{
    direction: Direction;
    armed: boolean;
  } | null>(null);

  const latest = useRef({ left, right, disabled, wheel, peeks, resetKey });
  latest.current = { left, right, disabled, wheel, peeks, resetKey };

  /** 隣のメールの表示を用意してよい、表示中のメール (resetKey)。開いた直後は用意しない。 */
  const [peeksFor, setPeeksFor] = useState<string | null>(null);
  const peeksReady = peeksFor === resetKey;
  const preparePeeks = () => {
    const key = latest.current.resetKey;
    if (latest.current.peeks) setPeeksFor(key);
  };
  /**
   * スワイプで移った先のメールの表示。移ったあと、新しい表示ができあがるまで上に重ねておく。
   * from は移る前のメール (resetKey)。それと同じあいだは、まだ隣に並べた位置にある。
   */
  const [landing, setLanding] = useState<{
    peek: MessageSwipePeek;
    from: string;
  } | null>(null);
  /** 隣のメールの表示を、作った順に並べた key (並びを変えて本文の枠を読み込み直さないため)。 */
  const peekOrder = useRef<string[]>([]);

  const gesture = useRef<{
    id: number;
    startX: number;
    startY: number;
    target: EventTarget | null;
    locked: boolean;
    lastX: number;
    lastTime: number;
    velocity: number;
  } | null>(null);
  const offsetRef = useRef(0);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** スワイプで別のメールへ移ったときに、新しいメールが入ってくる向き。 */
  const entering = useRef<Direction | null>(null);
  /** 新しいメールが入ってくる動き。次のスワイプが始まったら止める。 */
  const enterAnimation = useRef<Animation | null>(null);
  /** 画面の外へ送り出している途中で、まだ行っていない操作の向き。 */
  const leaving = useRef<Direction | null>(null);
  const wheelState = useRef({
    active: false,
    endTimer: null as ReturnType<typeof setTimeout> | null,
    /** いまの操作の途中で、指を離した印が届いたか (続く動きは慣性)。 */
    lifted: false,
    /** 届いた横の動きの速さ (指を離して慣性に移ったかを見る)。 */
    stream: new WheelStream(),
    /** 操作のあとに続く慣性を捨て、次に払った動きは受け付ける。 */
    inertia: createWheelInertia(),
    /** 最後に、横の動きを枠のスクロールに任せた時刻。 */
    scrolledAt: 0,
  });

  const width = () => rootRef.current?.offsetWidth ?? 0;

  const place = (offset: number, animate: boolean) => {
    offsetRef.current = offset;
    const content = contentRef.current;
    if (!content) return;
    content.style.transition =
      animate && !motionOff() ? `transform ${SETTLE_MS}ms ease-out` : "";
    content.style.transform = offset === 0 ? "" : `translateX(${offset}px)`;
  };

  const show = (offset: number, vibrate: boolean) => {
    if (offset === 0) {
      setShown(null);
      return;
    }
    const direction: Direction = offset < 0 ? "left" : "right";
    const armed =
      latest.current[direction] !== null &&
      Math.abs(offset) >= swipeThreshold(width());
    setShown((current) => {
      if (current?.direction === direction && current.armed === armed) {
        return current;
      }
      if (armed && vibrate && !current?.armed) {
        try {
          navigator.vibrate?.(8);
        } catch {
          // 振動できなくても、色で分かる。
        }
      }
      return { direction, armed };
    });
  };

  const settle = () => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    place(0, true);
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      setShown(null);
      const content = contentRef.current;
      if (content) content.style.transition = "";
    }, SETTLE_MS);
  };

  const commit = (direction: Direction) => {
    const side = latest.current[direction];
    if (!side) {
      settle();
      return;
    }
    if (!side.exits) {
      settle();
      side.run();
      return;
    }
    // 画面の外まで送り出してから行う。隣のメールを並べているときは、それが画面に収まる。
    if (settleTimer.current) clearTimeout(settleTimer.current);
    leaving.current = direction;
    const peek = latest.current.peeks?.[direction] ?? null;
    if (peek) setLanding({ peek, from: latest.current.resetKey });
    place(direction === "left" ? -width() : width(), true);
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      leaving.current = null;
      enter(direction);
    }, SETTLE_MS);
  };

  /** 送り出した向きの操作を行う (別のメールへ移る)。 */
  const enter = (direction: Direction) => {
    entering.current = direction;
    latest.current[direction]?.run();
    // 表示が変わらなかった (移り先が無くなっていたなど) ときは、元の位置へ戻す。
    settleTimer.current = setTimeout(() => {
      settleTimer.current = null;
      entering.current = null;
      setLanding(null);
      settle();
    }, 400);
  };

  /**
   * 送り出し・元の位置へ戻る動きを、すぐに終わらせる。動きの途中で次の指の動きが
   * 始まったときに呼ぶ (続けて払ったときに、前の動きが終わるまで待たせない)。
   * 送り出している操作 (次のメールへ移るなど) は、その場で行う。
   */
  const interrupt = () => {
    if (!settleTimer.current) return;
    clearTimeout(settleTimer.current);
    settleTimer.current = null;
    const pending = leaving.current;
    leaving.current = null;
    entering.current = null;
    enterAnimation.current?.cancel();
    enterAnimation.current = null;
    setShown(null);
    if (pending && latest.current.peeks?.[pending]) {
      // 隣のメールを並べているときは、送り出した位置のまま移る (移った先で元の位置に戻す)。
      const content = contentRef.current;
      if (content) content.style.transition = "";
      enter(pending);
      return;
    }
    place(0, false);
    if (pending) latest.current[pending]?.run();
  };

  /** 指の位置に合わせてずらす量。行うことが無い向きへは、少しだけ動かす。 */
  const offsetFor = (delta: number, limit: number) => {
    const side = delta < 0 ? latest.current.left : latest.current.right;
    if (!side) return delta * RESIST;
    return Math.min(limit, Math.max(-limit, delta));
  };

  // 別のメールへ移ったら、ずらした位置を戻す。スワイプで移ったときは、反対側から入ってくる。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 表示中のメールが変わったときだけ行う
  useLayoutEffect(() => {
    // 押している途中の指の動きは、ここでは止めない (続けて払ったときに、次のメールへ
    // 移ったあとも同じ動きのままスワイプできるように)。
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
    leaving.current = null;
    const from = entering.current;
    entering.current = null;
    enterAnimation.current?.cancel();
    enterAnimation.current = null;
    place(0, false);
    setShown(null);
    const content = contentRef.current;
    // 隣のメールを並べて移ったときは、それがそのまま今の位置にあるので、入ってくる動きは要らない。
    const landed = landing !== null && landing.from !== resetKey;
    if (!landed) setLanding(null);
    if (from && content && !landed && !motionOff()) {
      enterAnimation.current = content.animate(
        [
          {
            transform: `translateX(${from === "left" ? 48 : -48}px)`,
            opacity: 0.4,
          },
          { transform: "translateX(0)", opacity: 1 },
        ],
        { duration: SETTLE_MS, easing: "ease-out" },
      );
    }
  }, [resetKey]);

  // 開いてから少し経ったら、隣のメールの表示を用意する (続けて移っている間は用意しない)。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 表示中のメールが変わったときだけ行う
  useEffect(() => {
    if (!peeks) return;
    const timer = setTimeout(preparePeeks, PEEK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [resetKey, peeks === undefined]);

  // 移った先のメールの表示ができあがったら (本文の枠を見せられるようになったら)、
  // 上に重ねていた隣のメールの表示を外す。
  useEffect(() => {
    if (!landing || landing.from === resetKey) return;
    const started = performance.now();
    let frame = 0;
    const check = () => {
      const content = contentRef.current;
      if (
        !content ||
        !stillBuilding(content) ||
        performance.now() - started > LANDING_MAX_MS
      ) {
        setLanding(null);
        return;
      }
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [landing, resetKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 受け付けなくなったときだけ行う
  useEffect(() => {
    if (!disabled) return;
    gesture.current = null;
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
    place(0, false);
    setShown(null);
    setLanding(null);
  }, [disabled]);

  useEffect(
    () => () => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
      unfollow.current?.();
      const state = wheelState.current;
      if (state.endTimer) clearTimeout(state.endTimer);
    },
    [],
  );

  /** 押し始めた要素から外す登録 (押している間だけ、その要素でも動きを受け取る)。 */
  const unfollow = useRef<(() => void) | null>(null);
  /**
   * touch イベントは、押し始めた要素へ届き続ける。続けて払って次のメールへ移ると、
   * その要素が画面から外れることがあり (中身が入れ替わる)、外れた要素の動きは枠まで
   * 伝わらない。そのため、外れたあとの分は押し始めた要素で直接受け取る。
   */
  const follow = (target: EventTarget | null) => {
    unfollow.current?.();
    unfollow.current = null;
    const node = target as Node | null;
    if (!node || typeof node.addEventListener !== "function") return;
    const detached = () => !node.isConnected;
    const move = (event: Event) => {
      if (detached()) handlers.current.touchMove(event as TouchEvent);
    };
    const end = (event: Event) => {
      if (detached()) handlers.current.touchEnd(event as TouchEvent);
    };
    node.addEventListener("touchmove", move, { passive: false });
    node.addEventListener("touchend", end);
    node.addEventListener("touchcancel", end);
    unfollow.current = () => {
      node.removeEventListener("touchmove", move);
      node.removeEventListener("touchend", end);
      node.removeEventListener("touchcancel", end);
    };
  };

  /** トラックパッドの横の動きを 1 つ処理する。戻り値は記録用の判定の結果。 */
  const handleWheel = (event: WheelEvent): string => {
    const state = latest.current;
    const wheeling = wheelState.current;
    if (!state.wheel || state.disabled) return "off";
    if (event.ctrlKey || event.deltaMode !== 0) return "not-trackpad";
    // 標準のピンチで拡大している間の横の動きは、拡大した画面の見る場所を動かす。
    if (!wheeling.active && pinchZoomed()) return "zoomed";
    const finish = (): string => {
      if (wheeling.endTimer) clearTimeout(wheeling.endTimer);
      wheeling.endTimer = null;
      if (!wheeling.active) return "idle";
      wheeling.active = false;
      const offset = offsetRef.current;
      // 続く慣性は、次に払うまで捨てる (offset が負なら、動きは右向き = deltaX が正)。
      wheeling.inertia.block(
        wheeling.inertia.lastTime(),
        -Math.sign(offset),
        wheeling.lifted,
        settledHoldMs(wheeling.lifted),
      );
      const direction: Direction = offset < 0 ? "left" : "right";
      if (latest.current[direction] && shouldCommit(offset, width())) {
        commit(direction);
        return "commit";
      }
      settle();
      return "settle";
    };
    if (isFingerUp(event)) {
      if (wheeling.active) {
        wheeling.lifted = true;
        // 操作を行う位置まで来ていれば、続く慣性を待たずにここで決める (慣性の途中で次に
        // 払った動きを、次のスワイプとして受け付けられるように)。
        if (Math.abs(offsetRef.current) >= swipeThreshold(width())) {
          return finish();
        }
        return "finger-up";
      }
      // 慣性を捨てている間に、軽く払って離した (強い慣性の途中の軽い払いは、動きの強まりでは
      // 見つからない。createWheelInertia の fingerUp)。隣のメールへ移る。
      const sign = wheeling.inertia.fingerUp(eventTime(event));
      if (sign === 0) return "finger-up";
      const direction: Direction = sign > 0 ? "left" : "right";
      if (!state[direction]) return "finger-up";
      interrupt();
      commit(direction);
      return "lift-commit";
    }
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.5;
    let accepted = true;
    if (horizontal && event.deltaX !== 0) {
      const time = eventTime(event);
      wheeling.stream.add(time, event.deltaX);
      accepted = wheeling.inertia.accept({
        delta: event.deltaX,
        time,
        notch: false,
      });
    }
    if (!wheeling.active) {
      if (!horizontal || Math.abs(event.deltaX) < 2) return "small";
      // 操作の直後に続く慣性の分は、次の操作を始めない。新しく払い始めた動き
      // (途切れのあと、動きがはっきり強まった、向きが変わった) なら受け付ける。
      if (!accepted) {
        event.preventDefault();
        return "momentum";
      }
      // その向きに行うことが無ければ、ブラウザーの動作 (戻る / 進むなど) に任せる。
      if (!(event.deltaX > 0 ? state.left : state.right)) return "no-action";
      if (insideTextField(event.target)) return "text-field";
      if (
        insideSidewaysScroller(
          event.target,
          rootRef.current,
          event.deltaX > 0 ? "left" : "right",
        )
      ) {
        wheeling.scrolledAt = Date.now();
        return "scroller";
      }
      // 横のスクロールが端に着いたあとも続く動き (慣性) では、スワイプを始めない。
      if (Date.now() - wheeling.scrolledAt < WHEEL_SCROLL_GAP_MS) {
        wheeling.scrolledAt = Date.now();
        return "scroller-momentum";
      }
      // 前のスワイプの送り出しの途中なら、その場で移ってから始める。
      interrupt();
      preparePeeks();
      wheeling.active = true;
      wheeling.lifted = false;
      wheeling.stream.begin();
    }
    event.preventDefault();
    const rowWidth = width();
    const armedBefore = Math.abs(offsetRef.current) >= swipeThreshold(rowWidth);
    // 指を左へ動かすと deltaX は正。中身は指と同じ向きへ動かす。
    // 慣性で画面の外まで飛んでいかないよう、幅の 6 割までにする。
    const offset = offsetFor(offsetRef.current - event.deltaX, rowWidth * 0.6);
    // 行うことの無い向きへ戻ってきたら、そこで止める。
    const next = (offset < 0 ? state.left : state.right) === null ? 0 : offset;
    place(next, false);
    show(next, false);
    // 操作を行う位置を越えたあと、指を離して慣性に移った (速さが落ちた) ら、
    // 慣性が終わるのを待たずにそこで決める (反応を速くする)。
    if (armedBefore && wheeling.stream.slowedDown()) return finish();
    if (wheeling.endTimer) clearTimeout(wheeling.endTimer);
    wheeling.endTimer = setTimeout(finish, WHEEL_END_MS);
    return "move";
  };

  // 中で使う値や関数は、ref 経由で最新のものを読む。
  const handlers = useRef({
    touchStart: (_event: TouchEvent) => {},
    touchMove: (_event: TouchEvent) => {},
    touchEnd: (_event: TouchEvent) => {},
    wheel: (_event: WheelEvent) => {},
  });
  handlers.current = {
    touchStart: (event) => {
      const state = latest.current;
      const touch = event.touches[0];
      // 2 本指 (拡大など) は対象にしない。
      if (event.touches.length !== 1 || !touch) {
        if (gesture.current?.locked) settle();
        gesture.current = null;
        return;
      }
      if (state.disabled || (!state.left && !state.right)) return;
      // 標準のピンチで拡大している間の 1 本指の横の動きは、拡大した画面の見る場所を動かす。
      if (pinchZoomed()) return;
      // 位置は画面を基準に読む (iframe の中と外で同じになり、中身をずらしても変わらない)。
      const x = touch.screenX - window.screenX;
      if (x < EDGE_PX || x > window.innerWidth - EDGE_PX) return;
      // 左端から始めた動きは、サイドバー (ドロワー) を開く操作に任せる。
      if (startsDrawerOpen(x, window.innerWidth)) return;
      // 前のスワイプの送り出し・戻りの途中でも、待たせずに次の動きを受け付ける。
      interrupt();
      // 隣のメールの表示がまだ無ければ、横へ動かし始める前に用意する。
      preparePeeks();
      gesture.current = {
        id: touch.identifier,
        startX: touch.screenX,
        startY: touch.screenY,
        target: event.target,
        locked: false,
        lastX: touch.screenX,
        lastTime: event.timeStamp,
        velocity: 0,
      };
      follow(event.target);
    },
    touchMove: (event) => {
      const state = gesture.current;
      if (!state) return;
      const touch = Array.from(event.touches).find(
        (item) => item.identifier === state.id,
      );
      if (!touch || event.touches.length !== 1) {
        gesture.current = null;
        if (state.locked) settle();
        return;
      }
      const dx = touch.screenX - state.startX;
      const dy = touch.screenY - state.startY;
      if (!state.locked) {
        const axis = swipeAxis(dx, dy);
        if (axis === null) return;
        if (
          axis === "y" ||
          insideTextField(state.target) ||
          insideSidewaysScroller(
            state.target,
            rootRef.current,
            dx < 0 ? "left" : "right",
          ) ||
          // 文字を選んでいる途中は、選択の操作に任せる。
          hasSelection(state.target)
        ) {
          gesture.current = null;
          return;
        }
        state.locked = true;
        // 新しいメールが入ってくる動きの途中なら止めて、指に合わせて動かす。
        enterAnimation.current?.cancel();
        enterAnimation.current = null;
      }
      // 横のスワイプの間は、縦へスクロールさせない。
      if (event.cancelable) event.preventDefault();
      const elapsed = event.timeStamp - state.lastTime;
      if (elapsed > 0) {
        state.velocity = (touch.screenX - state.lastX) / elapsed;
        state.lastX = touch.screenX;
        state.lastTime = event.timeStamp;
      }
      const offset = offsetFor(dx, width());
      place(offset, false);
      show(offset, true);
    },
    touchEnd: (event) => {
      const state = gesture.current;
      if (!state) return;
      // ほかの指を離しただけなら続ける。
      if (
        Array.from(event.touches).some((item) => item.identifier === state.id)
      ) {
        return;
      }
      gesture.current = null;
      unfollow.current?.();
      unfollow.current = null;
      if (!state.locked) return;
      const offset = offsetRef.current;
      const velocity =
        event.timeStamp - state.lastTime > 100 ? 0 : state.velocity;
      const direction: Direction = offset < 0 ? "left" : "right";
      if (
        event.type === "touchend" &&
        offset !== 0 &&
        latest.current[direction] &&
        shouldCommit(offset, width(), velocity)
      ) {
        commit(direction);
      } else {
        settle();
      }
    },
    wheel: (event) => {
      let result = "ignored";
      try {
        result = handleWheel(event);
      } finally {
        logWheel({
          at: eventTime(event),
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          inFrame: (event.view ?? window) !== window,
          result,
        });
      }
    },
  };

  /** 枠そのものや、本文の iframe の中の文書に、指とトラックパッドの動きの処理を登録する。 */
  const bind = useCallback((surface: HTMLElement | Document) => {
    const start = (event: Event) =>
      handlers.current.touchStart(event as TouchEvent);
    const move = (event: Event) =>
      handlers.current.touchMove(event as TouchEvent);
    const end = (event: Event) =>
      handlers.current.touchEnd(event as TouchEvent);
    const onWheel = (event: Event) =>
      handlers.current.wheel(event as WheelEvent);
    surface.addEventListener("touchstart", start, { passive: true });
    // スクロールを止めるため、passive でない登録が要る。
    surface.addEventListener("touchmove", move, { passive: false });
    surface.addEventListener("touchend", end);
    surface.addEventListener("touchcancel", end);
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      surface.removeEventListener("touchstart", start);
      surface.removeEventListener("touchmove", move);
      surface.removeEventListener("touchend", end);
      surface.removeEventListener("touchcancel", end);
      surface.removeEventListener("wheel", onWheel);
    };
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    return root ? bind(root) : undefined;
  }, [bind]);

  const side = shown ? latest.current[shown.direction] : null;
  const Icon = side?.icon;
  /** 後ろに文言を出すか (隣のメールを並べている向きでは出さない)。 */
  const showLabel = shown !== null && !peeks?.[shown.direction];

  // 並べる隣のメール。移った直後の (上に重ねている) 表示は、同じ key のまま位置だけ変える。
  const panes = new Map<string, { node: ReactNode; position: string }>();
  if (peeks && peeksReady) {
    if (peeks.left) {
      panes.set(peeks.left.key, { node: peeks.left.node, position: "next" });
    }
    if (peeks.right) {
      panes.set(peeks.right.key, {
        node: peeks.right.node,
        position: "previous",
      });
    }
  }
  if (landing) {
    if (landing.from === resetKey) {
      // まだ送り出している途中。隣に並べた位置のまま。
      if (!panes.has(landing.peek.key)) {
        panes.set(landing.peek.key, {
          node: landing.peek.node,
          position: peeks?.left?.key === landing.peek.key ? "next" : "previous",
        });
      }
    } else {
      panes.set(landing.peek.key, {
        node: landing.peek.node,
        position: "landing",
      });
    }
  }
  peekOrder.current = [
    ...peekOrder.current.filter((key) => panes.has(key)),
    ...[...panes.keys()].filter((key) => !peekOrder.current.includes(key)),
  ];

  return (
    <SwipeSurfaceContext.Provider value={bind}>
      <div
        ref={rootRef}
        data-message-swipe=""
        data-swipe-direction={shown?.direction}
        data-swipe-armed={shown?.armed ? "" : undefined}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {showLabel && shown && side && Icon && (
          <div
            aria-hidden="true"
            // 中身を送り出している間に押されても、この表示 (消える) ではなく枠が受け取る。
            className={cn(
              "pointer-events-none absolute inset-0 flex items-center gap-2 px-5 font-medium text-sm transition-colors duration-150",
              shown.direction === "left" ? "justify-end" : "justify-start",
              shown.armed ? side.color : "bg-muted text-muted-foreground",
            )}
          >
            {shown.direction === "left" && <span>{side.label}</span>}
            <Icon
              className={cn(
                "size-5 shrink-0 transition-transform duration-150",
                shown.armed && "scale-125",
              )}
            />
            {shown.direction === "right" && <span>{side.label}</span>}
          </div>
        )}
        <div
          ref={contentRef}
          className="relative flex min-h-0 flex-1 flex-col bg-background"
        >
          {children}
          {peekOrder.current.map((key) => {
            const pane = panes.get(key);
            if (!pane) return null;
            return (
              <div
                key={key}
                data-swipe-peek={pane.position}
                aria-hidden="true"
                // 操作 (フォーカス・クリック・本文の中の検索) の対象にしない。
                inert
                className={cn(
                  "absolute inset-0 flex min-h-0 flex-col overflow-hidden bg-background",
                  pane.position === "landing" && "z-10",
                )}
                style={{
                  transform:
                    pane.position === "next"
                      ? "translateX(100%)"
                      : pane.position === "previous"
                        ? "translateX(-100%)"
                        : undefined,
                }}
              >
                <SwipeSurfaceContext.Provider value={null}>
                  {pane.node}
                </SwipeSurfaceContext.Provider>
              </div>
            );
          })}
        </div>
      </div>
    </SwipeSurfaceContext.Provider>
  );
}

/**
 * 今のメールの表示が、まだできあがっていないか (読み込み中の表示、または
 * 倍率と高さを決める前で隠している本文の枠がある)。隣のメールの表示の中は見ない。
 */
function stillBuilding(content: HTMLElement): boolean {
  for (const element of content.querySelectorAll<HTMLElement>(
    '[aria-busy="true"], iframe',
  )) {
    if (element.closest("[data-swipe-peek]")) continue;
    if (element instanceof HTMLIFrameElement) {
      if (element.style.visibility === "hidden") return true;
    } else return true;
  }
  return false;
}

/** 触れた場所の文書で、文字を選んでいるか。 */
function hasSelection(target: EventTarget | null): boolean {
  const doc = (target as Node | null)?.ownerDocument;
  const selection = doc?.getSelection?.();
  return selection != null && !selection.isCollapsed;
}
