import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Agora — Ethical Dilemma Arena",
  description: "See how every AI model votes on moral dilemmas",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}<span className="watermark">powered by flexrouter</span></body>
    </html>
  );
}
