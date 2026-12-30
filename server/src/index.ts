export { LiveUser } from "./lib/live-updates";
export { NoahDesk } from "./noah/desk";
import { app } from "./app";
import { edgeSafe } from "./lib/edge-cache";
import { countedAI } from "./lib/ai-allowance";
import { runtimeFlags } from "./lib/runtime-flags";
import { runSchedule } from "./services/schedule";
import type { Bindings } from "./types";

export default {
  async fetch(request: Request, env: Bindings, executionContext: ExecutionContext) {
    return edgeSafe(request, await app.fetch(request, countedAI(runtimeFlags(env), (work) => executionContext.waitUntil(work)), executionContext));
  },
  scheduled(controller, env, executionContext) {
    executionContext.waitUntil(runSchedule(controller.cron, controller.scheduledTime, countedAI(runtimeFlags(env), (work) => executionContext.waitUntil(work))));
  },
} satisfies ExportedHandler<Bindings>;
