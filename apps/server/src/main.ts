import { buildApp } from "./app.js";
import { loadConfig } from "./config/env.js";

const config = loadConfig();
const app = await buildApp(config);
let shuttingDown = false;

const shutdown = async (reason: string, exitCode: number): Promise<void> => {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ reason }, "Shutting down");
  try {
    await app.close();
  } catch (error) {
    app.log.error({ err: error }, "Failed to close server cleanly");
    exitCode = 1;
  }
  process.exitCode = exitCode;
};

process.once("SIGINT", () => void shutdown("SIGINT", 0));
process.once("SIGTERM", () => void shutdown("SIGTERM", 0));
process.once("uncaughtException", (error) => {
  app.log.fatal({ err: error }, "Uncaught exception");
  void shutdown("uncaughtException", 1);
});
process.once("unhandledRejection", (error) => {
  app.log.fatal({ err: error }, "Unhandled rejection");
  void shutdown("unhandledRejection", 1);
});

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.fatal({ err: error }, "Failed to start server");
  await shutdown("startupFailure", 1);
}
