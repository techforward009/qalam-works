import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import AnalyticsProviders from "./components/AnalyticsProviders";
import SiteFrame from "./components/SiteFrame";
import { LanguageProvider } from "./lib/language-context";
import { ThemeProvider } from "./components/ThemeProvider";

// Fonts are served from public/fonts/ (copied from @fontsource at build time).
// next/font/local resolves paths relative to the source file (app/layout.tsx),
// so "../public/fonts/" points to the project-level public directory.
const inter = localFont({
  src: [
    { path: "../public/fonts/inter-latin-400.woff2", weight: "400" },
    { path: "../public/fonts/inter-latin-500.woff2", weight: "500" },
    { path: "../public/fonts/inter-latin-600.woff2", weight: "600" },
    { path: "../public/fonts/inter-latin-700.woff2", weight: "700" },
  ],
  variable: "--font-inter",
});

const naskh = localFont({
  src: [
    { path: "../public/fonts/naskh-400.woff2", weight: "400" },
    { path: "../public/fonts/naskh-500.woff2", weight: "500" },
    { path: "../public/fonts/naskh-600.woff2", weight: "600" },
    { path: "../public/fonts/naskh-700.woff2", weight: "700" },
  ],
  variable: "--font-naskh",
});

const amiri = localFont({
  src: [
    { path: "../public/fonts/amiri-400.woff2", weight: "400" },
    { path: "../public/fonts/amiri-700.woff2", weight: "700" },
  ],
  variable: "--font-amiri",
});

const vazirmatn = localFont({
  src: [
    { path: "../public/fonts/vazirmatn-400.woff2", weight: "400" },
    { path: "../public/fonts/vazirmatn-500.woff2", weight: "500" },
    { path: "../public/fonts/vazirmatn-700.woff2", weight: "700" },
  ],
  variable: "--font-vazirmatn",
});


export const metadata: Metadata = {
  metadataBase: new URL("https://www.qalamworks.com"),
  title: "Qalam Works — Professional Urdu Writing & Publishing Tools",
  description:
    "Professional Urdu writing tools: an Urdu text cleaner, Urdu proofreading support, a Roman Urdu converter, and an Urdu Unicode fixer with punctuation correction — plus Qalam Page: Urdu Editor for publication-ready work.",
  openGraph: {
    type: "website",
    url: "https://www.qalamworks.com",
    siteName: "Qalam Works",
    title: "Qalam Works — Professional Urdu Writing & Publishing Tools",
    description:
      "Urdu writing tools for text cleanup, proofreading, Roman Urdu conversion, Unicode correction, and publication preparation.",
    locale: "ur_PK",
    alternateLocale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Qalam Works — Professional Urdu Writing & Publishing Tools",
    description:
      "Clean Urdu text, proofread punctuation, convert Roman Urdu, and fix Unicode — professional writing tools from Qalam Works.",
  },
  icons: { icon: "/favicon.svg", shortcut: "/favicon.svg" },
  alternates: { canonical: "https://www.qalamworks.com" },
  robots: { index: true, follow: true },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ur" dir="rtl" suppressHydrationWarning>
      <head>
        {/* The site-wide language switch uses Mehr Nastaliq; preload it before the header paints. */}
        <link
          rel="preload"
          href="/fonts/MehrNastaliqWeb.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </head>
      <body className={`${inter.variable} ${naskh.variable} ${amiri.variable} ${vazirmatn.variable} antialiased min-h-screen flex flex-col`}>
        <LanguageProvider>
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            storageKey="qalam-theme"
            disableTransitionOnChange
          >
            <SiteFrame>{children}</SiteFrame>
          </ThemeProvider>
          <AnalyticsProviders />
        </LanguageProvider>
      </body>
    </html>
  );
}
