import astroWorker from "./dist/_worker.js/index.js";
import { checkAnthropicTraffic, createAnthropicBlockResponse } from "./src/utils/block-anthropic";

export default {
  fetch(request: Request, env: unknown, ctx: unknown): Response | Promise<Response> {
    if (checkAnthropicTraffic(request).blocked) {
      return createAnthropicBlockResponse();
    }
    return astroWorker.fetch(request, env, ctx);
  },
};
