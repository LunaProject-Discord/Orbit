-- DMARC の header.from が差出人の組織のドメイン (updates@e.stripe.com に対する stripe.com) の
-- 合格も、確認済みにするようにした (@orbit/core の checkSender)。Gmail はサブドメインの差出人でも、
-- 組織のドメインの方針で判定したときは header.from に組織のドメインを書く。
-- 保存済み (版 2) のメールのうち、DMARC に合格し header.from が差出人のドメインの親であるものを
-- 確認済みにし、DMARC の合格があれば付かない注意 (auth_fail) を外す。当てはまる行だけを書き換える。
-- SQL では公開の末尾 (co.jp など) を判別できないが、auth_results は信頼する判定サーバーの結果だけで、
-- 判定サーバーは header.from に差出人のドメインかその組織のドメインしか書かないので、親であることで足りる。
UPDATE messages
SET sender_check = jsonb_set(
  jsonb_set(sender_check, '{verified}', 'true'::jsonb),
  '{warnings}',
  coalesce(
    (
      SELECT jsonb_agg(warning)
      FROM jsonb_array_elements(coalesce(sender_check->'warnings', '[]'::jsonb)) AS warning
      WHERE warning <> '"auth_fail"'::jsonb
    ),
    '[]'::jsonb
  )
)
WHERE sender_check->>'version' = '2'
  AND coalesce((sender_check->>'verified')::boolean, false) = false
  AND auth_results->'dmarc'->>'result' = 'pass'
  AND position('.' in coalesce(auth_results->'dmarc'->>'domain', '')) > 0
  AND lower(substring(coalesce("from"->0->>'address', '') from '@([^@]+)$'))
    LIKE '%.' || (auth_results->'dmarc'->>'domain');
