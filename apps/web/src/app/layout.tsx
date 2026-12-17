import type { Metadata, Viewport } from "next";
import "gen-interface-jp/400.css";
import "gen-interface-jp/500.css";
import "gen-interface-jp/600.css";
import "gen-interface-jp/700.css";
import "gen-interface-jp/display-600.css";
import "gen-interface-jp/display-700.css";
import "./globals.css";
import { AppAutofillGuard } from "@/components/app-autofill-guard";
import { AppPageZoomGuard } from "@/components/app-page-zoom-guard";
import { AppUpdateBoot } from "@/components/app-update-boot";
import { AuthGate, AuthProvider } from "@/components/auth-provider";
import { DesktopBoot } from "@/components/desktop/desktop-boot";
import { DesktopTextContextMenu } from "@/components/desktop/text-context-menu";
import { DesktopTitleBar } from "@/components/desktop/title-bar";
import { ImeEnterGuard } from "@/components/ime-enter-guard";
import { NativeBoot } from "@/components/native-boot";
import { OfflineBoot } from "@/components/offline-boot";
import { PreferencesEffect } from "@/components/preferences-effect";
import { ScrollbarHover } from "@/components/scrollbar-hover";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FAVICON_SCRIPT } from "@/lib/favicon";
import { DESKTOP_SCROLLBARS_SCRIPT } from "@/lib/scrollbar-hover";
import { THEME_SCRIPT } from "@/lib/theme";

export const metadata: Metadata = {
  // タブの題名は画面ごとに変える (lib/page-title.ts)。読み込み直後の「Orbit」は下の head に書く。
  applicationName: "Orbit",
  description: "複数の端末でリアルタイムに同期するメールアプリ",
  // タブのアイコン (ファビコン) は画面ごとに切り替えるので、下の head の FAVICON_SCRIPT で入れる。
  // apple-icon.png だけは app/ に置いて Next.js に入れさせる。
  manifest: "/manifest.webmanifest",
  appleWebApp: { title: "Orbit", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  // スマホで画面全体が拡大されないようにする (本文と PDF は画面側で受け取って、それだけを拡大する)。
  // iOS の Safari はこの指定を無視するので、AppPageZoomGuard で GestureEvent も止める。
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // THEME_SCRIPT が描画前に html の class を書き換えるため、差分の警告を抑える。
    <html
      lang="ja"
      className="h-full font-sans antialiased"
      suppressHydrationWarning
    >
      <head>
        <title>Orbit</title>
        {/*
          タブのアイコン。FAVICON_SCRIPT が URL のパスに合わせた link を入れ、React が動き出したら
          lib/page-title.ts が開いている画面に合わせて書き換える (link を React で描かない理由は lib/favicon.ts)。
        */}
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 自前の固定の文字列だけを入れる。
          dangerouslySetInnerHTML={{ __html: FAVICON_SCRIPT }}
        />
        {/* テーマの色は、描画前に決める (後から変えると一瞬ライトで描かれてしまう)。 */}
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 自前の固定の文字列だけを入れる。
          dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
        />
        {/* スクロールバーの種類は、描画前に決める (後から変えると幅が変わって中身がずれる)。 */}
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 自前の固定の文字列だけを入れる。
          dangerouslySetInnerHTML={{ __html: DESKTOP_SCROLLBARS_SCRIPT }}
        />
      </head>
      <body className="flex min-h-full flex-col">
        <OfflineBoot />
        <PreferencesEffect />
        <ScrollbarHover />
        <ThemeProvider>
          <NativeBoot />
          <DesktopBoot />
          <DesktopTitleBar />
          <DesktopTextContextMenu />
          <AuthProvider>
            <TooltipProvider>
              <AuthGate>{children}</AuthGate>
            </TooltipProvider>
            <Toaster />
          </AuthProvider>
        </ThemeProvider>
        <AppUpdateBoot />
        <AppAutofillGuard />
        <ImeEnterGuard />
        <AppPageZoomGuard />
      </body>
    </html>
  );
}
