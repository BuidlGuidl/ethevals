import { pillars } from "../../src/board";
import { pageMetadata } from "../../src/metadata";
import { names } from "../../src/labels";
import { repo, runGuideUrl } from "../../src/repo";
import { PipelineDiagram, RunDiagram } from "../../components/diagrams";

export const metadata = pageMetadata("How it works · ETH Evals", "/how-it-works/");
const scope = {
  knowledge: "Questions about Ethereum. Each model runs with its harness and in a model-only baseline (no harness, no tools, no internet) so the board shows both the score and harness uplift.",
  build: "The model writes contracts, frontends, or backends in a real environment. Automated tests or a judge run what it built.",
  act: "The model transacts on a fresh local chain or a fork. Tests verify what actually changed onchain.",
  security: "The model audits real smart contract codebases and writes a report. A judge checks which known vulnerabilities it found and explained.",
};
const evalFiles = [
  ["├──", "task.toml", "settings, description, pillar, topic, and stack"],
  ["├──", "instruction.md", "the instruction the model receives"],
  ["├──", "environment/", ""],
  ["│   ├──", "Dockerfile", "the tools and starting files"],
  ["│   └──", "docker-compose.yaml", "optional sidecars, such as a chain"],
  ["├──", "tests/", ""],
  ["│   ├──", "test.sh", "the verifier that writes named checks"],
  ["│   └──", "judge.toml", "optional RewardKit questions for a judge"],
  ["└──", "solution/", "solve.sh, which the oracle runs"],
];

export default function Page() {
  return <main id="main" className="page how-page">
    <header className="how-hero">
      <h1>How ETH Evals tests models on Ethereum</h1>
      <p className="lead">A practical benchmark on how models understand and operate on Ethereum. Every pillar runs each model with a harness, and every task, check, and trajectory is open to inspect.</p>
    </header>
    <section id="hw-pillars" className="how-section"><div className="how-head"><p className="eyebrow">What we measure</p><h2>Four pillars</h2>
      <p>Every task sits in one of four pillars. All four run each model inside a real coding harness, and Knowledge also runs model-only to measure how much the harness lifts the score.</p></div>
      <ol className="pillars-grid">{pillars.map((pillar) => <li key={pillar}><h3>{names[pillar]}</h3><p>{scope[pillar]}</p></li>)}</ol>
      <div className="how-modes"><h3>How we run models</h3>
        <div className="modes-grid">
          <article className="model-only"><p className="eyebrow">Model only · Knowledge baseline</p><h3>What does the model know alone?</h3>
            <p>Each Knowledge question also runs in one direct call with no harness, no tools, and no internet. Comparing that baseline against the harness score gives each model&apos;s harness uplift.</p></article>
          <article><p className="eyebrow">Agent · All four pillars</p><h3>How well does the model work with a harness?</h3>
            <p>Each model runs in the coding harness a builder is most likely to use it with (such as Claude Code, Codex, or OpenCode) at real-user defaults, fixing only headless integration bugs. Every row discloses its harness and effort, and multiple harnesses for the same model can sit side by side.</p></article>
          <article><p className="eyebrow">Agent + Skills · Coming soon</p><h3>Do additional Ethereum skills help?</h3>
            <p>The same models and harnesses, plus additional Ethereum skills. Comparing the two isolates the lift from curated skills.</p></article>
        </div>
      </div>
    </section>
    <section id="hw-run" className="how-section"><div className="how-head"><p className="eyebrow">Inside one trial</p><h2>One task, start to finish</h2>
      <p>Take one Act task: &quot;send tokens to the recipient.&quot; Here is what happens when the model runs in its harness.</p></div>
      <figure className="diagram-figure"><RunDiagram /></figure>
      <div className="rules"><h3>Rules every trial follows</h3><ul>
        <li><b>Tests arrive after the agent stops.</b> Harbor starts a separate verifier, or checks a live sidecar in the container.</li>
        <li><b>No shortcuts on the chain.</b> Chain controls, like setting a balance by hand, are blocked by the RPC filter.</li>
        <li><b>Judging starts after the agent stops.</b> The verifier and the LLM judge only look after the agent stops.</li>
        <li><b>Results stay tied to what made them.</b> Instruction or environment changes rerun trials. Check changes regrade saved work when possible.</li>
      </ul></div>
    </section>
    <section id="hw-eval" className="how-section"><div className="how-head"><p className="eyebrow">Inside a task</p><h2>A task is a folder</h2>
      <p>Each Harbor task declares its instruction, environment, verifier, and solution.</p></div>
      <div className="eval-tree" aria-label="Task folder contents"><div className="eval-tree-root">tasks/&lt;name&gt;/</div>
        <ul>{evalFiles.map(([branch, name, comment]) => <li key={name} className={[
          branch.startsWith("│") ? "eval-tree-child" : "",
          branch.startsWith("│") && branch.includes("└") ? "eval-tree-child-last" : "",
          name === "environment/" || name === "tests/" ? "eval-tree-parent" : "",
        ].filter(Boolean).join(" ")}>
          <span className="eval-tree-file"><span className="eval-tree-branch" aria-hidden="true">{branch} </span>{name}</span>
          {comment && <span className="eval-tree-comment"># {comment}</span>}
        </li>)}</ul>
      </div>
      <p className="how-intro">Chain setup is a Forge script and the tests are Forge tests, so an Ethereum developer writes them the way they already work.</p>
    </section>
    <section id="hw-pipe" className="how-section"><div className="how-head"><p className="eyebrow">The pipeline</p><h2>One pull request starts everything</h2>
      <p>A new model is one line of config, so it can be tested the day it launches. New tasks run after merge. Instruction or environment changes rerun trials; check changes regrade saved work when possible.</p></div>
      <figure className="diagram-figure"><PipelineDiagram /></figure>
    </section>
    <section id="hw-add" className="how-add">
      <div><p>Want to test your own models or tasks locally, or add a new Ethereum task to the benchmark?</p></div>
      <div className="how-add-actions">
        <a className="button" href={runGuideUrl} target="_blank" rel="noreferrer">Run locally on your own models &amp; tasks ↗</a>
        <a className="button" href={`${repo}/blob/main/docs/add-a-task.md`} target="_blank" rel="noreferrer">Add a task →</a>
      </div>
    </section>
  </main>;
}
