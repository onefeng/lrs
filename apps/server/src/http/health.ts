import type { FastifyInstance } from "fastify";

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/health/live", async () => ({
    ok: true,
    data: { status: "alive" as const },
  }));

  app.get("/api/v1/health/ready", async () => ({
    ok: true,
    data: { status: "ready" as const },
  }));
}
