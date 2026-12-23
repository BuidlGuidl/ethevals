import type { Metadata } from "next";
import { markdownPath, siteOrigin } from "./repo";

export const description = "Measuring how well models understand and operate on Ethereum, in practical environments with the harnesses builders use.";

export function pageMetadata(title: string, pathname: string): Metadata {
  return {
    metadataBase: new URL(siteOrigin),
    title,
    description,
    alternates: { types: { "text/markdown": markdownPath(pathname) } },
    openGraph: {
      title,
      description,
      url: pathname,
      images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "ETH Evals: The Open Benchmark for AI on Ethereum" }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/og-image.png"] },
    icons: { icon: "/favicon.ico" },
  };
}
