"use client";

import { AdminSetup } from "@/components/admin/admin-setup";
import { useOrbitPageTitle } from "@/lib/page-title";

/** 初回セットアップ (管理者が 1 人もいないときに、最初の管理者を作る)。 */
export default function AdminSetupPage() {
  useOrbitPageTitle("管理画面");
  return <AdminSetup />;
}
