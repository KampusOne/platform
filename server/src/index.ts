export { LiveUser } from "./lib/live-updates";
import { app } from "./app";
import { runtimeFlags } from "./lib/runtime-flags";
import { runSchedule } from "./services/schedule";
import type { Bindings } from "./types";

export default {
  fetch: (request: Request, env: Bindings, executionContext: ExecutionContext) => app.fetch(request, runtimeFlags(env), executionContext),
  scheduled(controller, env, executionContext) {
    executionContext.waitUntil(runSchedule(controller.cron, controller.scheduledTime, runtimeFlags(env)));
  },
} satisfies ExportedHandler<Bindings>;
