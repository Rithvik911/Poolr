import express from "express";
import { PassThrough } from "node:stream";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createLogger } from "../src/config/logger";
import { createHttpLogger } from "../src/middleware/http-logger.middleware";
import { requestIdMiddleware } from "../src/middleware/request-id.middleware";

function createLogCapture() {
  const destination = new PassThrough();
  const chunks: string[] = [];

  destination.on("data", (chunk: Buffer) => {
    chunks.push(chunk.toString("utf8"));
  });

  return {
    destination,
    read: () => chunks.join(""),
  };
}

async function settleLogs(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe("structured logging", () => {
  it("redacts authorization, token, password, and secret fields", async () => {
    const capture = createLogCapture();
    const logger = createLogger(capture.destination);

    logger.info(
      {
        authorization: "Bearer top-secret-token",
        accessToken: "access-token-value",
        password: "correct-horse-battery-staple",
        secret: "service-secret-value",
        req: {
          headers: {
            authorization: "Bearer nested-token",
          },
        },
      },
      "sensitive values",
    );

    await settleLogs();

    const output = capture.read();

    expect(output).toContain("[REDACTED]");
    expect(output).not.toContain("top-secret-token");
    expect(output).not.toContain("access-token-value");
    expect(output).not.toContain("correct-horse-battery-staple");
    expect(output).not.toContain("service-secret-value");
    expect(output).not.toContain("nested-token");
  });

  it("correlates HTTP logs with the response request ID", async () => {
    const capture = createLogCapture();
    const logger = createLogger(capture.destination);
    const testApp = express();

    testApp.use(requestIdMiddleware);
    testApp.use(createHttpLogger(logger));
    testApp.get("/logged", (_req, res) => {
      res.status(204).end();
    });

    const response = await request(testApp)
      .get("/logged")
      .set("X-Request-Id", "logging-test-123")
      .set("Authorization", "Bearer must-not-be-logged");

    await settleLogs();

    expect(response.status).toBe(204);
    expect(response.headers["x-request-id"]).toBe(
      "logging-test-123",
    );

    const records = capture
      .read()
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          requestId: "logging-test-123",
          msg: "HTTP request started",
        }),
        expect.objectContaining({
          requestId: "logging-test-123",
          msg: "HTTP request completed",
        }),
      ]),
    );
    expect(capture.read()).not.toContain("must-not-be-logged");
  });

  it("uses warning and error levels for unsuccessful responses", async () => {
    const capture = createLogCapture();
    const logger = createLogger(capture.destination);
    const testApp = express();

    testApp.use(requestIdMiddleware);
    testApp.use(createHttpLogger(logger));
    testApp.get("/rejected", (_req, res) => {
      res.status(400).end();
    });
    testApp.get("/failed", (_req, res) => {
      res.status(500).end();
    });

    await request(testApp).get("/rejected");
    await request(testApp).get("/failed");
    await settleLogs();

    const completedRecords = capture
      .read()
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as {
        level: number;
        msg: string;
        res?: { statusCode?: number };
      })
      .filter(({ msg }) => msg === "HTTP request completed");

    expect(completedRecords).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: 40,
          res: expect.objectContaining({ statusCode: 400 }),
        }),
        expect.objectContaining({
          level: 50,
          res: expect.objectContaining({ statusCode: 500 }),
        }),
      ]),
    );
  });
});
