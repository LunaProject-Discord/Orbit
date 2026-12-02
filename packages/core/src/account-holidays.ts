import {
  HOLIDAY_REGIONS,
  type HolidayLanguage,
  holidayRegion,
  MAX_HOLIDAY_REGIONS,
  readHolidaySettings,
} from "./holiday-regions.js";

/**
 * アカウント (Google・Microsoft) にある祝日のカレンダー (docs/holidays.md)。
 *
 * アカウントの祝日は、そのままは画面に出さない。どの国や地域の祝日かを調べ、その国や地域を
 * Orbit の祝日の設定 (user_settings.calendar_holidays) に足して、Orbit の祝日として出す
 * (あおいさんの希望)。国や地域が分からない祝日のカレンダー (宗教の祝日など) は、これまでどおり
 * 「祝日」にまとめて出す。
 */

/**
 * Google の祝日のカレンダーの ID
 * ("<言語>.<地域>[.official]#holiday@group.v.calendar.google.com")。地域の部分を取り出す。
 */
const GOOGLE_HOLIDAY_ID =
  /^[^.#]+\.([^#]+?)(?:\.official)?#holiday@group\.v\.calendar\.google\.com$/i;

/** Google の地域の部分の、HOLIDAY_REGIONS の google と違う書き方。 */
const GOOGLE_REGION_ALIASES: Record<string, string> = {
  korean: "kr",
  chinese: "cn",
  british: "gb",
  american: "us",
  hongkong: "hk",
  newzealand: "nz",
};

/** Google の地域の部分 → Orbit の国や地域の ID。 */
const BY_GOOGLE = new Map(
  HOLIDAY_REGIONS.map((region) => [region.google.toLowerCase(), region.id]),
);

/**
 * Outlook の祝日のカレンダーの名前の、国や地域の部分の書き方 (空白を除き、小文字にしたもの)。
 * HOLIDAY_REGIONS の日本語と英語の名前に加えて、Outlook などで使われる別の書き方。
 */
const NAME_ALIASES: Record<string, string> = {
  米国: "us",
  アメリカ: "us",
  合衆国: "us",
  us: "us",
  usa: "us",
  unitedstatesofamerica: "us",
  英国: "gb",
  uk: "gb",
  greatbritain: "gb",
  大韓民国: "kr",
  korea: "kr",
  中華人民共和国: "cn",
  turkey: "tr",
  czechrepublic: "cz",
  hongkongsar: "hk",
  香港特別行政区: "hk",
  uae: "ae",
  thenetherlands: "nl",
  russianfederation: "ru",
  vietnam: "vn",
  南アフリカ共和国: "za",
};

const normalizeName = (text: string) =>
  text.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

const BY_NAME = new Map<string, string>([
  ...HOLIDAY_REGIONS.flatMap((region) => [
    [normalizeName(region.ja), region.id] as const,
    [normalizeName(region.en), region.id] as const,
  ]),
  ...Object.entries(NAME_ALIASES),
]);

/** Google の祝日のカレンダーの ID から、国や地域。分からなければ null。 */
function googleHolidayRegion(remoteId: string): string | null {
  const match = GOOGLE_HOLIDAY_ID.exec(remoteId);
  const part = match?.[1]?.toLowerCase();
  if (!part) return null;
  // Orbit の ID (2 文字) と Google の書き方が重なるとき (sa は南アフリカ) は、Google の書き方を先に見る。
  return (
    BY_GOOGLE.get(part) ??
    GOOGLE_REGION_ALIASES[part.replace(/_/g, "")] ??
    (holidayRegion(part) ? part : null)
  );
}

/**
 * Outlook の祝日のカレンダーの名前から、国や地域。分からなければ null。
 * 「日本 の休日」「米国の祝日」「United States holidays」「Holidays in Japan」などの形を見る。
 */
function microsoftHolidayRegion(name: string): string | null {
  const text = normalizeName(name);
  const part =
    /^(.+?)の(?:休日|祝日)$/.exec(text)?.[1] ??
    /^holidays?in(.+)$/.exec(text)?.[1] ??
    /^(.+?)(?:public)?holidays?$/.exec(text)?.[1];
  if (!part) return null;
  return (
    BY_NAME.get(part.replace(/^the(?=.)/, "")) ?? BY_NAME.get(part) ?? null
  );
}

/**
 * アカウントの祝日のカレンダーの国や地域 (HOLIDAY_REGIONS の ID)。アカウントの祝日の
 * カレンダーでないとき、国や地域が分からないときは null。
 */
export function accountHolidayRegion(calendar: {
  source: string;
  remoteId?: string | null;
  name?: string | null;
}): string | null {
  if (calendar.source === "google") {
    return googleHolidayRegion(calendar.remoteId ?? "");
  }
  if (calendar.source === "microsoft") {
    return microsoftHolidayRegion(calendar.name ?? "");
  }
  return null;
}

/**
 * アカウントの祝日のカレンダーが、行事 (大晦日など) も入った版か。Google の ID に
 * ".official" が付いていない版 (Google カレンダーの既定の「日本の祝日」など)。
 */
export function accountHolidayObservances(calendar: {
  source: string;
  remoteId?: string | null;
}): boolean {
  if (calendar.source !== "google") return false;
  const id = calendar.remoteId ?? "";
  return GOOGLE_HOLIDAY_ID.test(id) && !/\.official#/i.test(id);
}

/**
 * 画面に出さないアカウントの祝日のカレンダーか (国や地域が分かり、Orbit の祝日で出すもの)。
 * 予定の表示・検索・通知のどれにも使わない。
 */
export function isAccountHolidaysCalendar(calendar: {
  source: string;
  remoteId?: string | null;
  name?: string | null;
}): boolean {
  return accountHolidayRegion(calendar) !== null;
}

/** 保存した祝日の設定に、アカウントから取り込み済みとして残す項目。 */
export type StoredAccountHolidays = {
  /**
   * アカウントの祝日から足した (足そうとした) 国や地域の ID。利用者が設定から外しても、
   * ここにある国や地域は足し直さない。
   */
  fromAccounts?: string[];
};

/** 保存した値から、アカウントから取り込み済みの国や地域を読む。知らない ID は捨てる。 */
export function readHolidayAccountRegions(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const list = (value as StoredAccountHolidays).fromAccounts;
  if (!Array.isArray(list)) return [];
  const result: string[] = [];
  for (const id of list) {
    if (typeof id === "string" && holidayRegion(id) && !result.includes(id)) {
      result.push(id);
    }
  }
  return result;
}

/** アカウントの祝日を取り込んだあとの、保存する祝日の設定。 */
export type HolidaySettingsWithAccounts = {
  regions: string[];
  language: HolidayLanguage;
  observances: boolean;
  fromAccounts: string[];
};

/**
 * アカウントの祝日のカレンダーで見つけた国や地域を、祝日の設定に足す。まだ取り込んでいない
 * 国や地域だけを、選んだ国や地域の後ろに足す (上限の 10 か所を超える分は足さない)。
 * 足せなかった国や地域も取り込み済みにする (後で空きができても、勝手には足さない)。
 * 保存していない利用者 (日本) は、日本を残したまま足す。
 * アカウントの祝日が行事も入った版 (observances) で、利用者がまだ「行事も表示」を選んで
 * いなければ (保存した値に observances が無ければ)、行事も出すようにする (アカウントで見えて
 * いた大晦日などが消えないように)。変えることが無ければ null。
 */
export function addAccountHolidayRegions(
  stored: unknown,
  found: readonly string[],
  observances = false,
): HolidaySettingsWithAccounts | null {
  const done = readHolidayAccountRegions(stored);
  const fresh: string[] = [];
  for (const id of found) {
    if (holidayRegion(id) && !done.includes(id) && !fresh.includes(id)) {
      fresh.push(id);
    }
  }
  const chosen =
    !!stored &&
    typeof stored === "object" &&
    typeof (stored as { observances?: unknown }).observances === "boolean";
  const turnOn = observances && !chosen;
  if (fresh.length === 0 && !turnOn) return null;
  const settings = readHolidaySettings(stored);
  const regions = [...settings.regions];
  for (const id of fresh) {
    if (!regions.includes(id) && regions.length < MAX_HOLIDAY_REGIONS) {
      regions.push(id);
    }
  }
  return {
    regions,
    language: settings.language,
    observances: turnOn || settings.observances,
    fromAccounts: [...done, ...fresh],
  };
}
