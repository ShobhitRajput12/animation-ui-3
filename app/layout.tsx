import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Neon Particle Core",
  description: "Fullscreen cinematic neon particle core scene."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
