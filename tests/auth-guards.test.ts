import express, { type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { expect, it } from "vitest";
import app from "../src/app";
import { requireAdmin } from "../src/middleware/auth.middleware";
import { errorHandler } from "../src/middleware/error.middleware";
import { requestIdMiddleware } from "../src/middleware/request-id.middleware";
import { UserModel } from "../src/models/user.model";
import { generateAccessToken } from "../src/utils/jwt";
import { expectApiError } from "./api-contract-assertions";

it("checks privileges against the current account when publishing a ride", async () => {
  const account = await UserModel.create({
    name: "Admin Passenger",
    email: "auth.guard.driver@example.com",
    passwordHash: "unused-in-guard-tests",
    role: "ADMIN",
  });
  const bearer = `Bearer ${generateAccessToken(account.id)}`;
  const publish = () =>
    request(app)
      .post("/v1/rides")
      .set("Authorization", bearer)
      .send({
        route: {
          type: "LineString",
          coordinates: [
            [77.59, 12.97],
            [77.6, 12.97],
          ],
        },
        departureTime: new Date(Date.now() + 3_600_000).toISOString(),
        seatsTotal: 1,
        pricePerSeatPaise: 12_000,
      });

  const denied = await publish();
  expectApiError(
    denied,
    403,
    "FORBIDDEN",
    "Driver capability is required to create a ride",
  );

  await UserModel.updateOne({ _id: account._id }, { isDriver: true });
  const created = await publish().expect(201);
  expect(created.body.data.driverId).toBe(account.id);

  await UserModel.updateOne({ _id: account._id }, { isDriver: false });
  await publish().expect(403);
});

it("distinguishes an admin from a driver and checks role changes without a new token", async () => {
  const account = await UserModel.create({
    name: "Driver",
    email: "auth.guard.admin@example.com",
    passwordHash: "unused-in-guard-tests",
    isDriver: true,
  });
  const guardedApp = express();
  guardedApp.use(requestIdMiddleware);
  guardedApp.get(
    "/restricted",
    requireAdmin,
    (_req: Request, res: Response) => {
      res.sendStatus(204);
    },
  );
  guardedApp.use(errorHandler);

  await request(guardedApp).get("/restricted").expect(401);

  const bearer = `Bearer ${generateAccessToken(account.id)}`;
  const adminRequest = () =>
    request(guardedApp).get("/restricted").set("Authorization", bearer);

  const denied = await adminRequest();
  expectApiError(denied, 403, "FORBIDDEN", "Administrator role is required");

  await UserModel.updateOne({ _id: account._id }, { role: "ADMIN" });
  await adminRequest().expect(204);

  await UserModel.updateOne({ _id: account._id }, { role: "USER" });
  await adminRequest().expect(403);
});

it("blocks ride search using the token of a deleted account", async () => {
  const { insertedId } = await UserModel.collection.insertOne({
    name: "Legacy Rider",
    email: "auth.guard.deleted@example.com",
    passwordHash: "unused-in-guard-tests",
    isDriver: false,
  });
  const bearer = `Bearer ${generateAccessToken(insertedId.toString())}`;

  const search = () =>
    request(app)
      .get("/v1/rides/search")
      .query({ pickupLng: 77.59, pickupLat: 12.97 })
      .set("Authorization", bearer);

  await search().expect(200);
  await UserModel.deleteOne({ _id: insertedId });
  const denied = await search();
  expectApiError(denied, 404, "NOT_FOUND", "User not found");
});

it.each([
  { userId: "invalid-user-id", exp: Math.floor(Date.now() / 1_000) + 3_600 },
  { userId: "507f1f77bcf86cd799439011" },
])(
  "rejects a signed token without the required identity and expiry",
  async (claims) => {
    const token = jwt.sign(claims, process.env.JWT_SECRET!);
    const response = await request(app)
      .get("/v1/me")
      .set("Authorization", `Bearer ${token}`);
    expectApiError(
      response,
      401,
      "UNAUTHENTICATED",
      "Access token is invalid or expired",
    );
  },
);
