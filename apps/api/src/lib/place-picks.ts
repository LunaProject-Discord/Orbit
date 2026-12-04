import { type Database, placePicks } from "@orbit/db";
import { sql } from "drizzle-orm";

/** 候補から選んだ場所。Google は placeId だけ、OpenStreetMap は緯度・経度を持つ。 */
export type PlacePick =
  | { provider: "google"; placeId: string }
  | { provider: "osm"; lat: number; lon: number };

export type PlacePickStore = {
  /** 場所の文字に当たる、選んだ場所。文字が選んだ文字そのものか、その後ろに書き足したもの (「…, 6F」) なら返す。 */
  find(userId: string, location: string): Promise<PlacePick | null>;
  save(userId: string, location: string, pick: PlacePick): Promise<void>;
};

/** 照らし合わせ用に、全角・半角と大文字・小文字の違いをなくし、空白をそろえる。 */
export function placeKey(location: string): string {
  return location.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function createPlacePickStore(db: Database): PlacePickStore {
  return {
    async find(userId, location) {
      const key = placeKey(location);
      if (!key) return null;
      const result = await db.execute<{
        provider: string;
        place_id: string | null;
        lat: number | null;
        lon: number | null;
      }>(sql`
        select provider, place_id, lat, lon from place_picks
        where user_id = ${userId}
          and (
            location_key = ${key}
            or (
              left(${key}, length(location_key)) = location_key
              -- 書き足した部分との間は区切り (空白・カンマ) に限る (「渋谷駅」と「渋谷駅前郵便局」は別)。
              and substr(${key}, length(location_key) + 1, 1) in (' ', ',', '、')
            )
          )
        order by length(location_key) desc
        limit 1
      `);
      const row = result.rows[0];
      if (!row) return null;
      if (row.provider === "google" && row.place_id) {
        return { provider: "google", placeId: row.place_id };
      }
      if (row.provider === "osm" && row.lat !== null && row.lon !== null) {
        return { provider: "osm", lat: Number(row.lat), lon: Number(row.lon) };
      }
      return null;
    },
    async save(userId, location, pick) {
      const key = placeKey(location);
      if (!key) return;
      const values = {
        provider: pick.provider,
        placeId: pick.provider === "google" ? pick.placeId : null,
        lat: pick.provider === "osm" ? pick.lat : null,
        lon: pick.provider === "osm" ? pick.lon : null,
      };
      await db
        .insert(placePicks)
        .values({ userId, locationKey: key, ...values })
        .onConflictDoUpdate({
          target: [placePicks.userId, placePicks.locationKey],
          set: { ...values, updatedAt: new Date() },
        });
    },
  };
}

/** テストや DB の無い場面で使う、メモリに持つもの。 */
export function createMemoryPlacePickStore(): PlacePickStore {
  const picks = new Map<string, PlacePick>();
  return {
    async find(userId, location) {
      const key = placeKey(location);
      let best: { length: number; pick: PlacePick } | null = null;
      for (const [stored, pick] of picks) {
        const [owner, storedKey = ""] = stored.split("\n");
        if (owner !== userId) continue;
        const prefix =
          key === storedKey ||
          (key.startsWith(storedKey) &&
            [" ", ",", "、"].includes(key[storedKey.length] ?? ""));
        if (prefix && (!best || storedKey.length > best.length)) {
          best = { length: storedKey.length, pick };
        }
      }
      return best?.pick ?? null;
    },
    async save(userId, location, pick) {
      picks.set(`${userId}\n${placeKey(location)}`, pick);
    },
  };
}
