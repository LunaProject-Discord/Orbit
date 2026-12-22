"use client";

import { useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { CalendarApp } from "@/components/calendar/calendar-app";
import { MailApp } from "@/components/mail/mail-app";
import {
  navigateApp,
  notifyNavigation,
  usePathnameStore,
} from "@/lib/app-navigation";
import { onOpenAppUpdateSettings } from "@/lib/app-update";
import { CALENDAR_PATH, isCalendarPath } from "@/lib/calendar/route";
import { onNativeComposeRequest } from "@/lib/default-apps";
import { CALENDAR_WINDOW_LABEL, desktopWindowLabel } from "@/lib/desktop/app";
import { startDesktopPresence } from "@/lib/desktop/presence";
import { onNotificationOpen } from "@/lib/notifications";
import { usePageBrand } from "@/lib/page-title";
import { buildRoute, canonicalAppUrl, emptyRoute } from "@/lib/route";
import {
  leaveSettings,
  openSettings,
  parseSettingsRoute,
  settingsBackground,
} from "@/lib/settings-route";

/**
 * 古い形の URL (メールが / の下にあった頃の /accounts/…、/?account=…、/settings/<カテゴリ>) を、
 * いまの形 (/mail/…、/settings/<分類>/<ページ>) に書き換える。"/" もメール (/mail) にする。
 * ブックマーク、古い版の通知、サービスワーカーが保存した画面から開いたときに通る。
 */
function rewriteLegacyLocation() {
  if (typeof window === "undefined") return;
  const canonical = canonicalAppUrl(
    `${window.location.pathname}${window.location.search}`,
  );
  if (canonical === null) return;
  window.history.replaceState(
    window.history.state,
    "",
    `${canonical}${window.location.hash}`,
  );
}

/**
 * Orbit の画面 (Next.js のページは "/" の 1 つだけ。パスはここで読み取る)。
 *
 *   /mail/*       メール
 *   /calendar/*   カレンダー
 *   /settings/*   設定のダイアログ (開いた元のアプリの画面の上に出す)
 *   /contacts/*   連絡先 (アプリはまだ無いので、メールを出す)
 *   /             メール (/mail へ書き換える)
 */
export default function Home() {
  const auth = useAuth();
  rewriteLegacyLocation();
  const pathname = usePathnameStore();
  const settings = parseSettingsRoute(pathname);
  // 設定を開いている間は、開いた元 (履歴に覚えておいた URL) のアプリを後ろに出す。
  // デスクトップ版のカレンダーのウィンドウは、カレンダー (とその上の設定) だけを出す。
  // メールの通知やアプリ専用の URL、更新の前の画面の復元などでメールの URL になっても、
  // メールはメールのウィンドウ (メイン) が受け持つので、ここではカレンダーへ戻す。
  const calendarWindow = desktopWindowLabel() === CALENDAR_WINDOW_LABEL;
  const background = settings ? settingsBackground() : pathname;
  const surface =
    calendarWindow || isCalendarPath(background.split("?")[0] ?? "")
      ? "calendar"
      : "mail";

  useEffect(() => {
    if (!calendarWindow || settings || isCalendarPath(pathname)) return;
    window.history.replaceState(null, "", CALENDAR_PATH);
    notifyNavigation();
  }, [calendarWindow, settings, pathname]);

  // トレイの「更新を確認」と、アプリ本体の更新の知らせの「詳細」で、設定の「バージョン情報」を開く。
  useEffect(
    () =>
      onOpenAppUpdateSettings(() =>
        openSettings({ group: "common", page: "about" }),
      ),
    [],
  );

  // カレンダーを出している間に新着メールの通知が押されたら、メールの画面へ移ってそのメールを開く
  // (メールの画面を出している間は、メールの画面が受け取る)。
  const signedIn = auth.status === "signed-in";
  // タブの題名とファビコンのアプリ (設定のダイアログでは、開いた元のアプリ)。
  usePageBrand(signedIn ? surface : null);
  // デスクトップ版を使っている間は、スマホへの通知を止められるように操作を知らせる。
  useEffect(() => (signedIn ? startDesktopPresence() : undefined), [signedIn]);
  useEffect(() => {
    // カレンダーのウィンドウはメールへ移らない (メールの通知はメールのウィンドウへ届く)。
    if (!signedIn || surface === "mail" || calendarWindow) return;
    return onNotificationOpen((messageId, place) => {
      const path = buildRoute({ ...emptyRoute, ...place, messageId });
      if (parseSettingsRoute(window.location.pathname)) leaveSettings(path);
      else navigateApp(path);
    });
  }, [signedIn, surface, calendarWindow]);

  // スマホでカレンダーを出している間に「メールを書いて」(mailto: のリンク、ウィジェットの作成ボタン) と
  // 頼まれたら、メールの画面へ移る (作成画面は、移った先のメールの画面が開く)。
  useEffect(() => {
    if (!signedIn || surface === "mail" || calendarWindow) return;
    return onNativeComposeRequest(() => {
      const path = buildRoute(emptyRoute);
      if (parseSettingsRoute(window.location.pathname)) leaveSettings(path);
      else navigateApp(path);
    });
  }, [signedIn, surface, calendarWindow]);

  // 未ログインの間は AuthGate がログイン画面へ移すので、ここには来ない。
  if (!signedIn) return null;
  return (
    <>
      {surface === "calendar" && (
        <CalendarApp key="calendar" user={auth.user} />
      )}
      {(surface === "mail" || settings) && (
        <MailApp
          // カレンダーの上の設定では、設定のダイアログだけを受け持つ。
          key={surface === "mail" ? "mail" : "settings"}
          user={auth.user}
          settings={settings}
          host={surface !== "mail"}
          initialUrl={
            settings
              ? calendarWindow &&
                !isCalendarPath(background.split("?")[0] ?? "")
                ? CALENDAR_PATH
                : background
              : undefined
          }
        />
      )}
    </>
  );
}
