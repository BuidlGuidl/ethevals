---
status: accepted
---

# Leave a published shared image tag alone

`release.yml` rebuilt both shared images for Linux amd64 and arm64 and pushed them on every push to `main`.
A shared image tag is a hash of the image's build inputs, so a published tag was already built from the same input bytes.
The "Publish shared images" step took 306 to 462 seconds in each of the 12 release runs from 2026-11-20 to 2026-11-26.
No build input changed in that time, so every one of those runs rebuilt tags that were already published.

Each rebuild also replaced the image under its unchanged tag.
`ethevals-quiz:inputs-477f6b3f35664858` was pushed as three different manifests on 2026-11-20, 2026-11-25, and 2026-11-26, and so was `ethevals-chain:inputs-d0ef1955a98ec678`.
The images' Python packages are not pinned, so each rebuild could hold different packages.
Trial jobs pull the published image for each tag, so one tag should mean one image for every trial that pulls it, which does not hold while every push replaces the tag.

## The decision

A published shared image tag is not rebuilt or replaced.
`release.yml` asks GHCR, without credentials, whether each tag is published, and builds and pushes only a tag that is not.
A missing tag and a missing or private package count as not published, because no reader without credentials can pull them.
When GHCR gives any other answer or none, the release stops without building.
It still fails when readers without credentials cannot see a tag it pushed.

The check trusts the tag, so every file a shared Dockerfile copies must be a listed build input.
A test compares the two.

Keep image tags, task hashes, scoring, and which jobs pull or build images unchanged. No saved trial reruns.

To replace a broken published image, delete that tag's version on GHCR, then run `release.yml` again.
