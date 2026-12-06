"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import {
  UPDATE_RESTART_LABEL,
  updateNotice,
} from "@/components/mail/about-settings";
import { showNotice } from "@/components/mail/toasts";
import { usePathnameStore } from "@/lib/app-navigation";
import {
  applyAppUpdate,
  installDesktopUpdateNow,
  openAppUpdateSettings,
  startAppUpdates,
  useAppUpdate,
} from "@/lib/app-update";
import { parseSettingsRoute } from "@/lib/settings-route";

const UPDATE_TOAST = "app-update";

/**
 * アプリ (デスクトップ版、スマホアプリ) の画面の自動更新を始める。ブラウザーでは何もしない。
 * 画面が描けたところで「問題なく起動した」とアプリ側へ伝えるので、レイアウトの最後に置く。
 * アプリ本体の新しい版、または画面の新しい版が入れられるようになったら、OS のダイアログではなく
 * 画面の下の知らせで尋ねる。知らせの形とボタンは本体と画面で同じにする。
 */
export function AppUpdateBoot() {
  useEffect(() => startAppUpdates(), []);
  useUpdateNotice();
  return null;
}

function useUpdateNotice() {
  const update = updateNotice(useAppUpdate());
  // 設定の表示中は知らせない。更新の状態とボタンは設定の「バージョン情報」にある。
  const inSettings = parseSettingsRoute(usePathnameStore()) !== null;
  const notice = inSettings ? null : update;
  const key = notice?.key ?? null;
  /** 知らせた更新。閉じたあとに同じ版で何度も出さない (次に起動するまで)。 */
  const shown = useRef<string | null>(null);
  const latest = useRef(notice);
  latest.current = notice;

  useEffect(() => {
    const current = latest.current;
    if (!key || !current) {
      toast.dismiss(UPDATE_TOAST);
      // 設定を閉じたあとに、まだ入れていない更新をもう一度知らせる。
      shown.current = null;
      return;
    }
    if (shown.current === key) return;
    shown.current = key;
    toast.info(current.title, {
      id: UPDATE_TOAST,
      description: "更新すると、アプリが再起動します。",
      duration: Number.POSITIVE_INFINITY,
      closeButton: true,
      action: {
        label: UPDATE_RESTART_LABEL,
        onClick: () => {
          // 進み具合は設定の「バージョン情報」に出す。
          openAppUpdateSettings();
          const install =
            current.kind === "body" ? installDesktopUpdateNow : applyAppUpdate;
          install().catch((error: unknown) => {
            showNotice(
              error instanceof Error ? error.message : "更新できませんでした。",
            );
          });
        },
      },
      cancel: {
        label: "詳細",
        onClick: openAppUpdateSettings,
      },
    });
  }, [key]);
}
