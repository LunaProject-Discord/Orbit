-- 検索の after: (と別名の since:) は、その日を含まない決まりに変わった (Discord と同じ)。
-- 統合フォルダに保存済みの「検索の書き方」の条件は、これまでの意味 (その日を含む) のまま
-- 当てはまるように、after: / since: の日付を 1 日前に書き換える (after:2026-11-01 → after:2026-10-31)。
-- before: は以前からその日を含まないので変えない。
--
-- 語の区切り方は apps/api/src/lib/search-query.ts の tokenize / leafOf と同じにする
-- (引用符の中の空白は区切りにしない、かっこは語の先頭でだけ開く、- 付きは日付の条件ではない)。
-- 日付として読めないもの (2026-02-31 など) は語として探す条件なので、そのまま残す。

-- 語 1 つ (seg = 元の文字、cur = 引用符を外した文字) が after: / since: の日付なら、1 日前にして返す。
CREATE FUNCTION orbit_tmp_shift_after_token(seg text, cur text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE
  parts text[];
  raw text;
  day date;
  place int;
BEGIN
  parts := regexp_match(
    cur,
    '^(?:after|since)[:：]\s*(([0-9]{4})[-/.]([0-9]{1,2})[-/.]([0-9]{1,2}))\s*$',
    'i'
  );
  IF parts IS NULL THEN
    RETURN seg;
  END IF;
  raw := parts[1];
  IF parts[2]::int < 1970 THEN
    RETURN seg;
  END IF;
  BEGIN
    day := make_date(parts[2]::int, parts[3]::int, parts[4]::int);
  EXCEPTION WHEN OTHERS THEN
    RETURN seg;
  END;
  day := day - 1;
  -- 1970 年より前は日付の条件として読まれないので、変えない。
  IF extract(year FROM day) < 1970 THEN
    RETURN seg;
  END IF;
  -- 日付の途中に引用符が入っているなど、元の文字の中で日付がひと続きでなければ変えない。
  place := position(raw IN seg);
  IF place = 0 THEN
    RETURN seg;
  END IF;
  RETURN overlay(seg PLACING to_char(day, 'YYYY-MM-DD') FROM place FOR char_length(raw));
END;
$fn$;
--> statement-breakpoint
-- 検索の書き方 1 つの中の after: / since: の日付を、すべて 1 日前にする。
CREATE FUNCTION orbit_tmp_shift_after(query text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $fn$
DECLARE
  result text := '';
  seg text := '';
  cur text := '';
  in_quotes boolean := false;
  quoted boolean := false;
  depth int := 0;
  ch text;
BEGIN
  FOR i IN 1..char_length(query) LOOP
    ch := substr(query, i, 1);
    IF ch IN ('"', '“', '”') THEN
      in_quotes := NOT in_quotes;
      quoted := true;
      seg := seg || ch;
    ELSIF in_quotes THEN
      cur := cur || ch;
      seg := seg || ch;
    ELSIF ch ~ '^[\s   -     　﻿]$' THEN
      result := result || orbit_tmp_shift_after_token(seg, cur) || ch;
      seg := '';
      cur := '';
      quoted := false;
    ELSIF ch = '(' AND NOT quoted AND cur IN ('', '-') THEN
      result := result || seg || ch;
      seg := '';
      cur := '';
      depth := depth + 1;
    ELSIF ch = ')' AND depth > 0 THEN
      result := result || orbit_tmp_shift_after_token(seg, cur) || ch;
      seg := '';
      cur := '';
      quoted := false;
      depth := depth - 1;
    ELSE
      cur := cur || ch;
      seg := seg || ch;
    END IF;
  END LOOP;
  RETURN result || orbit_tmp_shift_after_token(seg, cur);
END;
$fn$;
--> statement-breakpoint
-- 条件の木をたどり、「検索の書き方」の条件 (type = query) の値を書き換える。
CREATE FUNCTION orbit_tmp_shift_after_node(node jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $fn$
BEGIN
  IF node->>'type' = 'group' AND jsonb_typeof(node->'children') = 'array' THEN
    RETURN jsonb_set(node, '{children}', (
      SELECT coalesce(jsonb_agg(orbit_tmp_shift_after_node(child) ORDER BY ord), '[]'::jsonb)
      FROM jsonb_array_elements(node->'children') WITH ORDINALITY AS items(child, ord)
    ));
  END IF;
  IF node->>'type' = 'query' AND jsonb_typeof(node->'value') = 'string' THEN
    RETURN jsonb_set(node, '{value}', to_jsonb(orbit_tmp_shift_after(node->>'value')));
  END IF;
  RETURN node;
END;
$fn$;
--> statement-breakpoint
UPDATE "unified_folders"
SET "filters" = jsonb_set("filters", '{root}', orbit_tmp_shift_after_node("filters"->'root'))
WHERE jsonb_typeof("filters"->'root') = 'object'
  AND orbit_tmp_shift_after_node("filters"->'root') IS DISTINCT FROM "filters"->'root';
--> statement-breakpoint
DROP FUNCTION orbit_tmp_shift_after_node(jsonb);
--> statement-breakpoint
DROP FUNCTION orbit_tmp_shift_after(text);
--> statement-breakpoint
DROP FUNCTION orbit_tmp_shift_after_token(text, text);
