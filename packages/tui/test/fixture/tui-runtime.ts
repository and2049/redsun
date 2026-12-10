import { resolve, type Info, type Resolved } from "../../src/config"
import { TuiKeybind } from "../../src/config/keybind"

type ResolvedInput = Omit<Info, "attention" | "keybinds" | "leader"> & {
  attention?: Partial<Resolved["attention"]>
  keybinds?: Partial<TuiKeybind.Keybinds>
  leader?: { timeout?: number }
}

// Tests were written for the current designs, and the experimental new-designs flag is off by default.
// The flags are copied, as upstream's fixture copies them: a test that edits its own config in place
// would otherwise change the store's data before the update that is meant to report the change.
export function createTuiResolvedConfig(input: ResolvedInput = {}) {
  return resolve(
    { ...input, experimental: { ...input.experimental } },
    { terminalSuspend: process.platform !== "win32" },
  )
}
