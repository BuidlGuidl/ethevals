import type { Address } from 'viem'

export const COLLECTORS = Array.from({ length: 30 }, (_, i) => `0xc011ec70${(i + 1).toString(16).padStart(32, '0')}` as Address)
export const TREASURY: Address = '0x7ea5000000000000000000000000000000000001'
