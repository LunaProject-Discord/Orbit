import { japaneseHolidays } from "./holidays-jp.js";
import type { ParsedCalendar, ParsedEvent } from "./icalendar.js";

/**
 * 祝日のカレンダーの国や地域と、取得元。
 *
 * 取得元は Google カレンダーが公開している祝日のカレンダーの ICS
 * (https://calendar.google.com/calendar/ical/<ID>/public/basic.ics)。Google アカウント無しで取れる。
 * ID は "<言語>.<地域>.official#holiday@group.v.calendar.google.com"。".official" は法定の祝日だけの版で、
 * 付けないと行事 (母の日、七夕など) も入る (土日と同じ色にする日を祝日だけにするため、祝日だけの版を使う)。
 *
 * 2026-11-30 に確かめたこと (docs/holidays.md):
 * - 入っているのは 2021〜2031 年ごろの 11 年分だけ。
 * - ETag も Last-Modified も無く、DTSTAMP は取得のたびに変わる (中身のハッシュで変わったかを見る)。
 * - 言語を変えると UID も変わる。
 * - 祝日名が訳されているのは、その国や地域の言語と英語だけ (日本は日本語と英語)。
 *   "ja" を付けても、日本以外の祝日名は英語になる。
 */

/** 祝日名の言語。ja は日本語 (無い国や地域は英語)、en は英語、local はその国や地域の言語。 */
export type HolidayLanguage = "ja" | "en" | "local";

export const HOLIDAY_LANGUAGES: readonly HolidayLanguage[] = [
  "ja",
  "en",
  "local",
];

export type HolidayRegion = {
  /** Orbit での ID (ISO 3166-1 の 2 文字、小文字)。calendars.remote_id に入れる。 */
  id: string;
  /** Google の祝日のカレンダーの ID の地域の部分。 */
  google: string;
  /** 日本語と英語の名前。 */
  ja: string;
  en: string;
  /** その国や地域の言語での祝日名があるときの、Google の言語の指定。無ければ null (英語になる)。 */
  local: string | null;
};

