"use client";

import { useEffect, useState } from "react";
import { isAdminConsolePath } from "@/lib/admin-route";
import AdminPage from "./admin/page";
import Home from "./page";

/**
 * Next.js が知らないパスで出す画面。画面はパス (/mail/…、/calendar/…、/settings/…、/admin/… など) を
 * 自分で読み取るので、ここでも同じ画面を出す (/admin/… は管理画面、それ以外は最初の画面)。
 *
 * 知らないパスに "/" や "/admin" の画面を返すのは、本来は配信する側の役目 (本番の Caddy、
 * サービスワーカー、Tauri / Capacitor)。それが無い場所 (`next dev` や、404.html しか
 * 返さない置き場) でも同じ URL で開けるように、404 の画面もアプリにしておく。
 */
export default function NotFound() {
  // 静的に書き出した 404.html と食い違わないよう、パスは読み込み後に読む。
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => setAdmin(isAdminConsolePath(window.location.pathname)), []);
  if (admin === null) return null;
  return admin ? <AdminPage /> : <Home />;
}
