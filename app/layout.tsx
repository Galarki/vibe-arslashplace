import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import ServiceWorker from "@/components/ServiceWorker";
import { THEME_COLOR } from "@/lib/theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ARslashplace",
  description: "A shared, real-time voxel canvas on the real world, in 3D and AR.",
  applicationName: "ARslashplace",
  // iOS: open full-screen from the home screen (there is no install prompt there).
  appleWebApp: { capable: true, title: "ARslashplace", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: THEME_COLOR,
  // Draw under the phone's notch and rounded corners too; the HUD keeps its
  // controls clear with env(safe-area-inset-*) paddings, which need this.
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
