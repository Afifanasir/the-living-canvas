import type { Metadata, Viewport } from "next";
import { Cinzel, EB_Garamond, Geist, Pinyon_Script, Playfair_Display_SC } from "next/font/google";
import Script from "next/script";
import "./globals.css";

// Google Analytics (property "Afifa's gallery", stream "The Living Canvas"). Loaded once the page is idle so it never
// competes with the opening scene; room changes are counted by GA's own history tracking.
const GA_ID = "G-JDN9KFWQPV";

const sans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
// Classical Roman capitals paired with a copperplate script, like an engraved invitation.
const display = Cinzel({ variable: "--font-cinzel", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
// The title capitals (CANVAS, TO THE GALLERY): a high-contrast engraved serif.
const caps = Playfair_Display_SC({ variable: "--font-playfair-sc", subsets: ["latin"], weight: "400" });
const script = Pinyon_Script({ variable: "--font-pinyon", subsets: ["latin"], weight: "400" });
// Body text on museum cards: Cinzel is capitals-only, so paragraphs use a classic book serif.
const serif = EB_Garamond({ variable: "--font-garamond", subsets: ["latin"], style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: "The Living Canvas",
  description: "An interactive museum where the people in great paintings speak.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b0806",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${display.variable} ${script.variable} ${serif.variable} ${caps.variable} antialiased`}>
      <body className="font-sans">
        {children}
        <Script src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`} strategy="lazyOnload" />
        <Script id="ga" strategy="lazyOnload">
          {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());gtag("config","${GA_ID}");`}
        </Script>
      </body>
    </html>
  );
}
