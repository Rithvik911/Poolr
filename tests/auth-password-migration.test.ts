import { verify } from "argon2";
import bcrypt from "bcrypt";
import request from "supertest";
import { expect, it, vi } from "vitest";
import app from "../src/app";
import { UserModel } from "../src/models/user.model";
import { expectApiError } from "./api-contract-assertions";

const email = "legacy.account@example.com";
const password = "My existing password";

async function seedLegacyAccount(legacyPassword = password) {
  const passwordHash = await bcrypt.hash(legacyPassword, 12);
  // Insert the original document shape, before the role field existed.
  const { insertedId } = await UserModel.collection.insertOne({
    name: "Legacy Account",
    email,
    passwordHash,
    isDriver: true,
  });
  return { id: insertedId, passwordHash };
}

function login(candidate: string) {
  return request(app)
    .post("/v1/auth/login")
    .send({ email, password: candidate });
}

it("upgrades an existing account on login and accepts the same password again", async () => {
  const { id, passwordHash } = await seedLegacyAccount();
  const response = await login(password).expect(200);
  expect(response.body.user).toEqual({
    id: id.toString(),
    name: "Legacy Account",
    email,
    isDriver: true,
  });

  const saved = await UserModel.findById(id).select("+passwordHash").orFail();
  expect(saved.passwordHash).not.toBe(passwordHash);
  expect(saved.passwordHash).toMatch(/^\$argon2id\$/);
  expect(await verify(saved.passwordHash, password)).toBe(true);
  await login(password).expect(200);

  const afterRepeat = await UserModel.findById(id)
    .select("+passwordHash")
    .orFail();
  expect(afterRepeat.passwordHash).toBe(saved.passwordHash);
});

it("does not change a bcrypt hash when the submitted password is wrong", async () => {
  const { id, passwordHash } = await seedLegacyAccount();
  const response = await login("Incorrect password");
  expectApiError(
    response,
    401,
    "INVALID_CREDENTIALS",
    "Invalid email or password",
  );
  const saved = await UserModel.findById(id).select("+passwordHash").orFail();
  expect(saved.passwordHash).toBe(passwordHash);
});

it("keeps both concurrent logins valid while upgrading the same account", async () => {
  const { id } = await seedLegacyAccount();
  const responses = await Promise.all([login(password), login(password)]);
  for (const response of responses) {
    expect(response.status).toBe(200);
    expect(response.body.user.id).toBe(id.toString());
  }
  const saved = await UserModel.findById(id).select("+passwordHash").orFail();
  expect(saved.passwordHash).toMatch(/^\$argon2id\$/);
  expect(await verify(saved.passwordHash, password)).toBe(true);
});

it("does not replace a password with extra bytes ignored by bcrypt", async () => {
  const original = "é".repeat(36);
  const { id, passwordHash } = await seedLegacyAccount(original);

  await login(original + "suffix").expect(200);
  const saved = await UserModel.findById(id).select("+passwordHash").orFail();
  expect(saved.passwordHash).toBe(passwordHash);

  await login(original).expect(200);
  const upgraded = await UserModel.findById(id)
    .select("+passwordHash")
    .orFail();
  expect(await verify(upgraded.passwordHash, original)).toBe(true);
  await login(original + "suffix").expect(401);
});

it("keeps login working when writing the upgraded hash fails", async () => {
  const { id, passwordHash } = await seedLegacyAccount();
  const update = vi
    .spyOn(UserModel, "updateOne")
    .mockRejectedValueOnce(new Error("Temporary write failure"));

  try {
    await login(password).expect(200);
    const saved = await UserModel.findById(id).select("+passwordHash").orFail();
    expect(saved.passwordHash).toBe(passwordHash);
  } finally {
    update.mockRestore();
  }

  await login(password).expect(200);
  const upgraded = await UserModel.findById(id)
    .select("+passwordHash")
    .orFail();
  expect(upgraded.passwordHash).toMatch(/^\$argon2id\$/);
});
