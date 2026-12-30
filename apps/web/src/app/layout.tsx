import type { Metadata, Viewport } from "next";
import "./globals.css";
import { WebApp } from "./WebApp";

export const metadata: Metadata = {
  title: "Hetal Homemade's ERP",
  description: "Orders, kitchen sheet, packing and dispatch",
  robots: { index: false, follow: false },
};

/**
 * `viewportFit` lets the screens reach under a notch and keep clear of it with `env(safe-area-inset-*)`;
 * `interactiveWidget` makes Android shrink the page for the keyboard, so the field being typed stays in view.
 */
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content", themeColor: "#f7941d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="h-dvh overflow-hidden antialiased">
        {/* Mounted here, not in the page: a page is built afresh for every address, which would drop messages and state. */}
        <WebApp />
        {children}
      </body>
    </html>
  );
}
