"use client";

/**
 * 設定の「リンク」。メール本文や予定のリンクを、アカウントごとに選んだブラウザーの
 * プロファイルで開く (デスクトップ版のみ。仕組みは lib/link-profiles.ts)。
 */

import { RefreshCwIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useId, useState } from "react";
import {
  AccountCategorySections,
  sameAccount,
} from "@/components/mail/account-category-sections";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AccountMark } from "@/lib/account-icons";
import type { Account } from "@/lib/api";
import { isDesktopApp } from "@/lib/desktop/app";
import {
  appLinkProfileChoice,
  type LinkBrowser,
  type LinkProfileChoice,
  listLinkBrowsers,
  matchingProfile,
  setAppLinkProfileChoice,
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
  return `${browser.name} · ${profileName(profile)}`;
}

/** ブラウザーの見出しの下に出す、プロファイルだけの名前: 「仕事 (aoi@contoso.com)」。 */
function profileName(profile: { name: string; email: string | null }): string {
  const email = profile.email && profile.email !== profile.name;
  return `${profile.name}${email ? ` (${profile.email})` : ""}`;
}

/** セレクトの 1 項目。label は選んだあとに欄に出す名前、itemLabel は一覧での名前。 */
export type ChoiceOption = { value: string; label: string; itemLabel: string };

/** セレクトの選択肢。ブラウザーのプロファイルは、ブラウザーごとの見出しの下にまとめる。 */
export type ChoiceOptions = {
  /** 先頭の、ブラウザーを決めない選択肢 (全体の設定に従う・自動・既定のブラウザー)。 */
  general: ChoiceOption[];
  browsers: { id: string; name: string; options: ChoiceOption[] }[];
  /** 選んであったプロファイルが今は無いとき、その値。 */
  missing: ChoiceOption | null;
};

const INHERIT = "inherit";

function option(value: string, label: string, itemLabel = label): ChoiceOption {
  return { value, label, itemLabel };
}

/** 自動の選択肢の名前 (アドレスの分からないアプリ全体の設定では、一致したプロファイルを出さない)。 */
function autoLabel(
  browsers: readonly LinkBrowser[],
  address: string | null,
): string {
  const match = address ? matchingProfile(browsers, address) : null;
  return match
    ? `自動: ${profileLabel(match.browser, match.profile)}`
    : "自動 (見つからないときは既定のブラウザー)";
}

/** 選び方の短い名前 (「アプリ全体の設定に従う」の行に、今の全体の設定として添える)。 */
function choiceSummary(
  browsers: readonly LinkBrowser[],
  choice: LinkProfileChoice,
): string {
  switch (choice.mode) {
    case "auto":
      return "自動";
    case "default":
      return "既定のブラウザー";
    case "profile": {
      const browser = browsers.find((item) => item.id === choice.browser);
      const profile = browser?.profiles.find(
        (item) => item.id === choice.profile,
      );
      return browser && profile
        ? profileLabel(browser, profile)
        : "見つからないプロファイル";
    }
  }
}

/**
 * 選択肢。address が null ならアプリ全体の設定の選択肢、アドレスがあればアカウントの行の
 * 選択肢 (先頭に「アプリ全体の設定に従う」を足す)。current が null は「全体の設定に従う」。
 */
export function choiceOptions(
  browsers: readonly LinkBrowser[],
  address: string | null,
  current: LinkProfileChoice | null,
  app: LinkProfileChoice = { mode: "auto" },
): ChoiceOptions {
  const general: ChoiceOption[] = [];
  if (address !== null) {
    const summary =
      app.mode === "auto"
        ? autoLabel(browsers, address)
        : choiceSummary(browsers, app);
    general.push(option(INHERIT, `アプリ全体の設定に従う (${summary})`));
  }
  general.push(
    option(AUTO, autoLabel(browsers, address)),
    option(DEFAULT, "既定のブラウザー"),
  );
  const groups = browsers
    .filter((browser) => browser.profiles.length > 0)
    .map((browser) => ({
      id: browser.id,
      name: browser.name,
      options: browser.profiles.map((profile) =>
        option(
          choiceValue({
            mode: "profile",
            browser: browser.id,
            profile: profile.id,
          }),
          profileLabel(browser, profile),
          profileName(profile),
        ),
      ),
    }));
  // 選んであったプロファイルが今は無い (消した、ブラウザーを外した) ときも、選んだままに見せる。
  const value = current === null ? INHERIT : choiceValue(current);
  const known =
    general.some((item) => item.value === value) ||
    groups.some((group) => group.options.some((item) => item.value === value));
  return {
    general,
    browsers: groups,
    missing: known
      ? null
      : option(value, "見つからないプロファイル (既定のブラウザーで開く)"),
  };
}

