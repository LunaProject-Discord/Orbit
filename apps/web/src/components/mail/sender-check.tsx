"use client";

import { brandOfficialDomains } from "@orbit/core/sender-brands";
import { cn } from "cn";
import {
  Building2Icon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  ShieldIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Fragment } from "react";
import { Hint } from "@/components/hint";
import {
  type Address,
  type AuthMethodResult,
  type AuthResults,
  isInternalSender,
  isVerifiedSender,
  type SenderCheck,
  type SenderWarning,
} from "@/lib/api";
import { useBimiVerified } from "@/lib/sender-icon";

/** 注意の見出し。 */
const WARNING_TITLES: Record<SenderWarning, string> = {
  dmarc_fail: "なりすましの可能性があります",
  auth_fail: "送信元を確認できませんでした",
  no_auth: "送信元の認証がありません",
  name_mismatch: "差出人の名前とアドレスが一致しません",
};

/** 一覧などで、注意の印に添える説明 (いちばん重いもの)。 */
export function senderWarningLabel(
  check: SenderCheck | null | undefined,
): string | null {
  const first = (
    ["dmarc_fail", "name_mismatch", "auth_fail", "no_auth"] as const
  ).find((warning) => check?.warnings.includes(warning));
  return first ? WARNING_TITLES[first] : null;
}

function domainOf(address: Address | undefined): string {
  const value = address?.address ?? "";
  return value.slice(value.lastIndexOf("@") + 1).toLowerCase();
}

/**
 * 名前の食い違い (name_mismatch) で、表示名が名乗っている相手。
 * 会社やサービスの名前なら、画面にある表示名をそのまま見せ、判定に使った会社の名前が
 * 表示名と違うとき (「e-Tax」→ 国税庁) だけ添える。
 */
function claimedParty(
  check: SenderCheck,
  from: Address | undefined,
): {
  /** 説明の主語 (「名前は「e－Tax」(国税庁) ですが」の「e－Tax」(国税庁) の部分)。 */
  shown: string;
  /** 「〜のものではありません」の〜。 */
  owner: string;
  /** 会社やサービスの公式のドメイン。表示名の中のドメインやアドレスなら null。 */
  official: string[] | null;
} {
  const claimed = check.claimed ?? "";
  // 判定したときの公式のドメインが結果にあればそれを使う (一覧はサーバーが更新するので、
  // アプリに組み込んだ一覧には無い名前のことがある)。古い結果は組み込みの一覧から探す。
  const official = check.claimedDomains?.length
    ? check.claimedDomains
    : brandOfficialDomains(claimed);
  if (!official) {
    return { shown: `「${claimed}」`, owner: claimed, official: null };
  }
  const name = from?.name?.trim() ?? "";
  const normalize = (value: string) => value.normalize("NFKC").toLowerCase();
  if (!name || normalize(name).includes(normalize(claimed))) {
    return { shown: `「${name || claimed}」`, owner: claimed, official };
  }
  // 括弧で終わるときは、続く「ですが」との間を空ける。
  return { shown: `「${name}」(${claimed}) `, owner: claimed, official };
}

function officialDomainsText(official: string[]): string {
  return official.length > 1 ? `${official[0]} など` : (official[0] ?? "");
}

function warningText(
  warning: SenderWarning,
  check: SenderCheck,
  from: Address | undefined,
): string {
  const domain = domainOf(from);
  switch (warning) {
    case "dmarc_fail":
      return `差出人のドメイン (${domain}) が認めていない送り方で届いています (DMARC に不合格)。リンクや添付ファイルを開く前に、送り主を確かめてください。`;
    case "auth_fail":
      return `差出人のドメイン (${domain}) からの送信であることを確認できませんでした (SPF に不合格で、DKIM の署名もありません)。`;
    case "no_auth":
      return `差出人のドメイン (${domain}) から送られたことを示す認証 (DMARC・SPF・DKIM) がありません。差出人は自由に書き換えられるので、本物の連絡かどうか注意してください。`;
    case "name_mismatch": {
      const party = claimedParty(check, from);
      if (party.official) {
        return `名前は${party.shown}ですが、アドレスのドメイン (${domain}) は${party.owner}のもの (${officialDomainsText(party.official)}) ではありません。${party.owner}を装ったメールの可能性があります。リンクや添付ファイルを開く前に、本物の連絡かどうか確かめてください。`;
      }
      return `名前に${party.shown}とありますが、実際のアドレスは別のドメイン (${domain}) です。本物の連絡かどうか確かめてください。`;
    }
  }
}

/** 重い注意 (認証の不合格・名前の食い違い) があるか。赤で出す。認証なしだけなら黄色。 */
export function severeWarning(check: SenderCheck | null | undefined): boolean {
  return (check?.warnings ?? []).some((warning) => warning !== "no_auth");
}

