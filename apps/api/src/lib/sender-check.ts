import {
  type AuthResults,
  SENDER_CHECK_VERSION,
  type SenderCheck,
} from "@orbit/core";
import { type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/**
 * 保存済みの送信元の確認結果 (messages.sender_check) を、いまの決まりで作ったものだけ返す。
 *
 * 信頼する判定サーバー (authserv-id) との照合を入れる前に保存した結果は、差出人が書いた偽の
 * Authentication-Results を拾っていたかもしれないので使わない (docs/sender-auth.md)。
 * 古い結果は null (= まだ確認していない) として返し、端末が開いたときや一覧に見えたときに
 * 取り直しを頼む (POST /v1/messages/prefetch、詳細の取得)。
 */
export function currentSenderCheck(
  senderCheck: AnyPgColumn,
): SQL<SenderCheck | null> {
  return sql<SenderCheck | null>`case when ${senderCheck}->>'version' = ${String(SENDER_CHECK_VERSION)} then ${senderCheck} else null end`;
}

/** currentSenderCheck と同じ条件で、認証結果 (messages.auth_results) も古いものは返さない。 */
export function currentAuthResults(
  authResults: AnyPgColumn,
  senderCheck: AnyPgColumn,
): SQL<AuthResults | null> {
  return sql<AuthResults | null>`case when ${senderCheck}->>'version' = ${String(SENDER_CHECK_VERSION)} then ${authResults} else null end`;
}

/** 確認結果が無いか古いメール (取り直しを頼む対象)。 */
export function senderCheckStale(senderCheck: AnyPgColumn): SQL {
  return sql`(${senderCheck}->>'version') is distinct from ${String(SENDER_CHECK_VERSION)}`;
}

/**
 * 判定結果が無いメールのうち、取り直しの候補 (@orbit/core の authRecheckCandidate)。
 * 見られたときに同期ワーカーへ頼み、取り直すかはワーカーがアカウントごとに決める。
 */
export function authRecheckCandidate(
  authResults: AnyPgColumn,
  senderCheck: AnyPgColumn,
): SQL {
  return sql`(${authResults} is null and ${senderCheck}->>'version' = ${String(SENDER_CHECK_VERSION)} and (not (${senderCheck} ? 'ignoredAuthservId') or jsonb_typeof(${senderCheck}->'ignoredAuthservId') = 'string'))`;
}

/**
 * 組織内のメールかをまだ調べていないメール (@orbit/core の internalRecheckNeeded と同じ条件)。
 * Microsoft のアカウントで、差出人のドメインがアカウントのドメインと同じ、確認済みでも不合格でも
 * ないメール。見られたときに同期ワーカーへ頼み、一度だけヘッダーを取り直してもらう
 * (調べた結果は sender_check.internal に残るので、次からは当てはまらない)。
 */
export function internalRecheckCandidate(columns: {
  senderCheck: AnyPgColumn;
  from: AnyPgColumn;
  provider: AnyPgColumn;
  imapHost: AnyPgColumn;
  email: AnyPgColumn;
}): SQL<boolean> {
  const { senderCheck, from, provider, imapHost, email } = columns;
  return sql<boolean>`(${senderCheck}->>'version' = ${String(SENDER_CHECK_VERSION)}
    and not (${senderCheck} ? 'internal')
    and ${senderCheck}->>'verified' = 'false'
    and not (${senderCheck}->'warnings' ?| array['dmarc_fail', 'auth_fail'])
    and (${provider} = 'microsoft' or lower(coalesce(${imapHost}, '')) ~ '(^|\\.)(office365|outlook|hotmail|live)\\.com\\.?$')
    and split_part(${email}, '@', 2) <> ''
    and lower(split_part(${from}->0->>'address', '@', 2)) = lower(split_part(${email}, '@', 2)))`;
}
