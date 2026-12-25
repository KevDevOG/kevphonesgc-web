import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { VercelAnalytics } from "@/components/analytics/VercelAnalytics";
import { buildPublicMetadata, PUBLIC_PAGES, serializeJsonLd, siteJsonLd } from "@/lib/seo/public-seo";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Default of the pages without their own social preview.
const home = buildPublicMetadata(PUBLIC_PAGES.home);

export const metadata: Metadata = {
  metadataBase: new URL("https://kevphones.es"),
  title: {
    default: "Compra y vende iPhone en Gran Canaria | KevPhonesGC",
    template: "%s | KevPhonesGC",
  },
  description: PUBLIC_PAGES.home.description,
  applicationName: "KevPhonesGC",
  authors: [{ name: "KevPhonesGC" }],
  creator: "KevPhonesGC",
  category: "technology",
  manifest: "/manifest.webmanifest",
  icons: {
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "KevPhones Admin",
  },
  formatDetection: {
    telephone: false,
  },
  robots: {
    index: true,
    follow: true,
  },
  openGraph: home.openGraph,
  twitter: home.twitter,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="es"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(siteJsonLd) }}
        />
        {children}
        <VercelAnalytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
