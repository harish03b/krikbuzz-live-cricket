import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Krikbuzz Live - Real-Time Cricket Match Center",
  description: "Live ball-by-ball scores, over predictions, fan chat, and grounded AI commentary.",
  manifest: "/manifest.json",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased bg-[#090d16] text-slate-100">{children}</body>
    </html>
  );
}
