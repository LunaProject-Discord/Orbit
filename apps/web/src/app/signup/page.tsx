"use client";

import { RegisterPage } from "@/components/register-page";

/** 招待なしの新規登録 (管理者がインスタンスを公開しているサーバーだけ)。 */
export default function SignUpPage() {
  return <RegisterPage mode="open" />;
}
