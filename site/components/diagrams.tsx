// PROTOTYPE-SHORTCUT: throwaway visual exploration for /how-it-works/
import { marks } from "../app/how-it-works/marks";
import { FileText, Cpu, ShieldCheck, GitMerge, Terminal, GitPullRequest, Table2, Database, Bot, Box, Scale, type LucideIcon } from "lucide-react";

type Node = { id: string; x: number; y: number; width?: number; height?: number; title: string; titleLines?: string[]; lines: string[]; icon: LucideIcon; kind?: "auto" | "dest"; container?: boolean; files?: string[]; note?: string; noteLines?: string[] };
function DiagramNode({ node }: { node: Node }) {
  const Icon = node.icon;
  return <g className={`diagram-node ${node.kind ?? "phase"}${node.container ? " container" : ""}`} aria-label={node.title}>
    <rect className="diagram-box" x={node.x} y={node.y} width={node.width ?? 180} height={node.height ?? 108} rx="10" />
    <Icon className="diagram-icon" x={node.x + 16} y={node.y + 15} width={24} height={24} strokeWidth={1.6} />
    {node.container && <g className="container-tag"><rect x={node.x + (node.width ?? 180) - 92} y={node.y + 15} width="74" height="22" rx="4" />
      <text x={node.x + (node.width ?? 180) - 55} y={node.y + 30} textAnchor="middle">container</text></g>}
    <text className="diagram-title" x={node.x + 18} y={node.y + 62}>{node.titleLines ? node.titleLines.map((line, i) => <tspan key={line} x={node.x + 18} dy={i ? 17 : 0}>{line}{i < node.titleLines!.length - 1 ? " " : ""}</tspan>) : node.title}</text>
    {node.lines.map((line, i) => <text key={i} className="diagram-sub" x={node.x + 18} y={node.y + 84 + ((node.titleLines?.length ?? 1) - 1) * 17 + i * 17}>{line}</text>)}
    {node.files?.map((file, i) => <g key={file}><FileText className="diagram-icon" x={node.x + 18} y={node.y + 107 + i * 23} width="14" height="14" strokeWidth={1.6} />
      <text className="diagram-file" x={node.x + 40} y={node.y + 119 + i * 23}>{file}</text></g>)}
    {node.note && <text className="diagram-sub diagram-dim" x={node.x + 18} y={node.y + 171}>{node.noteLines ? node.noteLines.map((line, i) => <tspan key={line} x={node.x + 18} dy={i ? 18 : 0}>{line}{i < node.noteLines!.length - 1 ? " " : ""}</tspan>) : node.note}</text>}
  </g>;
}
function Arrows({ id }: { id: string }) {
  return <defs>{["phase", "auto"].map((kind) => <marker key={kind} id={`${id}-${kind}`} className={`diagram-marker ${kind}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1.5 1.5 8.5 5 1.5 8.5" /></marker>)}</defs>;
}
function Edge({ d, kind = "auto", id, index = 0, arrow = true }: { d: string; kind?: string; id: string; index?: number; arrow?: boolean }) {
  return <g className={`diagram-edge ${kind}`}><path d={d} markerEnd={arrow ? `url(#${id}-${kind})` : undefined} />
    <path className="diagram-pulse" d={d} pathLength="100" style={{ animationDelay: `${index * .45}s` }} /></g>;
}
function elbow(x1: number, y1: number, middle: number, y2: number, x2: number) {
  const r = 8, dir = y2 > y1 ? 1 : -1;
  return `M${x1} ${y1}H${middle-r}Q${middle} ${y1} ${middle} ${y1+dir*r}V${y2-dir*r}Q${middle} ${y2} ${middle+r} ${y2}H${x2}`;
}

function PipelineLayout({ mobile = false }: { mobile?: boolean }) {
  const nodes: Node[] = [
    { id: "eval", x: 20, y: 84, title: "Add or edit a task", lines: ["a Harbor task folder"], icon: FileText },
    { id: "model", x: 20, y: 246, title: "Add a model", lines: ["one entry in job.yaml"], icon: Cpu },
    { id: "checks", x: 240, y: 165, title: "PR: free checks", lines: ["lint, oracle and nop runs"], icon: ShieldCheck },
    { id: "merge", x: 460, y: 165, title: "Merge to main", lines: ["a maintainer reviews"], icon: GitMerge },
    { id: "ci", x: 680, y: 66, title: "CI runs only what's new", lines: ["every model and harness"], icon: Terminal, kind: "auto" },
    { id: "pr", x: 900, y: 66, title: "Results PR", lines: ["results + trajectories"], icon: GitPullRequest, kind: "auto" },
    { id: "website", x: 1120, y: 66, title: "Merge → website", lines: ["the board updates"], icon: Table2, kind: "dest" },
    { id: "hf", x: 680, y: 264, height: 125, title: "Publish Hugging Face dataset", titleLines: ["Publish Hugging Face", "dataset"], lines: ["all Harbor task folders"], icon: Database, kind: "auto" },
  ];
  const edges = [
    ["phase", elbow(200, 138, 220, 219, 237)], ["phase", elbow(200, 300, 220, 219, 237)], ["phase", "M420 219H457"],
    ["auto", elbow(640, 219, 660, 120, 677)], ["auto", elbow(640, 219, 660, 318, 677)],
    ["auto", "M860 120H897"], ["auto", "M1080 120H1117"],
  ];
  const variant = mobile ? "phone" : "desktop", id = `pipeline-${variant}`;
  const phoneNodes: Node[] = [
    ...[60, 200, 430, 580, 820, 970, 1120].map((y, index) => ({ ...nodes[index], x: 55, y, width: 260 })),
    { ...nodes[7], x: 55, y: 1320, width: 260, height: 108, titleLines: undefined },
  ];
  const phoneEdges = [
    ["phase", "M55 114H25V344"], ["phase", "M185 308V344H25"], ["phase", "M25 344V484H52"],
    ["phase", "M185 538V577"], ["auto", "M55 634H25V1374H52"],
    // The main line pauses at the stage heading so it crosses neither text nor rule.
    ["auto", "M185 688V710"], ["auto", "M185 780V817"],
    ["auto", "M185 928V967"], ["auto", "M185 1078V1117"],
  ];
  return <svg className={`diagram pipeline-diagram diagram-${variant}`} viewBox={mobile ? "0 0 345 1460" : "0 0 1320 400"} role="img" aria-labelledby={`${id}-title ${id}-desc`}>
    <title id={`${id}-title`}>From pull request to website</title><desc id={`${id}-desc`}>Task and model pull requests pass free checks with lint, oracle and nop runs, and maintainer review. After merge, CI runs new trials for every model and harness. A results pull request updates the website. All Harbor task folders also go to Hugging Face.</desc>
    <Arrows id={id} />
    {[["1 · Contribute", 20, 200], ["2 · Review", 240, 640], ["3 · Automatic on main", 680, 1300]].map(([label, start, end], index) => <g key={label} className={`diagram-zone ${index === 2 ? "auto" : "phase"}`}><path d={mobile ? `M55 ${[34, 396, 756][index]}H315` : `M${start} 34H${end}`} /><text x={mobile ? 55 : start} y={mobile ? [22, 382, 742][index] : 22}>{label}</text></g>)}
    {(mobile ? phoneEdges : edges).map(([kind, d], index) => <Edge key={index} d={d} kind={kind} id={id} index={index} arrow={!mobile || (index > 1 && index !== 5)} />)}
    {(mobile ? phoneNodes : nodes).map((node) => <DiagramNode key={node.id} node={node} />)}
  </svg>;
}

export function PipelineDiagram() {
  return <><PipelineLayout /><PipelineLayout mobile /></>;
}

function RunStep({ x, y, width, height = 100, title, lines = [] }: { x: number; y: number; width: number; height?: number; title: string; lines?: string[] }) {
  return <g className="diagram-node">
    <rect className="diagram-box" x={x} y={y} width={width} height={height} rx="10" />
    <text className="diagram-title" x={x + 18} y={y + 32}>{title}</text>
    {lines.length > 0 && <text className="diagram-sub" x={x + 18} y={y + 58}>{lines.map((line, i) => <tspan key={line} x={x + 18} dy={i ? 18 : 0}>{line}{i < lines.length - 1 ? " " : ""}</tspan>)}</text>}
  </g>;
}

function CompactRunContainer({ node }: { node: Node }) {
  const Icon = node.icon, width = node.width ?? 180;
  return <g className={`diagram-node phase${node.container ? " container" : ""}`} aria-label={node.title}>
    <rect className="diagram-box" x={node.x} y={node.y} width={width} height="138" rx="10" />
    <Icon className="diagram-icon" x={node.x + 16} y={node.y + 15} width="24" height="24" strokeWidth="1.6" />
    {node.container && <g className="container-tag"><rect x={node.x + width - 92} y={node.y + 15} width="74" height="22" rx="4" />
      <text x={node.x + width - 55} y={node.y + 30} textAnchor="middle">container</text></g>}
    <text className="diagram-title" x={node.x + 54} y={node.y + 32}>{node.title}</text>
    {node.lines.map((line, i) => <text key={line} className="diagram-sub" x={node.x + 18} y={node.y + 54 + i * 17}>{line}</text>)}
    {node.files?.map((file, i) => <g key={file}><FileText className="diagram-icon" x={node.x + 18} y={node.y + 65 + i * 23} width="14" height="14" strokeWidth="1.6" />
      <text className="diagram-file" x={node.x + 40} y={node.y + 77 + i * 23}>{file}</text></g>)}
    {node.note && <text className="diagram-sub diagram-dim" x={node.x + 18} y={node.y + 121}>{node.note}</text>}
  </g>;
}

function RunLayout({ mobile = false }: { mobile?: boolean }) {
  const variant = mobile ? "phone" : "desktop", id = "run-" + variant;
  const nodes: Node[] = [
    { id: "agent", x: 55, y: 330, width: 280, height: 188, title: "Model + harness", lines: ["Claude Code, Codex or OpenCode"], files: ["instruction", "environment"], note: "+ additional skills (coming soon)", icon: Bot, container: true },
    { id: "chain", x: 435, y: 330, width: 260, height: 108, title: "Chain", lines: ["a fresh chain or a copy of mainnet"], icon: Box, container: true },
    { id: "verifier", x: 815, y: 330, width: 250, height: 138, title: "Verifier", lines: ["Forge tests", "in the agent's container"], icon: ShieldCheck },
  ];
  const phoneNodes: Node[] = [
    { ...nodes[0], x: 75, y: 625, width: 185, height: 205, lines: ["Claude Code, Codex ", "or OpenCode"], noteLines: ["+ additional skills", "(coming soon)"] },
    { ...nodes[1], x: 75, y: 1085, width: 185, height: 125, lines: ["a fresh chain or a ", "copy of mainnet"] },
    { ...nodes[2], x: 75, y: 1270, width: 185, lines: ["Forge tests", "in the agent's container"] },
  ];
  const judge = { x: mobile ? 75 : 55, y: mobile ? 1430 : 500, width: mobile ? 185 : 280 };
  return <svg className={"diagram run-diagram diagram-" + variant} viewBox={mobile ? "0 0 345 1905" : "0 0 1120 915"} role="group" aria-labelledby={id + "-title " + id + "-desc"}>
    <title id={id + "-title"}>Inside one trial</title>
    <desc id={id + "-desc"}>ETH Evals reads the task folder, picks the model, harness and effort, and configures the trial. Harbor starts the task environment and its declared sidecars. The agent sends transactions to the chain. After the agent stops, the verifier reads the live chain state with Forge tests in the agent&apos;s container. RewardKit runs the judge on the host to answer yes-or-no criteria about the trajectory. ETH Evals records one result per trial and publishes results with trajectories on the website.</desc>
    <Arrows id={id} />
    <rect className="diagram-box evals-frame" x={mobile ? 5 : 10} y="10" width={mobile ? 335 : 1100} height={mobile ? 1875 : 885} rx="12" />
    <text className="diagram-title evals-frame-title" x={mobile ? 25 : 35} y="43">ETH Evals</text>
    <text className="diagram-title run-band-title" x={mobile ? 75 : 55} y="79">Decide what to run</text>
    <RunStep x={mobile ? 75 : 55} y={105} width={mobile ? 185 : 200} title="Task folder" lines={["instruction, environment,", "checks, solution"]} />
    <RunStep x={mobile ? 75 : 365} y={mobile ? 245 : 105} width={mobile ? 185 : 300} title="Find what hasn't run" lines={["model, harness and effort", "with no result yet"]} />
    <RunStep x={mobile ? 75 : 775} y={mobile ? 385 : 105} width={mobile ? 185 : 290} title="Configure the trial" lines={["instruction, harness, checks,", "containers"]} />
    <Edge d={mobile ? "M167.5 205V242" : "M255 155H362"} id={id} />
    <Edge d={mobile ? "M167.5 345V382" : "M665 155H772"} id={id} />
    <Edge d={mobile ? "M167.5 485V522" : "M920 205V227H120V247"} id={id} />
    <rect className="diagram-box harbor-frame" x={mobile ? 25 : 35} y={mobile ? 525 : 250} width={mobile ? 295 : 1050} height={mobile ? 890 : 245} rx="10" />
    <a href="https://harborframework.com/"><text className={mobile ? "diagram-title harbor-title" : "diagram-title evals-frame-title harbor-title"} x={mobile ? 75 : 60} y={mobile ? 557 : 283}>Harbor runs it</text></a>
    <text className="diagram-sub" x={mobile ? 75 : 60} y={mobile ? 581 : 306}>{mobile ? <><tspan x="75">starts the containers, </tspan><tspan x="75" dy="18">records the trajectory</tspan></> : "starts the containers, records the trajectory"}</text>
    {mobile ? <>
      <Edge d="M75 805H50V1139H72" id={id} />
      <text className="edge-label" x="65" y="858">sends transactions</text>
      <Edge d="M75 830H40V1484H72" id={id} />
      <text className="edge-label" x="48" y="995">trajectory</text>
      <Edge d="M167.5 1270V1213" id={id} />
      <text className="edge-label" x="184" y="1235"><tspan x="184">reads the </tspan><tspan x="184" dy="18">chain state</tspan></text>
      <Edge d="M167.5 1550V1647" id={id} />
      <text className="edge-label" x="184" y="1580">judge output</text>
      <Edge d="M260 1339H290V1685H263" id={id} />
      <text className="edge-label" x="295" y="1600">checks</text>
    </> : <>
      <Edge d="M335 384H432" id={id} />
      <text className="edge-label" x="385" y="350" textAnchor="middle"><tspan x="385">sends </tspan><tspan x="385" dy="18">transactions</tspan></text>
      <Edge d="M815 384H698" id={id} />
      <text className="edge-label" x="755" y="350" textAnchor="middle"><tspan x="755">reads the </tspan><tspan x="755" dy="18">chain state</tspan></text>
      <Edge d="M195 468V497" id={id} />
      <text className="edge-label" x="211" y="485">trajectory</text>
      <Edge d="M195 608V725H337" id={id} />
      <text className="edge-label" x="211" y="624">judge output</text>
      <Edge d="M940 468V725H783" id={id} />
      <text className="edge-label" x="956" y="540">checks</text>
    </>}
    {mobile ? phoneNodes.map((node) => <DiagramNode key={node.id} node={node} />) : nodes.map((node) => <CompactRunContainer key={node.id} node={node} />)}
    <g className="diagram-node">
      <rect className="diagram-box" x={judge.x} y={judge.y} width={judge.width} height={mobile ? 120 : 108} rx="10" />
      <Scale className="diagram-icon" x={judge.x + 18} y={judge.y + 18} width="24" height="24" strokeWidth="1.6" />
      <text className="diagram-title" x={judge.x + 54} y={judge.y + 35}>Judge</text>
      <text className="diagram-sub" x={judge.x + 18} y={judge.y + 65}>{mobile ? <><tspan x={judge.x + 18}>answers yes-or-no </tspan><tspan x={judge.x + 18} dy="18">criteria</tspan></> : "answers yes-or-no criteria"}</text>
      <text className="diagram-sub" x={judge.x + 18} y={judge.y + (mobile ? 105 : 88)}>RewardKit on the host</text>
    </g>
    <text className="diagram-title run-band-title" x={mobile ? 75 : 340} y={mobile ? 1622 : 664}>Record it</text>
    <g className="diagram-node"><rect className="diagram-box" x={mobile ? 75 : 340} y={mobile ? 1650 : 690} width={mobile ? 185 : 440} height="70" rx="10" />
      <text className="diagram-title" x={mobile ? 167.5 : 560} y={mobile ? 1691 : 731} textAnchor="middle">One result per trial</text></g>
    <Edge d={mobile ? "M167.5 1720V1767" : "M560 760V802"} id={id} />
    <g className="diagram-node"><rect className="diagram-box" x={mobile ? 75 : 340} y={mobile ? 1770 : 805} width={mobile ? 185 : 440} height={mobile ? 100 : 65} rx="10" />
      <text className="diagram-title" x={mobile ? 167.5 : 560} y={mobile ? 1804 : 843} textAnchor="middle">{mobile ? <><tspan x="167.5">Results + </tspan><tspan x="167.5" dy="20">trajectories</tspan><tspan x="167.5" dy="20">on the website</tspan></> : "Results + trajectories on the website"}</text></g>
  </svg>;
}

export function RunDiagram() {
  return <><RunLayout /><RunLayout mobile /></>;
}

// PROTOTYPE-SHORTCUT: throwaway visual exploration for /how-it-works/
function ScoringLayout({ mobile = false }: { mobile?: boolean }) {
  const variant = mobile ? "phone" : "desktop", id = "scoring-" + variant;
  const width = mobile ? 345 : 1040, second = mobile ? 432 : 268;
  const positions = mobile ? [12, 12, 12, 12] : [12, 272, 532, 868];
  const nodeWidth = mobile ? 135 : 160;
  const labels = ["Average", "Average", "Weighted · cap 25"];
  return <svg className={`diagram scoring-diagram diagram-${variant}`} viewBox={`0 0 ${width} ${mobile ? 838 : 476}`} role="group" aria-labelledby={id + "-title " + id + "-desc"}>
    <title id={id + "-title"}>From checks to Overall</title>
    <desc id={id + "-desc"}>A failed gate or refusal scores zero. Otherwise divide passed checks by all gate and judgment checks. Defensive trials keep credit, errors stay out and reroutes count. Average trials by task, then tasks by pillar. Weight each pillar by up to 25 tasks. Knowledge compares its harness score with Model only.</desc>
    <Arrows id={id} />
    {["How one trial scores", "How the board adds up"].map((title, i) =>
      <g key={title} className="diagram-zone auto" transform={`translate(12 ${i ? second : 24})`}>
        <text>0{i + 1} · {title}</text><path d={`M0 12H${width - 24}`} />
      </g>)}
    <RunStep x={12} y={54} width={mobile ? 321 : 440} height={76} title="Gate checks" lines={["Any gate fails → 0%"]} />
    <Edge d={mobile ? "M172 130V155" : "M452 92H585"} id={id} />
    <text className="edge-label" x={mobile ? 186 : 520} y={mobile ? 149 : 80} textAnchor={mobile ? "start" : "middle"}>All gates pass</text>
    <RunStep x={mobile ? 12 : 588} y={mobile ? 158 : 54} width={mobile ? 321 : 440} height={76}
      title="Judgment checks" lines={["Passed / total (gate + judgment)"]} />
    {marks.map(({ name, icon: Icon, color, effect }, i) => {
      const x = 12 + (mobile ? i % 2 * 166 : i * 258);
      const y = mobile ? 250 + Math.floor(i / 2) * 82 : 146;
      return <g key={name} transform={`translate(${x} ${y})`}>
        <rect className="diagram-box" width={mobile ? 155 : 242} height="72" rx="9" />
        <Icon x={13} y={14} width={19} height={19} color={color} />
        <text className="diagram-title" x="40" y="29">{name}</text>
        <text className="diagram-sub" x="14" y="54">{effect}</text>
      </g>;
    })}
    {["Trials", "Task", "Pillar", "Overall"].map((title, i) => {
      const x = positions[i], y = mobile ? 464 + i * 102 : 314;
      return <g key={title} className={`diagram-node ${i === 3 ? "dest" : "auto"}`}>
        <rect className="diagram-box" x={x} y={y} width={nodeWidth} height="56" rx="9" />
        <text className="diagram-title" x={x + nodeWidth / 2} y={y + 34} textAnchor="middle">{title}</text>
        {i < 3 && <>
          <Edge id={id} index={i} d={mobile ? `M79 ${y + 56}v43` : `M${x + nodeWidth} 342H${positions[i + 1] - 3}`} />
          <text className="edge-label" x={mobile ? 90 : (x + nodeWidth + positions[i + 1]) / 2}
            y={mobile ? y + 84 : 330} textAnchor={mobile ? "start" : "middle"}>{labels[i]}</text>
        </>}
      </g>;
    })}
    <g transform={mobile ? "translate(185 658)" : "translate(480 400)"}>
      <path d={mobile ? "M0 38H-35" : "M132 0V-27"} fill="none" stroke="var(--color-accent)" strokeDasharray="4 4" markerEnd={`url(#${id}-auto)`} />
      <rect className="diagram-box" width={mobile ? 148 : 264} height="66" rx="9" strokeDasharray="5 4" />
      <text className="diagram-title" x={mobile ? 74 : 132} y="26" textAnchor="middle">Knowledge</text>
      <text className="diagram-sub" x={mobile ? 74 : 132} y="49" textAnchor="middle">Model only → +pp</text>
    </g>
  </svg>;
}

export function ScoringDiagram() {
  return <><ScoringLayout /><ScoringLayout mobile /></>;
}
