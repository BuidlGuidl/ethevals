import { loadSkillsBoard } from "../../src/load";
import { pageMetadata } from "../../src/metadata";
import { splitSkills } from "../../src/split";
import { Skills } from "./skills";

// An experiment (ADR 0058), so search engines, the sitemap, and the files for agents leave it out, and it has no
// Markdown version to link.
export const metadata = { ...pageMetadata("Agent vs Agent + Skills · ETH Evals", "/skills/"), alternates: null, robots: { index: false } };

export default function Page() {
  return <Skills shell={splitSkills(loadSkillsBoard()).shell} />;
}
