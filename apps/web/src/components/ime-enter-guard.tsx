"use client";

import { useEffect } from "react";
import { startImeEnterGuard } from "@/lib/ime";

/** 変換を確定した Enter でフォームが送られないようにする (lib/ime.ts)。 */
export function ImeEnterGuard() {
  useEffect(() => startImeEnterGuard(window), []);
  return null;
}
