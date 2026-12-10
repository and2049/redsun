import { Event } from "@opencode/schema/event"
import { Effect, Stream } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { EventFeed } from "../event-feed"
import { RemoteService } from "../remote-control"
import { RemoteControlAccess } from "../remote-control-access"

export const EventHandler = HttpApiBuilder.group(Api, "server.event", (handlers) =>
  Effect.gen(function* () {
    const feed = yield* EventFeed.Service
    const remote = yield* RemoteService.Service
    return handlers.handleRaw("event.subscribe", (ctx) =>
      Effect.gen(function* () {
        const principal = yield* Effect.serviceOption(RemoteService.Principal)
        const source = Stream.unwrap(
          feed.subscribe(ctx.query.types).pipe(
            Effect.map((subscription) =>
              Stream.make(
                EventFeed.frame({
                  id: Event.ID.create(),
                  type: "server.connected",
                  data: { stream: subscription.id },
                }),
              ).pipe(Stream.concat(subscription.events)),
            ),
          ),
        )
        const output =
          principal._tag === "None"
            ? source
            : source.pipe(
                Stream.map(RemoteControlAccess.eventFrame),
                Stream.filter((frame) => frame !== ""),
                Stream.merge(
                  Stream.fromEffect(
                    Effect.callback<string>((resume) => {
                      const disconnect = remote.connect(principal.value, () => resume(Effect.succeed("")))
                      return Effect.sync(disconnect)
                    }),
                  ),
                  { haltStrategy: "right" },
                ),
              )
        const heartbeat = Stream.tick("15 seconds").pipe(Stream.map(() => ": heartbeat\n\n"))
        return HttpServerResponse.stream(
          output.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }), Stream.encodeText),
          {
            contentType: "text/event-stream",
            headers: {
              "Cache-Control": "no-cache, no-transform",
              "X-Accel-Buffering": "no",
              "X-Content-Type-Options": "nosniff",
            },
          },
        )
      }),
    )
  }),
)
