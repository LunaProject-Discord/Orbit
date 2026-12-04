"use client";

/**
 * 設定の「バージョン情報」。アプリと画面の版、接続先のサーバーの版と更新の方針、
 * 画面とアプリ本体の自動更新の状態を出す (docs/app-update.md、docs/updates.md)。
 */

import { cn } from "cn";
import {
  CircleAlertIcon,
  CircleArrowUpIcon,
  CircleCheckIcon,
  DownloadIcon,
  type LucideIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { OrbitLogo } from "@/components/brand/orbit-logo";
import { showNotice } from "@/components/mail/toasts";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  type AppUpdateState,
  applyAppUpdate,
  checkForAppUpdate,
  installDesktopUpdateNow,
  refreshServerInfo,
  type UpdateStatus,
  useAppUpdate,
} from "@/lib/app-update";
import {
  type AppUpdateMode,
  type DesktopBodyStatus,
  downloadPercent,
  type ServerInfo,
} from "@/lib/app-update/body";
import { BUILD_VERSION, formatBuildVersion } from "@/lib/app-update/manifest";
import {
  backLogEnabled,
  backLogText,
  clearBackLog,
  useBackLogCount,
} from "@/lib/back-log";
import { isDesktopApp } from "@/lib/desktop/app";
import { isNativeApp } from "@/lib/native/app";
import { apiUrl } from "@/lib/server-url";

/** サーバーの更新の方針を、1 行の説明にする。 */
export function policyText(info: ServerInfo): string {
  const { channel, pinnedVersion, serverAutoUpdate, appUpdate } = info.updates;
  const follow = pinnedVersion
    ? `v${pinnedVersion} に固定`
    : channel === "edge"
      ? "開発版 (main の最新) を追う"
      : channel === "beta"
        ? "試験版 (beta) も含めて最新を追う"
        : "正式版の最新を追う";
  const server = serverAutoUpdate
    ? "サーバーは自動で更新"
    : "サーバーは手動で更新";
  const app =
    appUpdate === "auto"
      ? "アプリ本体は自動で更新"
      : appUpdate === "notify"
        ? "アプリ本体は更新を知らせるだけ"
        : "アプリ本体は配らない";
  return `${follow}、${server}、${app}`;
}

function appKind(): string {
  if (isDesktopApp()) return "デスクトップ版";
  if (isNativeApp()) return "スマホアプリ";
  return "Web 版";
}

function Row(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
      <dt className="w-28 shrink-0 text-muted-foreground text-sm">
        {props.label}
      </dt>
      <dd className="min-w-0 break-words text-sm">{props.children}</dd>
    </div>
  );
}

function statusText(status: UpdateStatus): {
  text: string;
  tone: "muted" | "ok" | "error";
} {
  switch (status.kind) {
    case "idle":
      return { text: "まだ確認していません。", tone: "muted" };
    case "checking":
      return { text: "確認しています…", tone: "muted" };
    case "up-to-date":
      return { text: "最新の画面です。", tone: "ok" };
    case "downloading":
      return {
        text: `新しい画面 (${formatBuildVersion(status.version)}) を取得しています…${status.progress === null ? "" : ` ${status.progress}%`}`,
        tone: "muted",
      };
    case "ready":
      return {
        text: `新しい画面 (${formatBuildVersion(status.version)}) を用意しました。次に起動したときに切り替わります。`,
        tone: "ok",
      };
    case "native-required":
      return {
        text: `新しい画面 (${formatBuildVersion(status.version)}) を使うには、アプリ本体の更新が必要です。`,
        tone: "error",
      };
    case "disabled":
      return {
        text: "このビルドでは、画面の自動更新は無効です。",
        tone: "muted",
      };
    case "error":
      return {
        text: `確認できませんでした (${status.message})`,
        tone: "error",
      };
  }
}

/**
 * 状態の 1 行。アイコンは 1 行目の文字の高さ (text-sm の行の高さ h-5) の中で縦の中央に置く。
 * アイコンが無いときも同じ幅を空けて、文字の左端を変えない。
 */
function StatusLine(props: {
  tone: "muted" | "ok" | "error";
  icon: LucideIcon | null;
  spin?: boolean;
  children: React.ReactNode;
}) {
  const Icon = props.icon;
  return (
    <output
      className={cn(
        "flex min-w-0 flex-1 basis-48 items-start gap-2 text-sm",
        props.tone === "error" && "text-destructive",
        props.tone === "muted" && "text-muted-foreground",
      )}
    >
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">
        {props.spin ? (
          <Spinner className="size-4" />
        ) : (
          Icon && <Icon className="size-4" />
        )}
      </span>
      <span className="min-w-0">{props.children}</span>
    </output>
  );
}

