import { argon2id, hash, verify, type HashOptions } from "argon2";
import bcrypt from "bcrypt";
import { logger } from "../config/logger";
import { UserModel } from "../models/user.model";
import {
  systemClock,
  type Clock,
} from "../utils/clock";
import { generateAccessToken } from "../utils/jwt";
import { toUserResponse } from "../utils/user-response";
import type {
  RegisterInput,
  LoginInput,
} from "../validators/auth.validator";

const ARGON2_OPTIONS: HashOptions = {
  type: argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};
const BCRYPT_MAX_PASSWORD_BYTES = 72;

// Each failed login does one verification with each algorithm during migration.
const DUMMY_BCRYPT_HASH =
  "$2b$12$oQr.KviMAiTOL/miK3gAPescx82PTs2H2/DLptxKP4Ph2YHyZexfW";
const DUMMY_ARGON2_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$vXFj5R5SekRAUS0TKwp/bQ$sewivfm522HMllhG8v14tzl0niIsvDbuA3xVmQ+vpcg";

async function verifyPassword(password: string, storedHash: string) {
  const legacy = storedHash.startsWith("$2b$") || storedHash.startsWith("$2a$");
  if (legacy) {
    const matches = await bcrypt.compare(password, storedHash);
    if (!matches) await verify(DUMMY_ARGON2_HASH, password);
    return { matches, legacy };
  }

  const argon2Hash = storedHash.startsWith("$argon2id$");
  const matches = await verify(
    argon2Hash ? storedHash : DUMMY_ARGON2_HASH,
    password,
  );
  if (argon2Hash && matches) return { matches: true, legacy };

  await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
  return { matches: false, legacy };
}

export class EmailAlreadyExistsError extends Error {
  constructor() {
    super("Email already registered");
    this.name = "EmailAlreadyExistsError";
  }
}
export async function registerUser(
  input: RegisterInput,
  clock: Clock = systemClock,
) {
  // Check whether this email is already registered
  const existingUser = await UserModel.findOne({
    email: input.email,
  });

  if (existingUser) {
    throw new EmailAlreadyExistsError();
  }

  // Hash the password before storing it
  const passwordHash = await hash(input.password, ARGON2_OPTIONS);

  // Save the new user in MongoDB
  const user = await UserModel.create({
    name: input.name,
    email: input.email,
    passwordHash,
    isDriver: input.isDriver,
  });

  const safeUser = toUserResponse(user);

  return {
    user: safeUser,
    accessToken: generateAccessToken(safeUser.id, clock),
  };
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super("Invalid email or password");
    this.name = "InvalidCredentialsError";
  }
}

export async function loginUser(
  input: LoginInput,
  clock: Clock = systemClock,
) {
  const user = await UserModel.findOne({ email: input.email }).select(
    "+passwordHash",
  );

  const storedHash = user?.passwordHash ?? "";
  const { matches, legacy } = await verifyPassword(
    input.password,
    storedHash,
  );

  if (!user || !matches) {
    throw new InvalidCredentialsError();
  }

  // bcrypt ignores bytes after its limit. An input with extra bytes may
  // authenticate, but must not replace the user's actual password.
  if (
    legacy &&
    Buffer.byteLength(input.password, "utf8") <= BCRYPT_MAX_PASSWORD_BYTES
  ) {
    try {
      const passwordHash = await hash(input.password, ARGON2_OPTIONS);
      await UserModel.updateOne(
        { _id: user._id, passwordHash: storedHash },
        { $set: { passwordHash } },
      );
    } catch {
      logger.warn(
        { userId: user._id.toString() },
        "Legacy password hash upgrade failed",
      );
    }
  }

  return {
    accessToken: generateAccessToken(user._id.toString(), clock),
    user: toUserResponse(user),
  };
}