/**
 * メール一覧などで差出人の横に出す、注意の印。注意 (不合格・認証なし・名前の食い違い) が
 * 無ければ何も出さない。認証に合格しただけでは印を出さない (似せたドメインでも合格するため)。
 */
export function SenderWarningMark({
  check,
  className,
  srOnly = false,
}: {
  check: SenderCheck | null | undefined;
  className?: string;
  /** 読み上げだけにする (アイコンの右下に同じ印を重ねて出しているとき)。 */
  srOnly?: boolean;
}) {
  const label = senderWarningLabel(check);
  if (!label) return null;
  if (srOnly) return <span className="sr-only">{label}</span>;
  return (
    <Hint label={label}>
      <span role="img" aria-label={label} className="flex shrink-0">
        <TriangleAlertIcon
          className={cn(
            "size-3.5",
            severeWarning(check)
              ? "text-destructive"
              : "text-amber-600 dark:text-amber-400",
            className,
          )}
          aria-hidden="true"
        />
      </span>
    </Hint>
  );
}

/** 開いたメールの本文の上に出す、なりすましなどの注意の帯。 */
export function SenderWarningBanner({
  check,
  from,
}: {
  check: SenderCheck | null | undefined;
  from: Address | undefined;
}) {
  if (!check || check.warnings.length === 0) return null;
  const severe = severeWarning(check);
  return (
    <div
      role="alert"
      data-slot="sender-warning"
      className={cn(
        "flex shrink-0 gap-3 border-b px-4 py-2.5 sm:px-6",
        severe ? "bg-destructive/10" : "bg-amber-500/10",
      )}
    >
      <ShieldAlertIcon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          severe ? "text-destructive" : "text-amber-600 dark:text-amber-400",
        )}
        aria-hidden="true"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        {check.warnings.map((warning) => (
          <p key={warning} className="min-w-0 break-words">
            <span className="font-medium">{WARNING_TITLES[warning]}</span>
            <span className="text-muted-foreground">
              {" "}
              {warningText(warning, check, from)}
            </span>
          </p>
        ))}
      </div>
    </div>
  );
}

const RESULT_LABELS: Record<string, string> = {
  pass: "合格",
  fail: "不合格",
  softfail: "不合格 (弱)",
  hardfail: "不合格",
  neutral: "判定なし",
  none: "なし",
  temperror: "一時的なエラー",
  permerror: "設定の誤り",
  policy: "ポリシーにより保留",
  bestguesspass: "推定で合格",
};

function resultLabel(result: AuthMethodResult): string {
  const label = RESULT_LABELS[result.result] ?? result.result;
  return result.domain ? `${label} (${result.domain})` : label;
}

function resultTone(result: string): string {
  if (result === "pass") return "text-emerald-600 dark:text-emerald-400";
  if (result === "fail" || result === "softfail" || result === "hardfail")
    return "text-destructive";
  return "text-muted-foreground";
}

const BIMI_LABEL = "送信元を確認済み (ロゴの証明書 BIMI で確認)";

/**
 * 差出人の名前の横に出す、送信元を確認できた印。ロゴの証明書 (BIMI の VMC・CMC) で
 * 確かめられた送信元だけに出す。DMARC などに合格しただけでは出さない
 * (似せたドメインや、業者が自分で取ったドメインでも合格するため)。
 */
export function VerifiedSenderMark({
  address,
  check,
  iconShown,
}: {
  address: Address | undefined;
  check: SenderCheck | null | undefined;
  /** 同じ差出人のアイコンを出しているか (出していれば、その取得結果を使う)。 */
  iconShown: boolean;
}) {
  const verified = useBimiVerified(address?.address, check, iconShown);
  if (!verified) return null;
  return (
    <Hint label={BIMI_LABEL}>
      <span role="img" aria-label={BIMI_LABEL} className="flex shrink-0">
        <ShieldCheckIcon
          className="size-4 text-emerald-600 dark:text-emerald-400"
          aria-hidden="true"
        />
      </span>
    </Hint>
  );
}

/**
 * メールの詳細の表に出す「送信元の確認」の行。
 * つなぎ先のサーバーが付けた結果 (SPF・DKIM・DMARC) を並べる。結果が無ければ、その理由を出す
 * (自分が送ったメールは受信サーバーを通っていないので、結果が無ければ行ごと出さない)。
 */
