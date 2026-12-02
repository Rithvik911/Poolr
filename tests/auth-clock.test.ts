import express, { type Express } from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../src/middleware/error.middleware";
import { createRequireAuth } from "../src/middleware/auth.middleware";
import { requestIdMiddleware } from "../src/middleware/request-id.middleware";
import type { Clock } from "../src/utils/clock";
import { generateAccessToken } from "../src/utils/jwt";
import { expectApiError } from "./api-contract-assertions";

const USER_ID = "507f1f77bcf86cd799439011";
const ISSUED_AT = new Date("2026-11-20T09:00:00.000Z");

function fixedClock(instant: Date): Clock {
  return {
    now: () => new Date(instant),
  };
}

function createProtectedApp(clock: Clock): Express {
  const testApp = express();

  testApp.use(requestIdMiddleware);
  testApp.get(
    "/protected",
    createRequireAuth(clock),
    (_req, res) => {
      res.status(200).json({ userId: res.locals.userId });
    },
  );
  testApp.use(errorHandler);

  return testApp;
}

describe("Authentication Clock", () => {
  it("issues a token at the injected time with a one-hour lifetime", () => {
    const token = generateAccessToken(
      USER_ID,
      fixedClock(ISSUED_AT),
    );
    const payload = jwt.decode(token);

    expect(payload).toMatchObject({
      userId: USER_ID,
      iat: Math.floor(ISSUED_AT.getTime() / 1_000),
      exp: Math.floor(ISSUED_AT.getTime() / 1_000) + 3_600,
    });
  });

  it("accepts a token one second before its expiration", async () => {
    const token = generateAccessToken(
      USER_ID,
      fixedClock(ISSUED_AT),
    );
    const verificationTime = new Date(
      ISSUED_AT.getTime() + 3_599_000,
    );

    const response = await request(
      createProtectedApp(fixedClock(verificationTime)),
    )
      .get("/protected")
      .set("Authorization", `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: USER_ID });
  });

  it("rejects a token exactly at its expiration", async () => {
    const token = generateAccessToken(
      USER_ID,
      fixedClock(ISSUED_AT),
    );
    const verificationTime = new Date(
      ISSUED_AT.getTime() + 3_600_000,
    );

    const response = await request(
      createProtectedApp(fixedClock(verificationTime)),
    )
      .get("/protected")
      .set("Authorization", `Bearer ${token}`);

    expectApiError(
      response,
      401,
      "UNAUTHENTICATED",
      "Access token is invalid or expired",
    );
  });
});