/** 選択肢をすべて (欄に出す名前を引くための一覧)。 */
function allOptions(options: ChoiceOptions): ChoiceOption[] {
  return [
    ...options.general,
    ...options.browsers.flatMap((group) => group.options),
    ...(options.missing ? [options.missing] : []),
  ];
}

export function LinkProfilesSettings({
  accounts,
}: {
  accounts: Account[] | null;
}) {
  const desktop = isDesktopApp();
  const choices = useLinkProfileChoices();
  const app = appLinkProfileChoice(choices);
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
    <>
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold text-base">アプリ全体の開き方</h3>
          <p className="text-muted-foreground text-sm">
            アカウントごとに選んでいないときと、アカウントに結び付かないリンクは、ここで選んだ開き方で開きます。「自動」は、アカウントと同じアドレスでサインインしているプロファイル
            (Microsoft Edge・Google Chrome など)
            で開き、見つからないときは既定のブラウザーで開きます。
          </p>
        </div>
        <div className="flex flex-col rounded-lg border">
          <ChoiceRow
            label="既定の開き方"
            options={choiceOptions(browsers ?? [], null, app)}
            value={choiceValue(app)}
            onChange={(next) => {
              setAppLinkProfileChoice(choiceFromValue(next));
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={reload}
            disabled={loading}
          >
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
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold text-base">アカウントごとの開き方</h3>
          <p className="text-muted-foreground text-sm">
            選んだプロファイルが無くなったときは、既定のブラウザーで開きます。Firefox
            のプロファイルは、一覧から選んでください。
          </p>
        </div>
        {accounts !== null && accounts.length === 0 ? (
          <p className="rounded-lg border px-3 py-2.5 text-muted-foreground text-sm">
            アカウントがありません。
          </p>
        ) : (
          <AccountCategorySections
            items={accounts ?? []}
            accountOf={sameAccount}
          >
            {(list) => (
              <div className="flex flex-col divide-y rounded-lg border">
                {list.map((account) => {
                  const choice = choices[account.id] ?? null;
                  return (
                    <ChoiceRow
                      key={account.id}
                      account={account}
                      accounts={accounts ?? []}
                      label={account.displayName || account.email}
                      description={
                        account.displayName ? account.email : undefined
                      }
                      options={choiceOptions(
                        browsers ?? [],
                        account.email,
                        choice,
                        app,
                      )}
                      value={choice === null ? INHERIT : choiceValue(choice)}
                      onChange={(next) =>
                        setLinkProfileChoice(
                          account.id,
                          next === INHERIT ? null : choiceFromValue(next),
                        )
                      }
                    />
                  );
                })}
              </div>
            )}
          </AccountCategorySections>
        )}
      </section>
    </>
  );
}

function ChoiceRow({
  account,
  accounts,
  label,
  description,
  options,
  value,
  onChange,
}: {
  account?: Account;
  accounts?: Account[];
  label: string;
  description?: string | undefined;
  options: ChoiceOptions;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-2.5">
        {account && accounts && (
          <AccountMark accounts={accounts} account={account} />
        )}
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="block truncate font-medium text-sm">
            {label}
          </label>
          {description && (
            <p className="truncate text-muted-foreground text-xs">
              {description}
            </p>
          )}
        </div>
      </div>
      <Select
        items={allOptions(options).map((item) => ({
          value: item.value,
          label: item.label,
        }))}
        value={value}
        onValueChange={(next) => {
          if (typeof next === "string") onChange(next);
        }}
      >
        <SelectTrigger id={id} size="sm" className="max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end" className="w-auto">
          {options.general.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.itemLabel}
            </SelectItem>
          ))}
          {options.browsers.map((group) => (
            <Fragment key={group.id}>
              <SelectSeparator />
              <SelectGroup data-link-browser={group.id}>
                <SelectLabel data-menu-sheet-label="">{group.name}</SelectLabel>
                {group.options.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.itemLabel}
                  </SelectItem>
                ))}
              </SelectGroup>
            </Fragment>
          ))}
          {options.missing && (
            <>
              <SelectSeparator />
              <SelectItem value={options.missing.value}>
                {options.missing.itemLabel}
              </SelectItem>
            </>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}
