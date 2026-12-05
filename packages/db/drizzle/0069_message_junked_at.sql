ALTER TABLE "messages" ADD COLUMN "junked_at" timestamp with time zone;
--> statement-breakpoint
-- 迷惑メールのフォルダに入った時刻を、所在 (message_mailboxes) の追加に合わせて更新する。
--   迷惑メールのフォルダに入った → まだ付いていなければ今の時刻を入れる。
--   ごみ箱に入った              → 変えない (迷惑メールからごみ箱へ移しても残る)。
--   それ以外のフォルダに入った  → null に戻す (受信トレイへ戻した、迷惑メールではなかった)。
-- 所在は、利用者の移動 (API)、メールサーバーとの同期 (IMAP / Graph / POP3) のどれでも
-- message_mailboxes への挿入か mailbox_id の更新で作られるので、書き込む側は意識しなくてよい。
CREATE OR REPLACE FUNCTION orbit_track_message_junked() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  role mailbox_special_use;
BEGIN
  SELECT special_use INTO role FROM mailboxes WHERE id = NEW.mailbox_id;
  IF role = 'junk' THEN
    UPDATE messages SET junked_at = now()
      WHERE id = NEW.message_id AND junked_at IS NULL;
  ELSIF role IS DISTINCT FROM 'trash' THEN
    UPDATE messages SET junked_at = NULL
      WHERE id = NEW.message_id AND junked_at IS NOT NULL;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER message_mailboxes_track_junked
  AFTER INSERT OR UPDATE OF mailbox_id ON message_mailboxes
  FOR EACH ROW EXECUTE FUNCTION orbit_track_message_junked();
--> statement-breakpoint
-- すでに迷惑メールのフォルダにあるメールは、今の時刻で記録する (入った本当の時刻は分からない)。
UPDATE messages SET junked_at = now()
  WHERE junked_at IS NULL
    AND id IN (
      SELECT mm.message_id FROM message_mailboxes mm
        JOIN mailboxes b ON b.id = mm.mailbox_id
        WHERE b.special_use = 'junk'
    );
