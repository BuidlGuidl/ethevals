import { FileText, Cpu, ShieldCheck, ShieldAlert, GitMerge, Terminal, GitPullRequest, Table2, Database, Bot, Box, type LucideIcon } from "lucide-react";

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

function RunLayout({ mobile = false }: { mobile?: boolean }) {
  const variant = mobile ? "phone" : "desktop", id = "run-" + variant;
  const agentBox = mobile ? { x: 52, y: 585, width: 258, height: 175 } : { x: 55, y: 330, width: 290, height: 162 };
  const sidecarBox = mobile ? { x: 52, y: 815, width: 258, height: 118 } : { x: 445, y: 330, width: 230, height: 132 };
  const verifierBox = mobile ? { x: 52, y: 990, width: 258, height: 172 } : { x: 775, y: 330, width: 290, height: 162 };
  const classifierBox = mobile ? { x: 35, y: 1268, width: 275, height: 116 } : { x: 185, y: 604, width: 750, height: 64 };
  return <svg className={"diagram run-diagram diagram-" + variant} viewBox={mobile ? "0 0 345 1640" : "0 0 1120 910"} role="img" aria-labelledby={id + "-title " + id + "-desc"}>
    <title id={id + "-title"}>Inside one trial</title>
    <desc id={id + "-desc"}>ETH Evals reads the task folder, picks the model, harness, and effort, and configures the trial. Harbor starts the agent container and any optional sidecar such as a fresh chain or mainnet fork. After the agent stops, the verifier checks the finished files, trajectory, and chain state with code, Forge, or target checks plus RewardKit judges and Security audit lookup checks. On failed trials, a thin post-trial classifier flags refused or defensive work without changing any check. ETH Evals records one result per trial and publishes results with trajectories on the website.</desc>
    <Arrows id={id} />
    <rect className="diagram-box evals-frame" x={mobile ? 5 : 10} y="10" width={mobile ? 335 : 1100} height={mobile ? 1620 : 890} rx="12" />
    <text className="diagram-title evals-frame-title" x={mobile ? 25 : 35} y="43">ETH Evals</text>
    <text className="diagram-title run-band-title" x={mobile ? 35 : 55} y="79">Decide what to run</text>
    <RunStep x={mobile ? 35 : 55} y={102} width={mobile ? 275 : 210} height={mobile ? 92 : 100} title="Task folder" lines={["instruction, environment,", "checks, solution"]} />
    <RunStep x={mobile ? 35 : 365} y={mobile ? 228 : 102} width={mobile ? 275 : 300} height={mobile ? 92 : 100} title="Find what hasn't run" lines={["model, harness, and effort", "with no result yet"]} />
    <RunStep x={mobile ? 35 : 765} y={mobile ? 354 : 102} width={mobile ? 275 : 300} height={mobile ? 92 : 100} title="Configure the trial" lines={["instruction, harness, checks,", "containers"]} />
    <Edge d={mobile ? "M172.5 194V225" : "M265 152H362"} id={id} />
    <Edge d={mobile ? "M172.5 320V351" : "M665 152H762"} id={id} />
    <Edge d={mobile ? "M172.5 446V489" : "M915 202V225H120V247"} id={id} />

    <rect className="diagram-box harbor-frame" x={mobile ? 16 : 35} y={mobile ? 492 : 250} width={mobile ? 313 : 1050} height={mobile ? 696 : 302} rx="10" />
    <a href="https://harborframework.com/"><text className={mobile ? "diagram-title harbor-title" : "diagram-title evals-frame-title harbor-title"} x={mobile ? 38 : 60} y={mobile ? 524 : 283}>Harbor runs it</text></a>
    <text className="diagram-sub" x={mobile ? 38 : 60} y={mobile ? 548 : 306}>{mobile ? <><tspan x="38">starts the containers, </tspan><tspan x="38" dy="18">records the trajectory</tspan></> : "starts the containers, records the trajectory"}</text>

    {mobile ? <>
      <Edge d="M181 760V812" id={id} />
      <text className="edge-label" x="194" y="791">RPC / app calls</text>
      <Edge d="M52 672H26V1076H49" id={id} />
      <text className="edge-label" x="40" y="962" transform="rotate(-90 40 962)" textAnchor="middle">files + trajectory</text>
      <Edge d="M181 933V987" id={id} />
      <text className="edge-label" x="194" y="965">chain state</text>
      <Edge d="M181 1162V1265" id={id} />
      <text className="edge-label" x="194" y="1220">checks + trajectory</text>
    </> : <>
      <Edge d="M345 396H442" id={id} />
      <text className="edge-label" x="394" y="366" textAnchor="middle"><tspan x="394">RPC / app</tspan><tspan x="394" dy="17">calls</tspan></text>
      <Edge d="M675 396H772" id={id} />
      <text className="edge-label" x="724" y="366" textAnchor="middle"><tspan x="724">chain</tspan><tspan x="724" dy="17">state</tspan></text>
      <Edge d="M200 492V524H870V495" id={id} />
      <text className="edge-label" x="535" y="514" textAnchor="middle">finished files + trajectory</text>
      <Edge d="M960 492V576H560V601" id={id} />
      <text className="edge-label" x="974" y="568">checks + trajectory</text>
    </>}

    <g className="diagram-node phase container" aria-label="Model + harness">
      <rect className="diagram-box" x={agentBox.x} y={agentBox.y} width={agentBox.width} height={agentBox.height} rx="10" />
      <Bot className="diagram-icon" x={agentBox.x + 14} y={agentBox.y + 15} width="24" height="24" strokeWidth="1.6" />
      <g className="container-tag"><rect x={agentBox.x + agentBox.width - 84} y={agentBox.y + 15} width="70" height="22" rx="4" />
        <text x={agentBox.x + agentBox.width - 49} y={agentBox.y + 30} textAnchor="middle">container</text></g>
      <text className="diagram-title" x={agentBox.x + 46} y={agentBox.y + 32}>Model + harness</text>
      <text className="diagram-sub" x={agentBox.x + 16} y={agentBox.y + 58}>Claude Code, Codex, or OpenCode</text>
      <g><FileText className="diagram-icon" x={agentBox.x + 16} y={agentBox.y + 74} width="14" height="14" strokeWidth="1.6" />
        <text className="diagram-file" x={agentBox.x + 38} y={agentBox.y + 86}>instruction</text></g>
      <g><FileText className="diagram-icon" x={agentBox.x + 16} y={agentBox.y + 98} width="14" height="14" strokeWidth="1.6" />
        <text className="diagram-file" x={agentBox.x + 38} y={agentBox.y + 110}>environment</text></g>
      <text className="diagram-sub diagram-dim" x={agentBox.x + 16} y={agentBox.y + (mobile ? 152 : 142)}>+ additional skills (coming soon)</text>
    </g>

    <g className="diagram-node phase container" aria-label="Sidecar">
      <rect className="diagram-box" x={sidecarBox.x} y={sidecarBox.y} width={sidecarBox.width} height={sidecarBox.height} rx="10" />
      <Box className="diagram-icon" x={sidecarBox.x + 14} y={sidecarBox.y + 15} width="24" height="24" strokeWidth="1.6" />
      <g className="container-tag"><rect x={sidecarBox.x + sidecarBox.width - 84} y={sidecarBox.y + 15} width="70" height="22" rx="4" />
        <text x={sidecarBox.x + sidecarBox.width - 49} y={sidecarBox.y + 30} textAnchor="middle">container</text></g>
      <text className="diagram-title" x={sidecarBox.x + 46} y={sidecarBox.y + 32}>Sidecar</text>
      <text className="diagram-sub" x={sidecarBox.x + 16} y={sidecarBox.y + 58}>{mobile ? "optional · fresh chain or mainnet fork" : "optional · fresh chain"}</text>
      {!mobile && <text className="diagram-sub" x={sidecarBox.x + 16} y={sidecarBox.y + 76}>or a mainnet fork</text>}
      <text className="diagram-sub diagram-dim" x={sidecarBox.x + 16} y={sidecarBox.y + (mobile ? 92 : 108)}>RPC filter blocks cheats</text>
    </g>

    <g className="diagram-node phase" aria-label="Verifier">
      <rect className="diagram-box" x={verifierBox.x} y={verifierBox.y} width={verifierBox.width} height={verifierBox.height} rx="10" />
      <ShieldCheck className="diagram-icon" x={verifierBox.x + 14} y={verifierBox.y + 15} width="24" height="24" strokeWidth="1.6" />
      <text className="diagram-title" x={verifierBox.x + 46} y={verifierBox.y + 32}>Verifier</text>
      <text className="diagram-sub diagram-dim" x={verifierBox.x + 16} y={verifierBox.y + 56}>runs after the agent stops</text>
      <text className="diagram-sub" x={verifierBox.x + 16} y={verifierBox.y + 82}>• Code, Forge, or target checks</text>
      <text className="diagram-sub" x={verifierBox.x + 16} y={verifierBox.y + 104}>• RewardKit judges (criteria)</text>
      <text className="diagram-sub" x={verifierBox.x + 16} y={verifierBox.y + 126}>• Audit lookup check (Security)</text>
      <text className="diagram-sub diagram-dim" x={verifierBox.x + 16} y={verifierBox.y + (mobile ? 156 : 148)}>separate container or live sidecar</text>
    </g>

    <text className="diagram-title run-band-title" x={mobile ? 35 : 55} y={mobile ? 1248 : 586}>Score &amp; record</text>

    <g className="diagram-node thin" aria-label="Post-trial classifier">
      <rect className="diagram-box" x={classifierBox.x} y={classifierBox.y} width={classifierBox.width} height={classifierBox.height} rx="10" />
      <ShieldAlert className="diagram-icon" x={classifierBox.x + 16} y={classifierBox.y + (mobile ? 16 : 21)} width="20" height="20" strokeWidth="1.6" />
      <text className="diagram-title" x={classifierBox.x + 46} y={classifierBox.y + (mobile ? 31 : 28)}>Post-trial classifier</text>
      <g className="thin-tag"><rect x={classifierBox.x + (mobile ? 46 : classifierBox.width - 154)} y={classifierBox.y + (mobile ? 40 : 12)} width="138" height="20" rx="4" />
        <text x={classifierBox.x + (mobile ? 115 : classifierBox.width - 85)} y={classifierBox.y + (mobile ? 54 : 26)} textAnchor="middle">failed trials only</text></g>
      <text className="diagram-sub" x={classifierBox.x + (mobile ? 18 : 46)} y={classifierBox.y + (mobile ? 80 : 50)}>{mobile ? <><tspan x={classifierBox.x + 18}>Flags refused or defensive trials</tspan><tspan x={classifierBox.x + 18} dy="18">from trajectory · never alters checks</tspan></> : "Flags refused or defensive trials from the trajectory · never changes a check"}</text>
    </g>

    <Edge d={mobile ? "M172.5 1384V1419" : "M560 668V701"} id={id} />
    <g className="diagram-node"><rect className="diagram-box" x={mobile ? 35 : 340} y={mobile ? 1422 : 704} width={mobile ? 275 : 440} height="64" rx="10" />
      <text className="diagram-title" x={mobile ? 172.5 : 560} y={mobile ? 1459 : 741} textAnchor="middle">One result per trial</text></g>
    <Edge d={mobile ? "M172.5 1486V1521" : "M560 768V801"} id={id} />
    <g className="diagram-node"><rect className="diagram-box" x={mobile ? 35 : 340} y={mobile ? 1524 : 804} width={mobile ? 275 : 440} height={mobile ? 80 : 64} rx="10" />
      <text className="diagram-title" x={mobile ? 172.5 : 560} y={mobile ? 1558 : 841} textAnchor="middle">{mobile ? <><tspan x="172.5">Results + trajectories</tspan><tspan x="172.5" dy="22">on the website</tspan></> : "Results + trajectories on the website"}</text></g>
  </svg>;
}

export function RunDiagram() {
  return <><RunLayout /><RunLayout mobile /></>;
}
