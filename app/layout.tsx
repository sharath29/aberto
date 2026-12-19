import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { GeistSans } from "geist/font/sans";
import { Cinzel, Instrument_Serif } from "next/font/google";
import "./globals.css";

const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-instrument" });
// The logo's wordmark face.
const brand = Cinzel({ subsets: ["latin"], weight: "700", variable: "--font-cinzel" });

export const metadata: Metadata = { title: "Aberto", description: "An agent that keeps working your account." };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${serif.variable} ${brand.variable}`}>
      <body className="font-sans">{process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ? <ClerkProvider>{children}</ClerkProvider> : children}</body>
    </html>
  );
}
