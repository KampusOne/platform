export { LiveUser } from "./lib/live-updates";
export { NoahDesk } from "./noah/desk";
import { app } from "./app";
import { edgeSafe } from "./lib/edge-cache";
import { runtimeFlags } from "./lib/runtime-flags";
import { runSchedule } from "./services/schedule";
import type { Bindings } from "./types";

export default {
  async fetch(request: Request, env: Bindings, executionContext: ExecutionContext) {
    return edgeSafe(request, await app.fetch(request, runtimeFlags(env), executionContext));
  },
  scheduled(controller, env, executionContext) {
    executionContext.waitUntil(runSchedule(controller.cron, controller.scheduledTime, runtimeFlags(env)));
  },
} satisfies ExportedHandler<Bindings>;
