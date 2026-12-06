import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Meme Radar Pro",
  description: "Kişisel Solana meme coin analiz terminali",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr">
      <body>{children}</body>
    </html>
  );
}