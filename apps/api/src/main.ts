import { createApi } from "./application";

async function start() {
  const { app, env } = await createApi();
  await app.listen(env.API_PORT, env.API_HOST);
}

void start().catch(() => {
  console.error(
    "API startup failed. Check the environment and listen address.",
  );
  process.exitCode = 1;
});
