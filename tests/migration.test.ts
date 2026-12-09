import { execFile } from "node:child_process";
import { promisify } from "node:util";
import mongoose from "mongoose";
import { expect, it } from "vitest";

const execFileAsync = promisify(execFile);

it("can rerun the migration and enforce database constraints", async () => {
  const database = mongoose.connection.db!;
  const migrationArgs = [
    "--import",
    "tsx",
    "migrations/001-create-ride-collection.ts",
  ];
  const options = {
    env: { ...process.env, NODE_ENV: "production" },
    timeout: 8_000,
  };

  await execFileAsync(process.execPath, migrationArgs, options);
  await execFileAsync(process.execPath, migrationArgs, options);

  const rides = database.collection("rides");
  expect(await rides.indexes()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: { route: "2dsphere" } }),
      expect.objectContaining({ key: { status: 1, departureTime: 1 } }),
      expect.objectContaining({ key: { driverId: 1, departureTime: -1 } }),
    ]),
  );
  expect(await database.collection("users").indexes()).toContainEqual(
    expect.objectContaining({ key: { email: 1 }, unique: true }),
  );

  const { insertedId } = await rides.insertOne({
    route: {
      type: "LineString",
      coordinates: [
        [77.59, 12.97],
        [77.6, 12.97],
      ],
    },
    seatsTotal: 2,
    seatsAvailable: 2,
  });
  await expect(
    rides.updateOne({ _id: insertedId }, { $set: { seatsAvailable: 3 } }),
  ).rejects.toMatchObject({ code: 121 });
}, 20_000);