export function AuthResultsRows({
  auth,
  check,
  from,
  iconShown,
  own = false,
}: {
  auth: AuthResults | null | undefined;
  check: SenderCheck | null | undefined;
  from: Address | undefined;
  /** 同じ差出人のアイコンを出しているか (VerifiedSenderMark を参照)。 */
  iconShown: boolean;
  /** 差出人が利用者自身のアカウント (自分が送ったメール)。 */
  own?: boolean;
}) {
  const bimi = useBimiVerified(from?.address, check, iconShown);
  if (own && !auth) return null;
  // DMARC・SPF・DKIM は、結果が無くても「結果なし」として必ず並べる (合格のときも含めて見られるように)。
  const items: { name: string; result: AuthMethodResult | null }[] = [];
  if (auth) {
    items.push({ name: "DMARC", result: auth.dmarc });
    items.push({ name: "SPF", result: auth.spf });
    if (auth.dkim.length === 0) items.push({ name: "DKIM", result: null });
    for (const dkim of auth.dkim) items.push({ name: "DKIM", result: dkim });
    if (auth.compauth) {
      items.push({ name: "Microsoft の総合判定", result: auth.compauth });
    }
  }
  const passed = isVerifiedSender(check);
  const warnings = check?.warnings ?? [];
  const failed = warnings.some(
    (warning) => warning === "dmarc_fail" || warning === "auth_fail",
  );
  const missing = warnings.includes("no_auth");
  // 同じ Microsoft 365 の組織の中で送られたメール。外向けの認証 (SPF・DKIM・DMARC) は通らない。
  const internal = isInternalSender(check);
  // DMARC に合格していても、名乗っている相手のドメインでなければ本物とは限らない。
  const impersonating =
    check?.verified === true && warnings.includes("name_mismatch");
  const party = impersonating && check ? claimedParty(check, from) : null;
  // 緑の印は、ロゴの証明書 (BIMI) で確かめた送信元だけ。DMARC の合格は事実として書くだけにする。
  const status = bimi
    ? {
        Icon: ShieldCheckIcon,
        tone: "text-emerald-600 dark:text-emerald-400",
        text: "確認済み (ロゴの証明書 BIMI で確認)",
      }
    : party
      ? {
          Icon: ShieldAlertIcon,
          tone: "text-destructive",
          text: party.official
            ? `送信元のドメイン (${domainOf(from)}) は確認できましたが、${party.owner}のものではありません`
            : `送信元のドメイン (${domainOf(from)}) は確認できましたが、名前にある ${party.owner} のものではありません`,
        }
      : failed
        ? {
            Icon: ShieldAlertIcon,
            tone: "text-destructive",
            text: "確認できませんでした",
          }
        : missing
          ? {
              Icon: ShieldAlertIcon,
              tone: "text-amber-600 dark:text-amber-400",
              text: "認証がありません",
            }
          : passed
            ? {
                Icon: ShieldIcon,
                tone: "text-muted-foreground",
                text: "差出人のドメインから送信 (DMARC に合格)",
              }
            : internal
              ? {
                  Icon: Building2Icon,
                  tone: "text-muted-foreground",
                  text: "組織内のメール",
                }
              : !check
                ? {
                    Icon: ShieldIcon,
                    tone: "text-muted-foreground",
                    text: "確認中",
                  }
                : !auth
                  ? {
                      Icon: ShieldIcon,
                      tone: "text-muted-foreground",
                      text: "受信サーバーの判定結果がありません",
                    }
                  : {
                      Icon: ShieldIcon,
                      tone: "text-muted-foreground",
                      text: "差出人のドメインからの送信かどうかは確認できません",
                    };
  return (
    <>
      <dt className="text-muted-foreground">送信元の確認</dt>
      <dd className="flex min-w-0 flex-col gap-0.5" data-slot="auth-results">
        <span className="flex items-center gap-1.5">
          <status.Icon
            className={cn("size-4 shrink-0", status.tone)}
            aria-hidden="true"
          />
          {status.text}
        </span>
        {items.length > 0 && (
          <span
            className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs"
            data-slot="auth-methods"
          >
            {items.map((item, index) => (
              <Fragment
                // 同じ方式 (DKIM) が複数並ぶことがあるので、位置も使う。
                key={`${item.name}-${index}`}
              >
                <span className="text-muted-foreground">{item.name}</span>
                <span
                  className={cn(
                    "min-w-0 break-words",
                    item.result
                      ? resultTone(item.result.result)
                      : "text-muted-foreground",
                  )}
                >
                  {item.result ? resultLabel(item.result) : "結果なし"}
                </span>
              </Fragment>
            ))}
          </span>
        )}
        {internal && !bimi && !passed && (
          <span
            className="min-w-0 break-words text-muted-foreground text-xs"
            data-slot="auth-internal"
          >
            同じ組織 ({domainOf(from)}) の Microsoft 365
            の中で送られたメールです。組織内のメールには SPF・DKIM・DMARC
            の判定は付きません。
          </span>
        )}
        {!auth && check && typeof check.ignoredAuthservId === "string" && (
          <span
            className="min-w-0 break-words text-muted-foreground text-xs"
            data-slot="auth-ignored"
          >
            {check.ignoredAuthservId
              ? `信頼していない判定サーバー (${check.ignoredAuthservId}) の結果は使っていません`
              : "名前の無い判定サーバーの結果は、信頼していないため使っていません"}
          </span>
        )}
        {auth?.authservId && (
          <span className="text-muted-foreground text-xs">
            判定したサーバー: {auth.authservId}
          </span>
        )}
      </dd>
    </>
  );
}
