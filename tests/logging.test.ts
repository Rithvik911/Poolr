import express from "express";
import { once } from "node:events";
import { request as httpRequest, type ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createLogger } from "../src/config/logger";
import { errorHandler } from "../src/middleware/error.middleware";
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

  it("correlates HTTP logs and captures only operational request fields", async () => {
    const capture = createLogCapture();
    const logger = createLogger(capture.destination);
    const testApp = express();

    testApp.use(requestIdMiddleware);
    testApp.use(createHttpLogger(logger));
    testApp.use(express.json());
    testApp.post("/logged", (_req, res) => {
      res.status(204).end();
    });

    const response = await request(testApp)
      .post("/logged?value=private-query-value")
      .set("X-Request-Id", "logging-test-123")
      .set("Authorization", "Bearer must-not-be-logged")
      .set("Cookie", "session=private-cookie-value")
      .set("X-Custom-Secret", "private-custom-header")
      .send({ password: "private-body-value" });

    await settleLogs();

    expect(response.status).toBe(204);
    expect(response.headers["x-request-id"]).toBe("logging-test-123");

    const records = capture
      .read()
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(records).toEqual([
      expect.objectContaining({
        requestId: "logging-test-123",
        req: { method: "POST", path: "/logged" },
        msg: "HTTP request started",
      }),
      expect.objectContaining({
        requestId: "logging-test-123",
        req: { method: "POST", path: "/logged" },
        res: { statusCode: 204 },
        durationMs: expect.any(Number),
        msg: "HTTP request completed",
      }),
    ]);
    for (const privateValue of [
      "must-not-be-logged",
      "private-cookie-value",
      "private-custom-header",
      "private-query-value",
      "private-body-value",
    ]) {
      expect(capture.read()).not.toContain(privateValue);
    }
  });

  it("logs one aborted event when a client disconnects mid-upload", async () => {
    const capture = createLogCapture();
    const testApp = express();
    testApp.use(requestIdMiddleware);
    testApp.use(createHttpLogger(createLogger(capture.destination)));
    testApp.use(express.json());
    testApp.post("/upload", (_req, res) => {
      res.status(204).end();
    });
    testApp.use(errorHandler);

    const server = testApp.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Expected a TCP address for the test server");
      }

      const received = once(server, "request");
      const client = httpRequest({
        host: "127.0.0.1",
        port: address.port,
        method: "POST",
        path: "/upload",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": "100",
          "X-Request-Id": "aborted-upload-123",
        },
      });
      const failed = new Promise<never>((_resolve, reject) => {
        client.once("error", reject);
      });
      client.write('{"value":"private-unfinished-body');
      const [, response] = await Promise.race([received, failed]);
      const responseClosed = once(response as ServerResponse, "close");
      client.destroy();
      await responseClosed;
    } finally {
      const serverClosed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await serverClosed;
    }

    const output = capture.read();
    expect(output).not.toContain("private-unfinished-body");
    const records = output
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(records).toEqual([
      expect.objectContaining({
        requestId: "aborted-upload-123",
        msg: "HTTP request started",
      }),
      expect.objectContaining({
        requestId: "aborted-upload-123",
        req: { method: "POST", path: "/upload" },
        level: 40,
        durationMs: expect.any(Number),
        msg: "HTTP request aborted",
      }),
    ]);
    expect(records[1]).not.toHaveProperty("res");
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
      .map(
        (line) =>
          JSON.parse(line) as {
            level: number;
            msg: string;
            res?: { statusCode?: number };
          },
      )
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
