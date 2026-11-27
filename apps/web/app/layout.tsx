import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import "./globals.css";

/*
 * Typography (Kolekto Brand Book, section 04): Manrope for brand and product,
 * JetBrains Mono only for reference numbers, account numbers and codes.
 *
 * Both are committed to the repo (app/fonts, SIL Open Font License) and served
 * from this origin by next/font/local: no request to a font CDN from a
 * contributor's phone, and no network needed at build time (an offline CI
 * build would fail with next/font/google). Subset to Latin, Latin Extended
 * (incl. Yoruba ẹ and ọ), punctuation and currency; see docs/brand/README.md.
 *
 * Manrope has no naira sign (₦), no ṣ and no combining tone marks. The
 * fallback stack below is where the browser finds them (Roboto / Noto on
 * Android, SF on iOS, Segoe on Windows).
 */
const manrope = localFont({
  src: "./fonts/Manrope-Variable.woff2",
  weight: "200 800",
  display: "swap",
  variable: "--font-manrope",
  fallback: ["Roboto", "Noto Sans", "Segoe UI", "system-ui", "sans-serif"],
});

const jetbrainsMono = localFont({
  src: "./fonts/JetBrainsMono-Variable.woff2",
  weight: "100 800",
  display: "swap",
  variable: "--font-jetbrains-mono",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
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