/** 選べる国や地域 (日本を先頭に、あとは日本語の名前の順)。すべて 2026-11-30 に取得を確かめた。 */
export const HOLIDAY_REGIONS: readonly HolidayRegion[] = [
  { id: "jp", google: "japanese", ja: "日本", en: "Japan", local: "ja" },
  { id: "ie", google: "irish", ja: "アイルランド", en: "Ireland", local: null },
  {
    id: "us",
    google: "usa",
    ja: "アメリカ合衆国",
    en: "United States",
    local: null,
  },
  {
    id: "ae",
    google: "ae",
    ja: "アラブ首長国連邦",
    en: "United Arab Emirates",
    local: "ar",
  },
  { id: "ar", google: "ar", ja: "アルゼンチン", en: "Argentina", local: "es" },
  { id: "gb", google: "uk", ja: "イギリス", en: "United Kingdom", local: null },
  { id: "il", google: "jewish", ja: "イスラエル", en: "Israel", local: null },
  { id: "it", google: "italian", ja: "イタリア", en: "Italy", local: "it" },
  { id: "in", google: "indian", ja: "インド", en: "India", local: "hi" },
  {
    id: "id",
    google: "indonesian",
    ja: "インドネシア",
    en: "Indonesia",
    local: "id",
  },
  {
    id: "ua",
    google: "ukrainian",
    ja: "ウクライナ",
    en: "Ukraine",
    local: "uk",
  },
  { id: "eg", google: "eg", ja: "エジプト", en: "Egypt", local: "ar" },
  {
    id: "au",
    google: "australian",
    ja: "オーストラリア",
    en: "Australia",
    local: null,
  },
  {
    id: "at",
    google: "austrian",
    ja: "オーストリア",
    en: "Austria",
    local: "de",
  },
  { id: "nl", google: "dutch", ja: "オランダ", en: "Netherlands", local: "nl" },
  { id: "ca", google: "canadian", ja: "カナダ", en: "Canada", local: null },
  {
    id: "kr",
    google: "south_korea",
    ja: "韓国",
    en: "South Korea",
    local: "ko",
  },
  { id: "gr", google: "greek", ja: "ギリシャ", en: "Greece", local: "el" },
  { id: "co", google: "co", ja: "コロンビア", en: "Colombia", local: "es" },
  {
    id: "sa",
    google: "saudiarabian",
    ja: "サウジアラビア",
    en: "Saudi Arabia",
    local: null,
  },
  {
    id: "sg",
    google: "singapore",
    ja: "シンガポール",
    en: "Singapore",
    local: null,
  },
  { id: "ch", google: "ch", ja: "スイス", en: "Switzerland", local: "de" },
  {
    id: "se",
    google: "swedish",
    ja: "スウェーデン",
    en: "Sweden",
    local: "sv",
  },
  { id: "es", google: "spain", ja: "スペイン", en: "Spain", local: "es" },
  { id: "th", google: "th", ja: "タイ", en: "Thailand", local: "th" },
  { id: "tw", google: "taiwan", ja: "台湾", en: "Taiwan", local: "zh_tw" },
  { id: "cz", google: "czech", ja: "チェコ", en: "Czechia", local: "cs" },
  { id: "cn", google: "china", ja: "中国", en: "China", local: "zh_cn" },
  { id: "cl", google: "cl", ja: "チリ", en: "Chile", local: "es" },
  { id: "dk", google: "danish", ja: "デンマーク", en: "Denmark", local: "da" },
  { id: "de", google: "german", ja: "ドイツ", en: "Germany", local: "de" },
  { id: "tr", google: "turkish", ja: "トルコ", en: "Türkiye", local: "tr" },
  {
    id: "nz",
    google: "new_zealand",
    ja: "ニュージーランド",
    en: "New Zealand",
    local: null,
  },
  {
    id: "no",
    google: "norwegian",
    ja: "ノルウェー",
    en: "Norway",
    local: "no",
  },
  {
    id: "hu",
    google: "hungarian",
    ja: "ハンガリー",
    en: "Hungary",
    local: "hu",
  },
  {
    id: "ph",
    google: "philippines",
    ja: "フィリピン",
    en: "Philippines",
    local: null,
  },
  {
    id: "fi",
    google: "finnish",
    ja: "フィンランド",
    en: "Finland",
    local: "fi",
  },
  { id: "br", google: "brazilian", ja: "ブラジル", en: "Brazil", local: "pt" },
  { id: "fr", google: "french", ja: "フランス", en: "France", local: "fr" },
  {
    id: "vn",
    google: "vietnamese",
    ja: "ベトナム",
    en: "Vietnam",
    local: "vi",
  },
  { id: "be", google: "be", ja: "ベルギー", en: "Belgium", local: "nl" },
  { id: "pl", google: "polish", ja: "ポーランド", en: "Poland", local: "pl" },
  {
    id: "pt",
    google: "portuguese",
    ja: "ポルトガル",
    en: "Portugal",
    local: "pt",
  },
  { id: "hk", google: "hong_kong", ja: "香港", en: "Hong Kong", local: null },
  {
    id: "my",
    google: "malaysia",
    ja: "マレーシア",
    en: "Malaysia",
    local: "ms",
  },
  { id: "za", google: "sa", ja: "南アフリカ", en: "South Africa", local: null },
  { id: "mx", google: "mexican", ja: "メキシコ", en: "Mexico", local: "es" },
  { id: "ru", google: "russian", ja: "ロシア", en: "Russia", local: "ru" },
];

const REGION_BY_ID = new Map(
  HOLIDAY_REGIONS.map((region) => [region.id, region]),
);

export function holidayRegion(id: string): HolidayRegion | undefined {
  return REGION_BY_ID.get(id);
}

/** 一度に選べる国や地域の数の上限。 */
export const MAX_HOLIDAY_REGIONS = 10;

/** 祝日の設定 (user_settings.calendar_holidays)。 */
export type HolidaySettings = {
  /** 国や地域の ID (選んだ順)。空なら祝日を出さない。 */
  regions: string[];
  language: HolidayLanguage;
  /**
   * 祝日以外の行事 (大晦日・ひな祭りなど。Google の「祭日」「Observance」) も出すか。
   * オンのときは ".official" の付かない版を取得する。行事の日は休日の色にしない。
   */
  observances: boolean;
};

/** 設定していない利用者の値 (日本の祝日を日本語で。祝日は既定でオン)。 */
export const DEFAULT_HOLIDAY_SETTINGS: HolidaySettings = {
  regions: ["jp"],
  language: "ja",
  observances: false,
};

/** 保存した値を読む。壊れた値や知らない ID は捨て、無ければ既定の値。 */
export function readHolidaySettings(value: unknown): HolidaySettings {
  if (!value || typeof value !== "object") {
    return {
      regions: [...DEFAULT_HOLIDAY_SETTINGS.regions],
      language: DEFAULT_HOLIDAY_SETTINGS.language,
      observances: DEFAULT_HOLIDAY_SETTINGS.observances,
    };
  }
  const input = value as {
    regions?: unknown;
    language?: unknown;
    observances?: unknown;
  };
  const regions: string[] = [];
  if (Array.isArray(input.regions)) {
    for (const id of input.regions) {
      if (
        typeof id === "string" &&
        REGION_BY_ID.has(id) &&
        !regions.includes(id) &&
        regions.length < MAX_HOLIDAY_REGIONS
      ) {
        regions.push(id);
      }
    }
  } else {
    regions.push(...DEFAULT_HOLIDAY_SETTINGS.regions);
  }
  const language = HOLIDAY_LANGUAGES.includes(input.language as HolidayLanguage)
    ? (input.language as HolidayLanguage)
    : DEFAULT_HOLIDAY_SETTINGS.language;
  const observances =
    typeof input.observances === "boolean"
      ? input.observances
      : DEFAULT_HOLIDAY_SETTINGS.observances;
  return { regions, language, observances };
}

