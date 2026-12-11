import mongoose from "mongoose";
import { expect, it } from "vitest";

const Item = mongoose.model(
  "TransactionRegressionItem",
  new mongoose.Schema({ label: { type: String, required: true } }),
);

it("rolls back writes in the transaction and keeps the write without a session", async () => {
  await Item.createCollection();
  const session = await mongoose.startSession();
  const intentionalAbort = new Error("Intentional S1 rollback");

  try {
    await expect(
      session.withTransaction(async () => {
        await Item.create([{ label: "inside-1" }, { label: "inside-2" }], {
          session,
          ordered: true,
        });
        const inside = await Item.find().sort({ label: 1 }).session(session);
        expect(inside.map((item) => item.label)).toEqual([
          "inside-1",
          "inside-2",
        ]);

        await Item.create({ label: "outside" });
        throw intentionalAbort;
      }),
    ).rejects.toBe(intentionalAbort);
  } finally {
    await session.endSession();
  }

  const remaining = await Item.find();
  expect(remaining.map((item) => item.label)).toEqual(["outside"]);
});
