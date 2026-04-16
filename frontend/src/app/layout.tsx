import type { Metadata } from "next";
import Image from "next/image";
import localFont from "next/font/local";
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
        <div className="min-h-screen text-[var(--foreground)]">
          <header className="sticky top-0 z-20 border-b border-white/10 bg-[rgba(6,15,33,0.88)] backdrop-blur-xl">
            <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
              <div className="flex items-center gap-3">
                <Image
                  src="/gwsconnect24-logo.svg"
                  alt="GWSConnect24"
                  width={220}
                  height={44}
                  priority
                  className="h-10 w-auto shrink-0"
                />
                <div className="hidden min-[640px]:block">
                  <p className="text-sm font-semibold tracking-[0.24em] text-[var(--accent)] uppercase">
                    Lead generator
                  </p>
                  <p className="text-xs text-white/65">
                    Draft outreach, then review before sending.
                  </p>
                </div>
              </div>

              <div className="rounded-full border border-[rgba(245,184,0,0.3)] bg-[rgba(245,184,0,0.08)] px-3 py-1 text-xs font-medium text-white/80">
                Human review required
              </div>
            </div>
          </header>
          {children}
        </div>
      </body>
    </html>
  );
}