/** 取得の進み具合のバー (状態の文の下に出す)。value は 0〜100。 */
function ProgressBar({ value }: { value: number }) {
  return (
    <span
      role="progressbar"
      aria-label="取得の進み具合"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className="mt-1.5 block h-1 w-48 max-w-full overflow-hidden rounded-full bg-muted"
    >
      <span
        className="block h-full rounded-full bg-primary transition-[width]"
        style={{ width: `${value}%` }}
      />
    </span>
  );
}

export function AboutSettings() {
  const update = useAppUpdate();
  const { native, server } = update;
  const serverUrl = apiUrl();
  useEffect(() => {
    void refreshServerInfo();
  }, []);
  const builtAt = formatBuildVersion(BUILD_VERSION);

  return (
    <>
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <OrbitLogo className="h-8 w-auto" product="orbit" />
        </div>
        <p className="text-muted-foreground text-sm">by Luna Project</p>
        <dl className="flex flex-col divide-y rounded-lg border px-3">
          <Row label="アプリ">
            {appKind()}
            {native && ` ${native.nativeVersion}`}
          </Row>
          <Row label="画面">
            {builtAt ? `${builtAt} にビルド` : "開発版"}
            {BUILD_VERSION && (
              <span className="ml-2 text-muted-foreground text-xs">
                ({BUILD_VERSION})
              </span>
            )}
            {native && (
              <span className="block text-muted-foreground text-xs">
                {native.running
                  ? "サーバーから取得した画面を使っています"
                  : "アプリに同梱の画面を使っています"}
              </span>
            )}
          </Row>
          <Row label="接続先">
            {serverUrl}
            {server && (
              <span className="ml-2 text-muted-foreground text-xs">
                (v{server.version})
              </span>
            )}
          </Row>
          {server && <Row label="更新の方針">{policyText(server)}</Row>}
        </dl>
        {update.compatibility !== "ok" && (
          <div className="rounded-lg border px-3 py-2.5">
            <StatusLine tone="error" icon={CircleAlertIcon}>
              {update.compatibility === "client-too-old"
                ? "このアプリは接続先のサーバーより古いため、正しく動かないことがあります。アプリを更新してください。"
                : "接続先のサーバーがこのアプリより古いため、正しく動かないことがあります。サーバーの管理者に更新を依頼してください。"}
            </StatusLine>
          </div>
        )}
      </section>

      <UpdateSection update={update} />

      {isNativeApp() && backLogEnabled() && <BackLogSection />}
    </>
  );
}

/** アプリ本体の更新の 1 行と、出すボタン。 */
export type BodyUpdateView = {
  text: string;
  tone: "muted" | "ok" | "error";
  /** 確認・取得・入れ替えの途中 (回る印を出し、ボタンを押せなくする)。 */
  working: boolean;
  /** 取得の進み具合 (0〜100)。取得中で、全体の大きさが分かるときだけ。 */
  progress: number | null;
  /** 「更新を確認」を出すか。 */
  canCheck: boolean;
  /** 入れる・再起動するボタン。 */
  install: "update-restart" | "install-now" | "restart" | null;
};

/** デスクトップ版の本体の更新の状態を、画面に出す形にする。 */
export function bodyUpdateView(
  status: DesktopBodyStatus,
  mode: AppUpdateMode | null,
): BodyUpdateView {
  const base = {
    working: false,
    progress: null,
    canCheck: true,
    install: null,
  } satisfies Partial<BodyUpdateView>;
  if (!status.configured) {
    return {
      ...base,
      canCheck: false,
      text: "このビルドでは、アプリ本体の自動更新は無効です。",
      tone: "muted",
    };
  }
  if (mode === "off") {
    return {
      ...base,
      canCheck: false,
      text: "接続先のサーバーの設定で、アプリ本体の自動更新は止められています。",
      tone: "muted",
    };
  }
  const phase = status.phase ?? { kind: "idle" };
  switch (phase.kind) {
    case "checking":
      return {
        ...base,
        working: true,
        text: "確認しています…",
        tone: "muted",
      };
    case "downloading": {
      const percent = downloadPercent(phase);
      return {
        ...base,
        working: true,
        progress: percent,
        text: `v${phase.version} を取得しています…${percent === null ? "" : ` ${percent}%`}`,
        tone: "muted",
      };
    }
    case "installing":
      return {
        ...base,
        working: true,
        text: `v${phase.version} を入れています…`,
        tone: "muted",
      };
    case "available":
      return {
        ...base,
        install: "update-restart",
        text: `新しいバージョン v${phase.version} があります (現在は v${status.version})。`,
        tone: "ok",
      };
  }
  if (status.pending) {
    return {
      ...base,
      install: "install-now",
      text: `v${status.pending} を用意しました。アプリを終了するときに入れ替わります。`,
      tone: "ok",
    };
  }
  if (status.installed) {
    return {
      ...base,
      install: "restart",
      text: `v${status.installed} を入れました。次に起動したときに切り替わります。`,
      tone: "ok",
    };
  }
  switch (phase.kind) {
    case "error":
      return { ...base, text: phase.message, tone: "error" };
    case "up-to-date":
      return {
        ...base,
        text: `最新のバージョンです (v${status.version})。`,
        tone: "ok",
      };
    default:
      return {
        ...base,
        text:
          mode === "auto"
            ? "接続先のサーバーに新しい版があれば、自動で取得して入れ替えます。"
            : "接続先のサーバーに新しい版があれば、お知らせします。",
        tone: "muted",
      };
  }
}

