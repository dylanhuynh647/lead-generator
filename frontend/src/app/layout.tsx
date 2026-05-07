import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import localFont from "next/font/local";
import InteractiveBackground from "@/components/interactive-background";
import "./globals.css";

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-geist-sans",
  weight: "100 900",
});
const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "Lead Generator",
  description: "Review and draft targeted outreach for collected leads.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <div className="relative isolate min-h-screen text-[var(--foreground)]">
          <InteractiveBackground />
          <header className="sticky top-0 z-20 px-3 pt-3 sm:px-4">
            <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[rgba(6,15,33,0.72)] px-3 py-2 shadow-[0_18px_60px_rgba(2,6,18,0.32)] backdrop-blur-2xl sm:px-4">
              <Link
                href="/"
                className="group inline-flex min-w-0 items-center gap-3 rounded-xl px-2 py-1.5 transition hover:bg-white/[0.055]"
                aria-label="GWSConnect24 lead generator home"
              >
                <Image
                  src="/gwsconnect24-logo.svg"
                  alt="GWSConnect24"
                  width={220}
                  height={44}
                  priority
                  className="h-9 w-auto shrink-0 transition group-hover:brightness-110 sm:h-10"
                />
                <span className="hidden h-8 w-px bg-white/10 md:block" />
                <span className="hidden min-w-0 md:block">
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--accent)]">
                    Lead generator
                  </span>
                  <span className="block truncate text-xs text-white/58">
                    Query planning and outreach workspace
                  </span>
                </span>
              </Link>

              <nav
                aria-label="Primary navigation"
                className="flex shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.045] p-1 text-sm text-white/68 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
              >
                <Link
                  href="/"
                  className="rounded-lg px-3 py-2 font-medium transition hover:bg-white/8 hover:text-white"
                >
                  Workspace
                </Link>
                <Link
                  href="/lists"
                  className="rounded-lg px-3 py-2 font-medium transition hover:bg-white/8 hover:text-white"
                >
                  Lists
                </Link>
              </nav>
            </div>
          </header>
          <div className="relative z-10">{children}</div>
        </div>
      </body>
    </html>
  );
}
