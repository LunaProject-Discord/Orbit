package jp.lunaproject.orbit.mail;

import static org.junit.Assert.assertEquals;

import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

/** 「メール」のウィジェットに出すフォルダを選ぶ画面の行と、フォルダごとの控えの名前。 */
public class MailSourcesTest {

    private static String outline(List<MailSources.Row> rows) {
        StringBuilder text = new StringBuilder();
        for (MailSources.Row row : rows) {
            if (row.divider) text.append("---\n");
            if (row.category != null) text.append("# ").append(row.category).append('\n');
            if (row.key == null) {
                if (row.title != null) text.append("## ").append(row.title).append(" / ").append(row.detail).append('\n');
            } else {
                text.append("  ".repeat(row.depth)).append(row.key).append(' ').append(row.title).append('\n');
            }
        }
        return text.toString();
    }

    @Test
    public void カテゴリの名前は初めにだけ出し終わりに線を引く() throws Exception {
        JSONObject json = new JSONObject(
            "{\"groups\":[" +
                "{\"category\":null,\"title\":null,\"detail\":null,\"items\":[{\"key\":\"inbox\",\"title\":\"すべて\",\"role\":\"inbox\",\"depth\":0}]}," +
                "{\"category\":\"会社\",\"title\":null,\"detail\":null,\"items\":[{\"key\":\"unified:1\",\"title\":\"請求\",\"role\":\"unified\",\"depth\":0}]}," +
                "{\"category\":\"会社\",\"title\":\"仕事\",\"detail\":\"a@example.com\",\"items\":[" +
                "{\"key\":\"mailbox:1\",\"title\":\"受信トレイ\",\"role\":\"inbox\",\"depth\":0},{\"key\":\"mailbox:2\",\"title\":\"子\",\"role\":null,\"depth\":1}]}," +
                "{\"category\":null,\"title\":\"b@example.com\",\"detail\":null,\"items\":[{\"key\":\"mailbox:3\",\"title\":\"受信トレイ\",\"role\":\"inbox\",\"depth\":0}]}" +
                "]}"
        );
        assertEquals(
            "inbox すべて\n# 会社\nunified:1 請求\n## 仕事 / a@example.com\nmailbox:1 受信トレイ\n  mailbox:2 子\n" +
                "---\n## b@example.com / null\nmailbox:3 受信トレイ\n",
            outline(MailSources.rows(json))
        );
    }

    @Test
    public void 形の違う応答は空にする() {
        assertEquals(0, MailSources.rows(new JSONObject()).size());
    }

    @Test
    public void 選んでいないウィジェットは今までの控えを使う() {
        assertEquals("mail", MailSources.dataKey(null));
        assertEquals("mail:starred", MailSources.dataKey("starred"));
    }
}
