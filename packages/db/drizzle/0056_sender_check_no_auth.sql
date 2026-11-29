-- 送信元の確認結果に「認証なし (no_auth)」を足した。判定サーバーの結果はあるのに、どの認証
-- (DMARC・SPF・DKIM・Microsoft の総合判定) にも合格していない保存済みのメールに、注意を付け直す
-- (@orbit/core の checkSender と同じ条件)。当てはまる行だけを書き換える。
UPDATE messages
SET sender_check = jsonb_set(
  sender_check,
  '{warnings}',
  '["no_auth"]'::jsonb || coalesce(sender_check->'warnings', '[]'::jsonb)
)
WHERE sender_check->>'version' = '2'
  AND auth_results IS NOT NULL
  AND coalesce((sender_check->>'verified')::boolean, false) = false
  AND NOT coalesce(sender_check->'warnings', '[]'::jsonb) ?| array['dmarc_fail', 'auth_fail', 'no_auth']
  AND coalesce("from"->0->>'address', '') LIKE '%_@_%'
  AND coalesce(auth_results->'dmarc'->>'result', '') <> 'pass'
  AND coalesce(auth_results->'spf'->>'result', '') <> 'pass'
  AND coalesce(auth_results->'compauth'->>'result', '') <> 'pass'
  AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(coalesce(auth_results->'dkim', '[]'::jsonb)) AS dkim
    WHERE dkim->>'result' = 'pass'
  );
