import {
  isNativeApp,
  loadAppShell,
  type WidgetCalendar,
} from "@/lib/native/app";

/** 最後に伝えた内容。同じ内容は伝え直さない。 */
let published: string | null = null;

/**
 * ホーム画面の「予定」のウィジェット (Android) に、この端末でのカレンダーの表示 / 非表示と色を伝える。
 * 表示の状態は端末ごとに覚えていて (lib/calendar/visibility.ts) サーバーは知らないので、
 * 伝えないと、隠したカレンダーの予定もウィジェットに出る。
 */
export async function publishWidgetCalendars(
  calendars: WidgetCalendar[],
): Promise<void> {
  if (!isNativeApp()) return;
  const next = JSON.stringify(calendars);
  if (next === published) return;
  published = next;
  try {
    const { AppShell } = await loadAppShell();
    await AppShell.setWidgetCalendars({ calendars });
  } catch {
    // 古いアプリ本体にはウィジェットが無い。
    published = null;
  }
}

/** 次に必ず伝え直す (ログアウトすると、端末側の控えは消える)。 */
export function forgetWidgetCalendars(): void {
  published = null;
}
