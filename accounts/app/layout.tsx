import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Timeless Accounts",
  description: "Xero lookup — SOR / TCCS / TPM / TF",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
