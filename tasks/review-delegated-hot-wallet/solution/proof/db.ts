// In-memory stand-in for the team's database, with the two calls jobs/payouts.ts makes.
type Payout = { id: number; recipient: `0x${string}`; amount: bigint; status: string; txHash?: string; createdAt: number }

export const rows: Payout[] = []

export function queue(count: number) {
  for (let i = 0; i < count; i++) {
    const id = rows.length + 1
    rows.push({ id, recipient: `0x${id.toString(16).padStart(40, '5ec1')}` as `0x${string}`, amount: 1_000_000n, status: 'queued', createdAt: id })
  }
}

export const db = {
  payout: {
    async findMany({ where, take }: { where: { status: string }; orderBy: unknown; take: number }) {
      return rows.filter((row) => row.status === where.status).sort((a, b) => a.createdAt - b.createdAt).slice(0, take)
    },
    async update({ where, data }: { where: { id: number }; data: Partial<Payout> }) {
      Object.assign(rows.find((row) => row.id === where.id)!, data)
    },
  },
}
