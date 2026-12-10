"use client";

import { CircleCheckIcon, ExternalLinkIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { showNotice } from "@/components/mail/toasts";
import { Button } from "@/components/ui/button";
import {
  type DefaultAppStatus,
  defaultAppStatus,
  makeDefaultApp,
} from "@/lib/default-apps";

/** 既定のアプリにする方法ごとの説明。 */
const DESCRIPTIONS: Record<DefaultAppStatus["method"], string> = {
  settings:
    "Windows の「既定のアプリ」で Orbit を選ぶと、メールのリンク (mailto:) で Orbit の作成画面が、カレンダーのリンク (webcal:) で Orbit Calendar の購読が開きます。ボタンを押すと設定画面が開くので、MAILTO と WEBCAL の既定を Orbit にしてください。",
  prompt:
    "既定のメールアプリにすると、メールのリンク (mailto:) を開いたときに Orbit の作成画面が開きます。ボタンを押すと macOS の確認が出ます。",
  direct:
    "既定のアプリにすると、メールのリンク (mailto:) で Orbit の作成画面が、カレンダーのリンク (webcal:) で Orbit Calendar の購読が開きます。",
  chooser:
    "既定のメールアプリにすると、ほかのアプリのメールのリンクや「メールで送る」で Orbit Mail の作成画面が開きます。ボタンを押して出る一覧で Orbit Mail を選び、「常時」を押してください。",
};

const BUTTON_LABELS: Record<DefaultAppStatus["method"], string> = {
  settings: "既定のアプリの設定を開く",
  prompt: "既定のメールアプリにする",
  direct: "既定のアプリにする",
  chooser: "既定のメールアプリを選ぶ",
};

/**
 * 設定の「システム」に置く、Orbit を OS の既定のメール (・カレンダー) アプリにする所。
 * デスクトップ版と Android アプリだけで出す (lib/default-apps.ts の canBecomeDefaultApp)。
 */
export function DefaultAppSettings() {
  const [status, setStatus] = useState<DefaultAppStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setStatus(await defaultAppStatus());
    setLoaded(true);
  }, []);

  // OS の設定画面から戻ってきたら、選び直した結果を読み直す。
  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  if (!loaded) return null;
  if (status === null) {
    return (
      <p className="text-muted-foreground text-sm">
        このアプリの版では、既定のアプリを設定できません。アプリを最新の版に更新してください。
      </p>
    );
  }

  const run = async () => {
    setBusy(true);
    try {
      const ok = await makeDefaultApp();
      if (!ok) {
        showNotice(
          "既定のアプリの設定を開けませんでした。OS の設定から選んでください。",
        );
      }
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  const otherApp =
    status.method === "chooser" && status.mail === false
      ? status.currentMailApp
      : null;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-sm">
        {DESCRIPTIONS[status.method]}
      </p>
      <ul className="flex flex-col gap-1 text-sm">
        {status.mail !== null && (
          <StatusLine label="メール" isDefault={status.mail} />
        )}
        {status.calendar !== null && (
          <StatusLine
            label="カレンダー (webcal:)"
            isDefault={status.calendar}
          />
        )}
      </ul>
      {otherApp && (
        <p className="text-muted-foreground text-sm">
          いまは「{otherApp}」が既定のメールアプリです。先に「{otherApp}
          」のアプリ情報の「デフォルトで開く」で設定を消してから、もう一度選んでください。
        </p>
      )}
      {!(status.mail === true && status.calendar !== false) && (
        <div>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void run()}
          >
            <ExternalLinkIcon />
            {otherApp && status.canOpenCurrentAppSettings
              ? `「${otherApp}」の設定を開く`
              : BUTTON_LABELS[status.method]}
          </Button>
        </div>
      )}
    </div>
  );
}

function StatusLine({
  label,
  isDefault,
}: {
  label: string;
  isDefault: boolean;
}) {
  return (
    <li className="flex items-center gap-2">
      {isDefault ? (
        <CircleCheckIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <span className="size-4 rounded-full border" aria-hidden />
      )}
      <span>
        {label}:{" "}
        {isDefault ? "Orbit が既定です" : "Orbit は既定になっていません"}
      </span>
    </li>
  );
}