/**
 * 更新を入れて切り替えるボタンの文言。アプリ本体の更新と画面の更新、設定と画面の下の知らせで
 * 同じにする (どれも押すとアプリが再起動する。スマホアプリの画面の更新は読み込み直す)。
 */
export const UPDATE_RESTART_LABEL = "更新して再起動";

/** 画面の下に出す更新の知らせ。kind は押したときに入れる更新。 */
export type UpdateNotice = {
  kind: "body" | "screen";
  /** 同じ知らせを何度も出さないための鍵 (更新の種類と版)。 */
  key: string;
  title: string;
};

/**
 * いま入れられる更新があれば、その知らせを返す。アプリ本体の更新を優先する
 * (本体を入れ替えると、同梱の新しい画面に切り替わるため)。
 */
export function updateNotice(state: AppUpdateState): UpdateNotice | null {
  const { body, server, status } = state;
  if (body.kind === "desktop") {
    const view = bodyUpdateView(body.status, server?.updates.appUpdate ?? null);
    const phase = body.status.phase;
    const version =
      phase?.kind === "available"
        ? phase.version
        : (body.status.pending ?? body.status.installed);
    if (view.install && version) {
      return {
        kind: "body",
        key: `body:${version}`,
        title: `Orbit v${version} があります`,
      };
    }
  }
  if (status.kind === "ready") {
    const built = formatBuildVersion(status.version);
    return {
      kind: "screen",
      key: `screen:${status.version}`,
      title: built
        ? `新しい画面 (${built}) があります`
        : "新しい画面があります",
    };
  }
  return null;
}

/** 押すと入れる更新。アプリ本体を優先する (本体を入れ替えると、同梱の新しい画面に切り替わるため)。 */
export function installTarget(state: AppUpdateState): "body" | "screen" | null {
  return updateNotice(state)?.kind ?? null;
}

/**
 * 入れられる更新をまとめて入れて再起動する。本体の更新があれば本体を入れる (取得済みの画面は
 * 使わず、新しい本体に同梱の画面で起動し、サーバーにさらに新しい画面があれば次の確認で取得する)。
 * 本体の更新が無ければ、取得済みの画面に切り替える。
 */
export async function installUpdates(state: AppUpdateState): Promise<void> {
  const target = installTarget(state);
  if (target === "body") await installDesktopUpdateNow();
  else if (target === "screen") await applyAppUpdate();
}

/** アプリ本体と画面の更新をまとめて確かめる。 */
async function checkUpdates(): Promise<void> {
  await Promise.all([refreshServerInfo(true), checkForAppUpdate()]);
}

/** 状態の 1 行の上に置く見出し (アプリ本体 / 画面)。文字の左端を状態の文に合わせる。 */
function UpdateRow(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5">
      <span className="pl-6 text-muted-foreground text-xs">{props.label}</span>
      {/* StatusLine は横並びの中で使う前提 (basis-48) なので、横並びの箱に入れる。 */}
      <div className="flex">{props.children}</div>
    </div>
  );
}

/**
 * 更新。アプリ本体 (デスクトップ版だけ) と画面の状態を並べ、ボタンは 1 組にする。
 * 「更新を確認」は両方を確かめ、「更新して再起動」は入れられる更新をまとめて入れる。
 * 確認中・取得中・入れ替え待ちなどの状態は、OS のダイアログではなくここに出す。
 * スマホアプリの本体はアプリストアで更新するので出さない。
 */
