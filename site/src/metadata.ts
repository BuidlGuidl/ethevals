import type { Metadata } from "next";
import { siteOrigin } from "./repo";

const description = "A practical benchmark on how models understand and operate on Ethereum.";

export function pageMetadata(title: string, pathname: string): Metadata {
  return {
    metadataBase: new URL(siteOrigin),
    title,
    description,
    openGraph: {
      title,
      description,
      url: pathname,
      images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "ETH Evals: A practical benchmark on how models understand and operate on Ethereum" }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/og-image.png"] },
    icons: { icon: "/favicon.ico" },
  };
}
