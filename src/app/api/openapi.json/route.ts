import { APP_NAME } from "@/lib/constants";

export const runtime = "nodejs";

export async function GET() {
  const base = process.env.APP_URL ?? "http://localhost:3000";
  const spec = {
    openapi: "3.1.0",
    info: {
      title: `${APP_NAME} API`,
      version: "1.0.0",
      description: "Workspace-scoped uptime monitoring API.",
    },
    servers: [{ url: base }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "pw_live_*" },
      },
      schemas: {
        Monitor: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            name: { type: "string" },
            type: { type: "string", enum: ["http", "api", "ping", "tcp", "keyword", "dns", "ssl", "domain", "heartbeat"] },
            target: { type: "string" },
            intervalSeconds: { type: "integer" },
            status: { type: "string", enum: ["up", "down", "degraded", "paused", "unknown", "maintenance"] },
            lastCheckedAt: { type: ["string", "null"], format: "date-time" },
            lastResponseTimeMs: { type: ["integer", "null"] },
            sslExpiresAt: { type: ["string", "null"], format: "date-time" },
            domainExpiresAt: { type: ["string", "null"], format: "date-time" },
            createdAt: { type: "string", format: "date-time" },
            updatedAt: { type: "string", format: "date-time" },
          },
        },
        Incident: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            number: { type: "integer" },
            title: { type: "string" },
            status: { type: "string", enum: ["open", "acknowledged", "resolved"] },
            severity: { type: "string", enum: ["p1", "p2", "p3", "p4"] },
            monitorId: { type: "string", format: "uuid" },
            monitorName: { type: "string" },
            startedAt: { type: "string", format: "date-time" },
            detectedAt: { type: "string", format: "date-time" },
            resolvedAt: { type: ["string", "null"], format: "date-time" },
            durationSeconds: { type: ["integer", "null"] },
            rootCause: { type: "string" },
          },
        },
        Error: {
          type: "object",
          properties: { error: { type: "string" }, code: { type: "string" } },
        },
      },
    },
    paths: {
      "/api/v1/monitors": {
        get: {
          summary: "List monitors",
          tags: ["Monitors"],
          responses: {
            "200": {
              description: "Monitor list",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { type: "array", items: { $ref: "#/components/schemas/Monitor" } },
                      meta: { type: "object", properties: { total: { type: "integer" }, workspaceId: { type: "string" } } },
                    },
                  },
                },
              },
            },
            "401": { description: "Unauthorized", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          },
        },
        post: {
          summary: "Create a monitor",
          tags: ["Monitors"],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name", "type", "target", "intervalSeconds"],
                  properties: {
                    name: { type: "string" },
                    type: { type: "string" },
                    target: { type: "string" },
                    intervalSeconds: { type: "integer", enum: [30, 60, 180, 300, 600, 900, 1800, 3600] },
                    timeoutMs: { type: "integer" },
                    tags: { type: "array", items: { type: "string" } },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Created" }, "422": { description: "Validation error" } },
        },
      },
      "/api/v1/monitors/{id}": {
        get: {
          summary: "Get a monitor",
          tags: ["Monitors"],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
          responses: { "200": { description: "Monitor with checks and incidents" }, "404": { description: "Not found" } },
        },
      },
      "/api/v1/incidents": {
        get: {
          summary: "List incidents",
          tags: ["Incidents"],
          parameters: [
            { name: "status", in: "query", schema: { type: "string", enum: ["open", "acknowledged", "resolved"] } },
            { name: "page", in: "query", schema: { type: "integer", minimum: 1 } },
            { name: "pageSize", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
          ],
          responses: {
            "200": {
              description: "Incident list",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { type: "array", items: { $ref: "#/components/schemas/Incident" } },
                      meta: { type: "object" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
  return Response.json(spec, {
    headers: { "cache-control": "public, max-age=300", "content-type": "application/json" },
  });
}
