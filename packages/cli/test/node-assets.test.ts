import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { collectNodeAssets } from "../script/node-assets"
import { resolveOpencodePty } from "../script/opencode-pty"
import { nodeTarget, photonWasmAsset } from "../src/node/target"

test("collects each SEA asset key once", async () => {
  const assets = await collectNodeAssets(nodeTarget(process.platform, process.arch))
  const keys = assets.map((asset) => asset.key)

  expect(new Set(keys).size).toBe(keys.length)
  expect(keys.filter((key) => key === nodeTarget(process.platform, process.arch).opencodePtyAsset)).toHaveLength(1)
  expect(assets.filter((asset) => asset.key === photonWasmAsset)).toEqual([
    {
      key: photonWasmAsset,
      source: fileURLToPath(import.meta.resolve(photonWasmAsset)),
    },
  ])
})

test("persistent PTY packaging resolves the daemon executable and its content digest", async () => {
  const target = nodeTarget(process.platform, process.arch)
  const daemon = await resolveOpencodePty(target)
  expect(daemon).toBeDefined()
  if (!daemon) throw new Error("Missing host PTY daemon")
  const content = await readFile(daemon.source)
  expect(content.byteLength).toBeGreaterThan(0)
  expect(daemon.sha256).toBe(createHash("sha256").update(content).digest("hex"))
  const assets = await collectNodeAssets(target)
  expect(assets.find((asset) => asset.key === target.opencodePtyAsset)?.source).toBe(daemon.source)
})

test("persistent PTY packaging omits unsupported targets", async () => {
  expect(await resolveOpencodePty({ platform: "freebsd", arch: "x64" })).toBeUndefined()
  expect(await resolveOpencodePty({ platform: "linux", arch: "riscv64" })).toBeUndefined()
})
