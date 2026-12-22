// PROTOTYPE-SHORTCUT: throwaway visual exploration for /how-it-works/
import { pageMetadata } from "../../src/metadata";
import { HowItWorksPrototype } from "./prototype";

export const metadata = pageMetadata("How it works · ETH Evals", "/how-it-works/");

export default function Page() {
  return <HowItWorksPrototype />;
}
