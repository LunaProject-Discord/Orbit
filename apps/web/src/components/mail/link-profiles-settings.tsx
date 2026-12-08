"use client";

/**
 * 設定の「リンク」。メール本文や予定のリンクを、アカウントごとに選んだブラウザーの
 * プロファイルで開く (デスクトップ版のみ。仕組みは lib/link-profiles.ts)。
 */

import { RefreshCwIcon } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AccountMark } from "@/lib/account-icons";
import type { Account } from "@/lib/api";
import { isDesktopApp } from "@/lib/desktop/app";
import {
  type LinkBrowser,
  type LinkProfileChoice,
  listLinkBrowsers,
  matchingProfile,
  setLinkProfileChoice,
  useLinkProfileChoices,
} from "@/lib/link-profiles";

const AUTO = "auto";
const DEFAULT = "default";

/** セレクトの値。プロファイルは「ブラウザー ID とプロファイル ID」の JSON。 */
export function choiceValue(choice: LinkProfileChoice): string {
  return choice.mode === "profile"
    ? JSON.stringify([choice.browser, choice.profile])
    : choice.mode;
}

export function choiceFromValue(value: string): LinkProfileChoice {
  if (value === AUTO || value === DEFAULT) return { mode: value };
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      Array.isArray(parsed) &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string"
    ) {
      return { mode: "profile", browser: parsed[0], profile: parsed[1] };
    }
  } catch {
    // 知らない値は自動として扱う。
  }
  return { mode: "auto" };
}

/** プロファイルの見出し: 「Microsoft Edge · 仕事 (aoi@contoso.com)」。 */
function profileLabel(
  browser: Pick<LinkBrowser, "name">,
  profile: { name: string; email: string | null },
): string {
  const email = profile.email && profile.email !== profile.name;
  return `${browser.name} · ${profile.name}${email ? ` (${profile.email})` : ""}`;
}

/** アカウントの行に出す選択肢。 */
export function choiceOptions(
  browsers: readonly LinkBrowser[],
  address: string,
  current: LinkProfileChoice,
): [value: string, label: string][] {
  const match = matchingProfile(browsers, address);
  const options: [string, string][] = [
    [
      AUTO,
      match
        ? `自動: ${profileLabel(match.browser, match.profile)}`
        : "自動 (見つからないときは既定のブラウザー)",
    ],
    [DEFAULT, "既定のブラウザー"],
  ];
  for (const browser of browsers) {
    for (const profile of browser.profiles) {
      options.push([
        choiceValue({
          mode: "profile",
          browser: browser.id,
          profile: profile.id,
        }),
        profileLabel(browser, profile),
      ]);
    }
  }
  // 選んであったプロファイルが今は無い (消した、ブラウザーを外した) ときも、選んだままに見せる。
  const value = choiceValue(current);
  if (!options.some(([option]) => option === value)) {
    options.push([value, "見つからないプロファイル (既定のブラウザーで開く)"]);
  }
  return options;
}

export function LinkProfilesSettings({
  accounts,
}: {
  accounts: Account[] | null;
}) {
  const desktop = isDesktopApp();
  const choices = useLinkProfileChoices();
  const [browsers, setBrowsers] = useState<LinkBrowser[] | null>(null);
  // アプリ本体がプロファイルの一覧に対応していない (画面だけ先に新しくなった古い本体)。
  const [needsAppUpdate, setNeedsAppUpdate] = useState(false);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    void listLinkBrowsers()
      .then((list) => {
        setNeedsAppUpdate(list === null);
        setBrowsers(list ?? []);
      })
      .finally(() => setLoading(false));
  }, []);

  // 設定を開くたびに読み直す (ブラウザーでプロファイルを足したり消したりしていることがある)。
  useEffect(() => {
    if (desktop) reload();
  }, [desktop, reload]);

  if (!desktop) {
    return (
      <p className="rounded-lg border p-3 text-muted-foreground text-sm">
        デスクトップ版でだけ使えます。ブラウザーやスマホでは、リンクは今のブラウザー
        (スマホでは既定のブラウザー) で開きます。
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold text-base">アカウントごとの開き方</h3>
        <p className="text-muted-foreground text-sm">
          「自動」は、アカウントと同じアドレスでサインインしているプロファイル
          (Microsoft Edge・Google Chrome など)
          で開きます。見つからないとき、選んだプロファイルが無くなったときは、既定のブラウザーで開きます。Firefox
          のプロファイルは、一覧から選んでください。
        </p>
      </div>
      <div className="flex flex-col divide-y rounded-lg border">
        {(accounts ?? []).map((account) => (
          <AccountRow
            key={account.id}
            account={account}
            accounts={accounts ?? []}
            browsers={browsers ?? []}
            choice={choices[account.id] ?? { mode: "auto" }}
          />
        ))}
        {accounts !== null && accounts.length === 0 && (
          <p className="px-3 py-2.5 text-muted-foreground text-sm">
            アカウントがありません。
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={reload} disabled={loading}>
          <RefreshCwIcon />
          プロファイルを読み直す
        </Button>
        {needsAppUpdate ? (
          <p className="text-muted-foreground text-xs">
            プロファイルを選ぶには、アプリ本体の更新が必要です。更新するまでは、リンクは既定のブラウザーで開きます。
          </p>
        ) : (
          browsers !== null &&
          browsers.length === 0 && (
            <p className="text-muted-foreground text-xs">
              この端末では、プロファイルを選べるブラウザーが見つかりませんでした。
            </p>
          )
        )}
      </div>
    </section>
  );
}

function AccountRow({
  account,
  accounts,
  browsers,
  choice,
}: {
  account: Account;
  accounts: Account[];
  browsers: LinkBrowser[];
  choice: LinkProfileChoice;
}) {
  const id = useId();
  const options = choiceOptions(browsers, account.email, choice);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5">
        <AccountMark accounts={accounts} account={account} />
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="block truncate font-medium text-sm">
            {account.displayName || account.email}
          </label>
          {account.displayName && (
            <p className="truncate text-muted-foreground text-xs">
              {account.email}
            </p>
          )}
        </div>
      </div>
      <Select
        items={options.map(([value, label]) => ({ value, label }))}
        value={choiceValue(choice)}
        onValueChange={(next) => {
          if (typeof next === "string") {
            setLinkProfileChoice(account.id, choiceFromValue(next));
          }
        }}
      >
        <SelectTrigger id={id} size="sm" className="max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end" className="w-auto">
          {options.map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
