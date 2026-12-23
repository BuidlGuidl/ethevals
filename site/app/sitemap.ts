import type { MetadataRoute } from "next";
import { pagePaths, siteOrigin } from "../src/repo";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  return pagePaths.map((page) => ({ url: siteOrigin + page }));
}
