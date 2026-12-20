import type { Metadata } from 'next';
import { Inter, JetBrains_Mono, Playfair_Display } from 'next/font/google';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.css';
import './globals.css';
import "./assets/main.css";
import "slick-carousel/slick/slick.css";
import ScrollToTop from "@/app/components/footer/ScrollToTop";

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
});

// Serif for the Super Admin headings.
const playfair = Playfair_Display({
  subsets: ['latin'],
  weight: ['600', '700'],
  variable: '--font-display',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'Insurigence - Insurance Placement Intelligence',
  description: 'Smarter placement decisions for insurance agencies. Evaluate risks, find carriers, and create professional proposals.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className={`${inter.variable} ${playfair.variable} ${jetbrainsMono.variable} font-sans antialiased`}>
        {children}
        <ScrollToTop />
      </body>
    </html>
  );
}