function UpdateSection({ update }: { update: AppUpdateState }) {
  const [busy, setBusy] = useState(false);
  const { body, server, native, nativeTooOld, status } = update;
  const inApp = isDesktopApp() || isNativeApp();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      showNotice(
        error instanceof Error ? error.message : "更新できませんでした。",
      );
    } finally {
      setBusy(false);
    }
  }

  const bodyView =
    body.kind === "desktop"
      ? bodyUpdateView(body.status, server?.updates.appUpdate ?? null)
      : null;
  const screen = statusText(status);
  const screenWorking =
    status.kind === "checking" || status.kind === "downloading";
  const showScreen = inApp && native !== null;
  const working = busy || screenWorking || (bodyView?.working ?? false);
  const canCheck =
    (bodyView?.canCheck ?? false) ||
    (showScreen && !nativeTooOld && status.kind !== "disabled");
  const target = installTarget(update);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold text-base">更新</h3>
        <p className="text-muted-foreground text-sm">
          {!inApp
            ? "Web 版は、開くたびにサーバーの新しい画面を自動で読み込みます。"
            : bodyView
              ? "アプリ本体は接続先のサーバーが配る版に、画面はサーバーに配置された新しい版に更新します。サーバーの版が固定されていれば、アプリもその版に揃います。画面は署名を確認してから使うので、改ざんされた画面は使いません。「更新して再起動」を押すと、入れられる更新をまとめて入れます。"
              : "サーバーに新しい画面が配置されると、裏で取得して、次に起動したときに切り替えます。署名を確認してから使うので、改ざんされた画面は使いません。アプリ本体の機能が変わったときは、アプリの更新が必要です。"}
        </p>
      </div>
      {(bodyView || showScreen) && (
        <div className="flex flex-col divide-y rounded-lg border px-3">
          {bodyView && (
            <UpdateRow label="アプリ本体">
              <StatusLine
                tone={bodyView.tone}
                icon={
                  bodyView.working
                    ? null
                    : bodyView.install
                      ? CircleArrowUpIcon
                      : bodyView.tone === "error"
                        ? CircleAlertIcon
                        : bodyView.tone === "ok"
                          ? CircleCheckIcon
                          : null
                }
                spin={bodyView.working}
              >
                {bodyView.text}
                {bodyView.progress !== null && (
                  <ProgressBar value={bodyView.progress} />
                )}
              </StatusLine>
            </UpdateRow>
          )}
          {showScreen && (
            <UpdateRow label="画面">
              {nativeTooOld ? (
                <StatusLine tone="error" icon={CircleAlertIcon}>
                  アプリ本体が古いため、画面の更新を確認できません。アプリを更新してください。
                </StatusLine>
              ) : (
                <StatusLine
                  tone={screen.tone}
                  icon={
                    screenWorking
                      ? null
                      : status.kind === "ready"
                        ? CircleArrowUpIcon
                        : screen.tone === "error"
                          ? CircleAlertIcon
                          : screen.tone === "ok"
                            ? CircleCheckIcon
                            : null
                  }
                  spin={screenWorking}
                >
                  {screen.text}
                  {status.kind === "downloading" &&
                    status.progress !== null && (
                      <ProgressBar value={status.progress} />
                    )}
                </StatusLine>
              )}
            </UpdateRow>
          )}
          {(canCheck || target) && (
            <div className="flex flex-wrap justify-end gap-2 py-2.5">
              {canCheck && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={working}
                  onClick={() => void run(checkUpdates)}
                >
                  <RefreshCwIcon />
                  更新を確認
                </Button>
              )}
              {target && (
                <Button
                  size="sm"
                  disabled={working}
                  onClick={() => void run(() => installUpdates(update))}
                >
                  <DownloadIcon />
                  {UPDATE_RESTART_LABEL}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * 戻るボタンの記録 (lib/back-log.ts)。戻るボタンが効かないことがある原因を調べるため、
 * 押したときの状態をコピーして送ってもらう。
 */
function BackLogSection() {
  const count = useBackLogCount();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(backLogText());
      showNotice(`${count} 件の記録をコピーしました。`, "info");
    } catch {
      showNotice("記録をコピーできませんでした。");
    }
  };
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold text-base">戻るボタンの記録</h3>
        <p className="text-muted-foreground text-sm">
          戻るボタンが効かないことがある原因を調べるためのものです。効かなかったあとにここを開いて「コピー」を押し、内容を送ってください。最新の
          300
          件だけをこの端末に残し、ほかへは送りません。アプリを閉じると消えます。
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border px-3 py-2.5">
        <span className="text-muted-foreground text-sm tabular-nums">
          {count} 件
        </span>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={count === 0}
            onClick={() => void copy()}
          >
            コピー
          </Button>
          <Button variant="ghost" size="sm" onClick={clearBackLog}>
            消去
          </Button>
        </div>
      </div>
    </section>
  );
}