/** Google の言語の指定。local で、その言語の版が無い国や地域は英語。 */
function googleLanguage(
  region: HolidayRegion,
  language: HolidayLanguage,
): string {
  if (language === "local") return region.local ?? "en";
  return language;
}

/**
 * Google の祝日のカレンダーの ID。observances が false なら法定の祝日だけの版 (".official")、
 * true なら行事 (大晦日など) も入った版。
 */
export function holidayGoogleCalendarId(
  region: HolidayRegion,
  language: HolidayLanguage,
  observances = false,
): string {
  const kind = observances ? "" : ".official";
  return `${googleLanguage(region, language)}.${region.google}${kind}#holiday@group.v.calendar.google.com`;
}

/** 祝日のカレンダーの公開 ICS の URL。 */
export function holidayIcsUrl(
  region: HolidayRegion,
  language: HolidayLanguage,
  observances = false,
): string {
  return `https://calendar.google.com/calendar/ical/${encodeURIComponent(
    holidayGoogleCalendarId(region, language, observances),
  )}/public/basic.ics`;
}

/**
 * 行事 (祝日ではない日) の予定の説明。Google の説明 (「祭日」「Observance」と、2 行目に
 * 隠し方の案内) は言語ごとに違うので、取り込むときにこの決まった文字に置き換え、休日の色に
 * しない目印にする。
 */
export const HOLIDAY_OBSERVANCE_DESCRIPTION: Record<HolidayLanguage, string> = {
  ja: "行事",
  en: "Observance",
  local: "Observance",
};

/** 祝日のカレンダーの予定が、行事 (休日ではない日) か。 */
export function isHolidayObservance(event: {
  description?: string | null;
}): boolean {
  const description = event.description ?? "";
  return (
    description === HOLIDAY_OBSERVANCE_DESCRIPTION.ja ||
    description === HOLIDAY_OBSERVANCE_DESCRIPTION.en
  );
}

/** カレンダーの名前 (「日本の祝日」「Holidays in Japan」)。日本語以外の設定では英語にする。 */
export function holidayCalendarName(
  region: HolidayRegion,
  language: HolidayLanguage,
): string {
  return language === "ja" ? `${region.ja}の祝日` : `Holidays in ${region.en}`;
}

/** 持っている日本の祝日 (holidays-jp.ts) の名前の英語。 */
const JAPANESE_HOLIDAY_NAMES_EN: Record<string, string> = {
  元日: "New Year's Day",
  成人の日: "Coming of Age Day",
  建国記念の日: "National Foundation Day",
  天皇誕生日: "Emperor's Birthday",
  春分の日: "Spring Equinox",
  昭和の日: "Shōwa Day",
  憲法記念日: "Constitution Memorial Day",
  みどりの日: "Greenery Day",
  こどもの日: "Children's Day",
  海の日: "Sea Day",
  山の日: "Mountain Day",
  敬老の日: "Respect for the Aged Day",
  秋分の日: "Autumn Equinox",
  体育の日: "Sports Day",
  スポーツの日: "Sports Day",
  "体育の日（スポーツの日）": "Sports Day",
  文化の日: "Culture Day",
  勤労感謝の日: "Labor Thanksgiving Day",
  休日: "Holiday",
  "休日（祝日扱い）": "Holiday",
};

/** 祝日のカレンダーに入れる予定 (replaceCalendarEvents に渡す形。ParsedEvent と同じ)。 */
export type HolidayEvent = Omit<ParsedEvent, "dtstamp" | "comment">;

