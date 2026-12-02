"use client";

import { AdminConsole } from "@/components/admin/admin-console";
import { useOrbitPageTitle } from "@/lib/page-title";

/** 管理画面。一般の利用者とは別の、管理者のアカウントでログインする。 */
export default function AdminPage() {
  useOrbitPageTitle("管理画面");
  return <AdminConsole />;
}
