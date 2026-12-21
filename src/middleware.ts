import { defineMiddleware } from "astro:middleware";
import { checkAnthropicTraffic, createAnthropicBlockResponse } from "./utils/block-anthropic";

export const onRequest = defineMiddleware((context, next) => {
  if (context.isPrerendered) {
    return next();
  }
  if (checkAnthropicTraffic(context.request).blocked) {
    return createAnthropicBlockResponse();
  }
  return next();
});
