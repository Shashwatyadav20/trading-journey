import type { Metadata } from "next";
import { RootProviders } from "@/components/providers/RootProviders";
import "./globals.css";

export const metadata: Metadata = {
  title: "Trading Journey | Professional Dark Terminal",
  description: "Next-gen trading journal, analytics, and strategy tracking terminal",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className="dark h-full antialiased"
    >
      <body className="min-h-full flex flex-col bg-[#090d16] text-slate-100 selection:bg-cyan-500/30 selection:text-cyan-200">
        <RootProviders>{children}</RootProviders>
      </body>
    </html>
  );
}
