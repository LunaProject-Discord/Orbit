"use client";

import {
  CircleCheckIcon,
  InfoIcon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useTheme } from "@/components/theme-provider";
import { Spinner } from "@/components/ui/spinner";

/**
 * 画面の下に重ねて出す知らせ (トースト) の置き場。知らせはすべてここに出す。
 * 出す側は components/mail/toasts.tsx の関数を使う。
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedTheme = "light" } = useTheme();

  return (
    <Sonner
      theme={resolvedTheme}
      className="toaster group"
      position="bottom-center"
      // 知らせが重なったときも、畳まずにすべて読めるようにする。
      expand
      // スマホ幅では、右下の「作成」ボタンに重ならない高さに出す。
      mobileOffset={{ bottom: 88, left: 12, right: 12 }}
      icons={{
        success: <CircleCheckIcon className="size-3.5" />,
        info: <InfoIcon className="size-3.5" />,
        warning: <TriangleAlertIcon className="size-3.5" />,
        error: <OctagonXIcon className="size-3.5" />,
        loading: <Spinner className="size-3.5" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          // sonner の既定 (356px) では、ボタンの付いた知らせの文が何行にも折り返すので広げる。
          // 狭い画面では、左右に 16px ずつ空けた幅に収める。
          "--width": "min(440px, calc(100vw - 24px))",
          "--padding": "10px 12px",
        } as React.CSSProperties
      }
      toastOptions={{
        closeButtonAriaLabel: "閉じる",
        classNames: {
          toast:
            "cn-toast gap-2! font-sans! text-xs! shadow-lg! sm:text-[13px]!",
          // ボタンは、指でも押しやすい大きさにする。
          actionButton:
            "h-7! shrink-0! rounded-md! px-2.5! font-semibold! text-xs! pointer-coarse:h-8! pointer-coarse:px-3!",
          cancelButton:
            "h-7! shrink-0! rounded-md! px-2.5! text-xs! pointer-coarse:h-8! pointer-coarse:px-3!",
          closeButton: "size-4.5! pointer-coarse:size-6!",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
