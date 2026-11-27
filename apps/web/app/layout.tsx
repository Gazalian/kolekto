import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Manrope } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

/*
 * Typography (Kolekto Brand Book, section 04): Manrope for brand and product,
 * JetBrains Mono only for reference numbers, account numbers and codes.
 * next/font downloads both at build time and serves them from this origin,
 * so a contributor's phone never calls a third party for a font.
 *
 * Manrope has no naira sign (U+20A6). The fallback stack below is where the
 * browser finds ₦ (Roboto / Noto on Android, SF on iOS, Segoe on Windows).
 */
const manrope = Manrope({
  subsets: ["latin", "latin-ext"],
  display: "swap",
  variable: "--font-manrope",
  fallback: ["Roboto", "Noto Sans", "Segoe UI", "system-ui", "sans-serif"],
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-jetbrains-mono",
  weight: ["400", "500"],
});

function siteUrl(): URL | undefined {
  const raw = process.env.NEXT_PUBLIC_SITE_URL || process.env.APP_BASE_URL;
  if (!raw) return undefined;
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

export const metadata: Metadata = {
  // Absolute URLs for the social card (WhatsApp needs them). APP_BASE_URL is the
  // origin the worker already uses for links in messages.
  metadataBase: siteUrl(),
  title: {
    default: "Kolekto",
    template: "%s · Kolekto",
  },
  description: "Collect money as a group. Everyone sees the record. Together, it adds up.",
  applicationName: "Kolekto",
  openGraph: {
    siteName: "Kolekto",
    type: "website",
    locale: "en_NG",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF7F2" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1A15" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${manrope.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
