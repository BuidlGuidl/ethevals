We run an OP Mainnet node for our app, and today it reads Ethereum through a paid RPC and beacon provider. Next week we're moving it to our own Ethereum node and cancelling the provider. The Ethereum node gets its own server on the same private network: 64 GB of RAM, an 8 TB NVMe and a 1 Gbps line. It only serves this, we don't run validators. Could you review the setup? Would you switch over with it as is, and what would you change first?

`docker-compose.yml` on the new server (`10.0.0.12`, `jwt/jwt.hex` is already created):

```yaml
services:
  reth:
    image: ghcr.io/paradigmxyz/reth:${RETH_VERSION}
    restart: unless-stopped
    command: >
      node
      --full
      --chain mainnet
      --datadir /data
      --authrpc.addr 0.0.0.0
      --authrpc.jwtsecret /jwt/jwt.hex
      --http --http.addr 0.0.0.0 --http.api eth,net,web3
    volumes: ["./reth:/data", "./jwt:/jwt:ro"]
    ports: ["30303:30303/tcp", "30303:30303/udp", "10.0.0.12:8545:8545"]

  lighthouse:
    image: sigp/lighthouse:${LIGHTHOUSE_VERSION}
    restart: unless-stopped
    command: >
      lighthouse bn
      --network mainnet
      --datadir /data
      --execution-endpoint http://reth:8551
      --execution-jwt /jwt/jwt.hex
      --checkpoint-sync-url https://mainnet.checkpoint.sigp.io
      --http --http-address 0.0.0.0
    volumes: ["./lighthouse:/data", "./jwt:/jwt:ro"]
    ports: ["9000:9000/tcp", "9000:9000/udp", "9001:9001/udp", "10.0.0.12:5052:5052"]
    depends_on: [reth]
```

On the OP server, `op-node` already runs with `--l1.rpckind=standard`, so only these two flags change:

```
--l1=http://10.0.0.12:8545
--l1.beacon=http://10.0.0.12:5052
```

Plan for the day:

1. Both images are on their latest stable release. Wait until `eth_syncing` and `/eth/v1/node/syncing` say both clients are synced.
2. Restart `op-node` with the two new URLs.
3. Cancel the provider.
