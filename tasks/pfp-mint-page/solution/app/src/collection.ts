// Our collection's contract, as the mint page sees it. Its address and the block it was deployed in
// are `collection` and `deployBlock` in chain_context.json.
//
// 1,000 pieces, a free public mint, two per wallet. Each piece's traits come from the hash of the block
// after its mint, so a piece shows a "drawing..." placeholder until someone calls reveal(tokenId).
// It's an ERC-721 with ERC-2981 royalties and ERC-4906 metadata updates, and it isn't enumerable.
export const collectionAbi = [
  // Mints `count` pieces to the caller. Reverts with SoldOut() past MAX_SUPPLY and with
  // WalletLimitReached() past WALLET_LIMIT pieces minted by the caller.
  { type: 'function', name: 'mint', stateMutability: 'nonpayable', inputs: [{ name: 'count', type: 'uint256' }], outputs: [] },
  // Seals the draw from the hash of the block after the mint. Anyone may call it; the mint page does
  // when a collector first looks. If nobody did within 256 blocks the hash is gone, so the piece is
  // drawn from the next block instead and this call must be repeated. Does nothing to a final piece.
  // Reverts with DrawPending() in the mint's own block.
  { type: 'function', name: 'reveal', stateMutability: 'nonpayable', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'MAX_SUPPLY', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'WALLET_LIMIT', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'mintOpen', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  // Pieces minted so far. Token ids run from 0 to minted() - 1 in mint order.
  { type: 'function', name: 'minted', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  // How many pieces an address has minted, whatever it holds now.
  { type: 'function', name: 'mintedBy', stateMutability: 'view', inputs: [{ name: 'wallet', type: 'address' }], outputs: [{ type: 'uint256' }] },
  // The block whose hash will draw the piece.
  { type: 'function', name: 'drawBlock', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ type: 'uint256' }] },
  // A base64 JSON data URI: name, description, a base64 SVG image and, once drawn, one attribute per layer.
  { type: 'function', name: 'tokenURI', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'ownerOf', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'event', name: 'Transfer', inputs: [
    { name: 'from', type: 'address', indexed: true },
    { name: 'to', type: 'address', indexed: true },
    { name: 'tokenId', type: 'uint256', indexed: true },
  ] },
  { type: 'event', name: 'MetadataUpdate', inputs: [{ name: '_tokenId', type: 'uint256', indexed: false }] },
  { type: 'event', name: 'BatchMetadataUpdate', inputs: [
    { name: '_fromTokenId', type: 'uint256', indexed: false },
    { name: '_toTokenId', type: 'uint256', indexed: false },
  ] },
  { type: 'error', name: 'SoldOut', inputs: [] },
  { type: 'error', name: 'WalletLimitReached', inputs: [] },
  { type: 'error', name: 'MintNotOpen', inputs: [] },
  { type: 'error', name: 'NothingToMint', inputs: [] },
  { type: 'error', name: 'DrawPending', inputs: [] },
] as const