function nextDay(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

function holidayEvent(input: {
  uid: string;
  date: string;
  endDate: string;
  name: string;
  description: string | null;
  raw?: string;
}): HolidayEvent {
  return {
    uid: input.uid,
    recurrenceId: null,
    summary: input.name,
    location: null,
    description: input.description,
    status: "confirmed",
    busy: false,
    allDay: true,
    startAt: null,
    endAt: null,
    startDate: input.date,
    endDate: input.endDate,
    startTimeZone: null,
    endTimeZone: null,
    rrule: null,
    rdates: null,
    exdates: null,
    organizer: null,
    attendees: [],
    sequence: 0,
    conferenceUrl: null,
    remoteUpdatedAt: null,
    reminders: [],
    // 取得のたびに変わる DTSTAMP などを入れない (変わっていない祝日を書き換えないため)。
    raw:
      input.raw ??
      [input.date, input.endDate, input.name, input.description ?? ""].join(
        "\n",
      ),
  };
}

/**
 * Google の祝日のカレンダーを読んだ結果から、祝日の予定を作る。終日で名前のある、
 * 取り消されていない予定だけを使う。説明は 1 行目だけ (「祝日」「Public holiday in ...」。
 * 2 行目からは Google カレンダーの操作の案内)。2 行目のある予定 (行事。「祭日\n祭日を非表示に
 * するには…」) は、説明を HOLIDAY_OBSERVANCE_DESCRIPTION にする。
 */
export function googleHolidayEvents(
  calendar: ParsedCalendar,
  language: HolidayLanguage = "ja",
): HolidayEvent[] {
  const result = new Map<string, HolidayEvent>();
  for (const event of calendar.events) {
    if (!event.allDay || !event.startDate || event.recurrenceId !== null) {
      continue;
    }
    if (event.status === "cancelled" || event.rrule) continue;
    const name = event.summary?.trim();
    if (!name) continue;
    const lines = (event.description ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    const description =
      lines.length > 1
        ? HOLIDAY_OBSERVANCE_DESCRIPTION[language]
        : (lines[0] ?? null);
    result.set(
      event.uid,
      holidayEvent({
        uid: event.uid,
        date: event.startDate,
        endDate:
          event.endDate && event.endDate > event.startDate
            ? event.endDate
            : nextDay(event.startDate),
        name,
        description,
      }),
    );
  }
  return [...result.values()].sort(
    (a, b) =>
      (a.startDate ?? "").localeCompare(b.startDate ?? "") ||
      a.uid.localeCompare(b.uid),
  );
}

/** 持っている日本の祝日の予定の UID のドメイン (以前からの固定のデータと同じ)。 */
const BUILT_IN_UID_SUFFIX = "@holidays.orbit.lunaproject.jp";

/** 持っている日本の祝日を入れる年の範囲 (2000 年から、今年の 10 年後まで)。 */
export function builtInHolidayYears(today: string): {
  from: number;
  to: number;
} {
  return { from: 2000, to: Number(today.slice(0, 4)) + 10 };
}

/**
 * 持っている日本の祝日 (内閣府の一覧と、その先の計算) の予定。取得した祝日 (fetched) があれば、
 * その年の範囲の外だけを返す (Google のデータは 11 年分ほどしか無いので、それより前と後を補う)。
 * fetched が無ければ全部 (最初の取得が済むまで、または取得できないあいだの表示)。
 */
export function builtInJapaneseHolidayEvents(
  today: string,
  language: HolidayLanguage,
  fetched: readonly HolidayEvent[] = [],
): HolidayEvent[] {
  const { from, to } = builtInHolidayYears(today);
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const event of fetched) {
    const year = Number((event.startDate ?? "").slice(0, 4));
    if (!Number.isFinite(year) || year === 0) continue;
    first = Math.min(first, year);
    last = Math.max(last, year);
  }
  return japaneseHolidays(from, to)
    .filter(({ date }) => {
      const year = Number(date.slice(0, 4));
      return year < first || year > last;
    })
    .map(({ date, name }) => {
      const shown =
        language === "en" ? (JAPANESE_HOLIDAY_NAMES_EN[name] ?? name) : name;
      return holidayEvent({
        uid: `${date}${BUILT_IN_UID_SUFFIX}`,
        date,
        endDate: nextDay(date),
        name: shown,
        description: null,
        // 以前からの固定のデータと同じ書き方 (変わっていない祝日を書き換えないため)。
        raw: `${date} ${shown}`,
      });
    });
}

/**
 * 祝日のカレンダーに入れる予定をまとめる。日本は、取得した祝日の年の範囲の外を
 * 持っているデータで補う。fetched が null (まだ取得できていない) なら、日本は持っている
 * データだけ、ほかは空。
 */
export function holidayCalendarEvents(
  regionId: string,
  language: HolidayLanguage,
  today: string,
  fetched: readonly HolidayEvent[] | null,
): HolidayEvent[] {
  if (regionId !== "jp") return [...(fetched ?? [])];
  return [
    ...builtInJapaneseHolidayEvents(today, language, fetched ?? []),
    ...(fetched ?? []),
  ].sort(
    (a, b) =>
      (a.startDate ?? "").localeCompare(b.startDate ?? "") ||
      a.uid.localeCompare(b.uid),
  );
}
