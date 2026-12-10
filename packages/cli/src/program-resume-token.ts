export * as ProgramResumeToken from "./program-resume-token"

type Held =
  | { readonly type: "none" }
  | { readonly type: "captured"; readonly token: string }
  | { readonly type: "taken" }

let held: Held = { type: "none" }

/** Reads the pane's OSC 7577 token at startup; the caller removes it from the environment. */
export function capture(env: NodeJS.ProcessEnv = process.env) {
  const token = env.OSC7577_TOKEN
  // The protocol's token alphabet; anything else did not come from a terminal that implements it.
  held = token && /^[A-Za-z0-9_-]{22,64}$/.test(token) ? { type: "captured", token } : { type: "none" }
}

/** Hands the token to the one reporter; later callers get nothing. */
export function take() {
  if (held.type !== "captured") return
  const token = held.token
  held = { type: "taken" }
  return token
}
