package jp.lunaproject.orbit.mail;

import android.appwidget.AppWidgetProvider;

/** ウィジェットの種類。 */
enum WidgetKind {
    MAIL("mail", MailWidget.class),
    AGENDA("agenda", AgendaWidget.class),
    /** 「予定」と同じ内容から 1 件を選ぶので、控えも同じものを使う。 */
    NEXT_EVENT("agenda", NextEventWidget.class),
    MONTH("month", MonthWidget.class);

    /** 控え (WidgetStore) の名前。同じ名前の種類は、取得した内容を共有する。
     *  月のカレンダーは、さらに月ごとに分ける (MonthWidget.key)。 */
    final String key;
    final Class<? extends AppWidgetProvider> provider;

    WidgetKind(String key, Class<? extends AppWidgetProvider> provider) {
        this.key = key;
        this.provider = provider;
    }
}
