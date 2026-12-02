
import jwt from "jsonwebtoken";
import {
  systemClock,
  type Clock,
} from "./clock";

export function generateAccessToken(
  userId: string,
  clock: Clock = systemClock,
): string {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET is missing or too short");
  }

  return jwt.sign(
    {
      userId,
      iat: Math.floor(clock.now().getTime() / 1_000),
    },
    secret,
    {
      algorithm: "HS256",
      expiresIn: "60m"
    }
  );
}
