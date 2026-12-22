## [API](https://opencode.ai/docs/build/api)

redsun exposes an HTTP API from its server.

Use your built-in tools first (including `tools.opencode.*` and other Code Mode
namespaces in `search(...)`). Only fall back to `fetch("opencode:///api/...")`
for things they do not cover. It reaches this redsun server,
already signed in, and uses the session's directory. The `sessionID` global
holds the calling session's ID:

```js
const session = await (await fetch(`opencode:///api/session/${sessionID}`)).json()
```

Read `skill://redsun/api.md` for the available endpoints, then the file it
points to for the group you need.
