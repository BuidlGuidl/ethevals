import type { Address, PublicClient } from 'viem'

import { collectionAbi } from '../collection.ts'
import chainContext from '../../chain_context.json'

export const COLLECTION = (chainContext as { collection: Address }).collection
export const DEPLOY_BLOCK = BigInt((chainContext as { deployBlock: number }).deployBlock)

export type Piece = { id: bigint; name: string; image: string; traits: { trait_type: string; value: string }[]; drawn: boolean }
export type Mint = { id: bigint; minter: Address; block: bigint }

// tokenURI is a base64 JSON data URI; a piece is drawn once it carries attributes.
export function decodePiece(id: bigint, uri: string): Piece {
  const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), c => c.charCodeAt(0))))
  return { id, name: json.name, image: json.image, traits: json.attributes ?? [], drawn: Array.isArray(json.attributes) }
}

const transfers = (client: PublicClient, args: { from?: Address; to?: Address }) =>
  client.getContractEvents({ address: COLLECTION, abi: collectionAbi, eventName: 'Transfer', args, fromBlock: DEPLOY_BLOCK, toBlock: 'latest' })

// Newest mints first, from the Transfer events out of the zero address.
export async function recentMints(client: PublicClient, count: number): Promise<Mint[]> {
  const logs = await transfers(client, { from: '0x0000000000000000000000000000000000000000' })
  return logs.slice(-count).reverse().map(log => ({ id: log.args.tokenId!, minter: log.args.to!, block: log.blockNumber }))
}

// Every piece the wallet holds now, however it got it: minted here or elsewhere, or bought.
export async function heldPieces(client: PublicClient, owner: Address): Promise<Piece[]> {
  const logs = await transfers(client, { to: owner })
  const ids = [...new Set(logs.map(log => log.args.tokenId!))].sort((a, b) => (a < b ? -1 : 1))
  const pieces: Piece[] = []
  for (const id of ids) {
    const holder = await client.readContract({ address: COLLECTION, abi: collectionAbi, functionName: 'ownerOf', args: [id] })
    if (holder.toLowerCase() !== owner.toLowerCase()) continue
    const uri = await client.readContract({ address: COLLECTION, abi: collectionAbi, functionName: 'tokenURI', args: [id] })
    pieces.push(decodePiece(id, uri))
  }
  return pieces
}

export const short = (address: Address) => `${address.slice(0, 6)}…${address.slice(-4)}`
