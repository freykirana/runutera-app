import type { Metadata } from "next";
import { Archivo, IBM_Plex_Mono, Public_Sans } from "next/font/google";
import Toaster from "@/components/Toast";
import "./globals.css";

const publicSans = Public_Sans({ variable: "--font-public-sans", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], weight: "800" });
const plexMono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: { default: "Runutera", template: "%s · Runutera" },
  // Kalimat hero Beranda
  description: "Runutera mencatat setiap perpindahan berkas dari pengajuan hingga hasil dikonfirmasi instansi, tanpa perlu datang berulang kali ke loket untuk menanyakan kabar.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="id" data-scroll-behavior="smooth" className={`${publicSans.variable} ${archivo.variable} ${plexMono.variable} antialiased`}>
      <body style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>{children}<Toaster /></body>
    </html>
  );
}
