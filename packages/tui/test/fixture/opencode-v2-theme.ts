import { Schema } from "effect"
import { ThemeDocument, type ModeDefinition } from "@opencode/theme/tui"
import source from "./opencode-v2-theme.json" with { type: "json" }

// Upstream's classic native V2 theme (upstream: tui/src/theme/assets/v2/opencode-classic.json;
// redsun ships only flat V1 palettes, so the V2 resolution tests read this copy instead of a
// built-in theme). `getOpenCodeClassicTheme` matches upstream's accessor name for the same
// document, for test bodies merged from upstream.
type Complete = ThemeDocument & { readonly light: ModeDefinition; readonly dark: ModeDefinition }

let decoded: Complete | undefined

export function getOpenCodeTheme(): Complete {
  decoded ??= Schema.decodeUnknownSync(ThemeDocument)(source) as Complete
  return decoded
}

export const getOpenCodeClassicTheme = getOpenCodeTheme
