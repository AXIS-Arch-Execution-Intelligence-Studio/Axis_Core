Browser stand-ins for the few Node modules `@slack/web-api` imports (see `vite.config.ts`).
Only the parts the SDK uses for ordinary API calls are implemented; file upload and compressed
responses are not available in the browser build.
