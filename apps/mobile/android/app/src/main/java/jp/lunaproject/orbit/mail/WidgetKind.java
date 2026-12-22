package jp.lunaproject.orbit.mail;

import android.appwidget.AppWidgetProvider;

/** ウィジェットの種類。 */
enum WidgetKind {
    MAIL("mail", MailWidget.class),
    AGENDA("agenda", AgendaWidget.class),
    MONTH("month", MonthWidget.class);

    /** 控え (WidgetStore) の名前。月のカレンダーは月ごとに分ける (MonthWidget.key)。 */
    final String key;
    final Class<? extends AppWidgetProvider> provider;

    WidgetKind(String key, Class<? extends AppWidgetProvider> provider) {
        this.key = key;
        this.provider = provider;
    }
}
