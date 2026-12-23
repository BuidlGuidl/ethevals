const rows = [
  "███████╗████████╗██╗  ██╗███████╗██╗   ██╗ █████╗ ██╗     ███████╗",
  "██╔════╝╚══██╔══╝██║  ██║██╔════╝██║   ██║██╔══██╗██║     ██╔════╝",
  "█████╗     ██║   ███████║█████╗  ██║   ██║███████║██║     ███████╗",
  "██╔══╝     ██║   ██╔══██║██╔══╝  ╚██╗ ██╔╝██╔══██║██║     ╚════██║",
  "███████╗   ██║   ██║  ██║███████╗ ╚████╔╝ ██║  ██║███████╗███████║",
  "╚══════╝   ╚═╝   ╚═╝  ╚═╝╚══════╝  ╚═══╝  ╚═╝  ╚═╝╚══════╝╚══════╝",
];

const width = 10, height = 19, cx = 5, cy = 9.5, gap = 2.1;
const lines: Record<string, number[][][]> = {
  "═": [[[0, cy-gap], [width, cy-gap]], [[0, cy+gap], [width, cy+gap]]],
  "║": [[[cx-gap, 0], [cx-gap, height]], [[cx+gap, 0], [cx+gap, height]]],
  "╗": [[[0, cy-gap], [cx+gap, cy-gap], [cx+gap, height]], [[0, cy+gap], [cx-gap, cy+gap], [cx-gap, height]]],
  "╔": [[[width, cy-gap], [cx-gap, cy-gap], [cx-gap, height]], [[width, cy+gap], [cx+gap, cy+gap], [cx+gap, height]]],
  "╝": [[[0, cy+gap], [cx+gap, cy+gap], [cx+gap, 0]], [[0, cy-gap], [cx-gap, cy-gap], [cx-gap, 0]]],
  "╚": [[[width, cy+gap], [cx-gap, cy+gap], [cx-gap, 0]], [[width, cy-gap], [cx+gap, cy-gap], [cx+gap, 0]]],
};

const viewWidth = rows[0].length * width, viewHeight = rows.length * height;
const cells = rows.flatMap((row, y) => [...row].map((char, x) => ({ char, left: x * width, top: y * height })));
const round = (value: number) => Number(value.toFixed(1));

// Every solid block as one path, with each horizontal run of blocks as one rectangle.
const blocks = rows.flatMap((row, y) => [...row.matchAll(/█+/g)].map((run) => {
  const span = run[0].length * width;
  return `M${run.index * width} ${y * height}h${span}v${height}h-${span}z`;
})).join("");
// The outlines only turn at right angles, so each step is a horizontal or a vertical one.
const outlines = cells.flatMap(({ char, left, top }) => (lines[char] ?? []).map(([[startX, startY], ...rest]) => {
  let [x, y] = [startX, startY];
  return `M${round(left + x)} ${round(top + y)}` + rest.map(([nextX, nextY]) => {
    const step = nextX === x ? `v${round(nextY - y)}` : `h${round(nextX - x)}`;
    [x, y] = [nextX, nextY];
    return step;
  }).join("");
})).join("");

export function Logo({ id }: { id: string }) {
  return <svg viewBox={`0 0 ${viewWidth} ${viewHeight}`} aria-hidden="true">
    <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={viewWidth} y2="0"><stop offset="0" stopColor="#8c8dfc" /><stop offset=".55" stopColor="#627eea" /><stop offset="1" stopColor="#62d3e5" /></linearGradient></defs>
    <path fill={`url(#${id})`} d={blocks} />
    <path fill="none" stroke={`url(#${id})`} strokeWidth="1.1" d={outlines} />
  </svg>;
}
