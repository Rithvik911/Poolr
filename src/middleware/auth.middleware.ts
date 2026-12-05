import type {
  NextFunction,
  Request,
  RequestHandler,
  Response,
} from "express";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import { AppError } from "../errors/app-error";
import { UserModel, type User } from "../models/user.model";
import {
  systemClock,
  type Clock,
} from "../utils/clock";

function createUnauthenticatedError(message: string): AppError {
  return new AppError({
    statusCode: 401,
    code: "UNAUTHENTICATED",
    message,
  });
}

export function createRequireAuth(
  clock: Clock = systemClock,
): RequestHandler {
  return (
    req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    const authorization = req.headers.authorization;

    if (!authorization) {
      next(
        createUnauthenticatedError(
          "Authorization header is required",
        ),
      );
      return;
    }

    const credential = /^Bearer (\S+)$/.exec(authorization);

    if (!credential) {
      next(
        createUnauthenticatedError(
          "Authorization header must use the Bearer scheme",
        ),
      );
      return;
    }

    const secret = process.env.JWT_SECRET;

    if (!secret || secret.length < 32) {
      next(
        new Error(
          "JWT_SECRET is missing or shorter than 32 characters",
        ),
      );
      return;
    }

    try {
      const payload = jwt.verify(credential[1], secret, {
        algorithms: ["HS256"],
        clockTimestamp: Math.floor(
          clock.now().getTime() / 1_000,
        ),
      });

      if (
        typeof payload === "string" ||
        typeof payload.userId !== "string" ||
        !Types.ObjectId.isValid(payload.userId) ||
        typeof payload.exp !== "number"
      ) {
        next(
          createUnauthenticatedError(
            "Access token is invalid or expired",
          ),
        );
        return;
      }

      res.locals.userId = payload.userId;
      next();
    } catch {
      next(
        createUnauthenticatedError(
          "Access token is invalid or expired",
        ),
      );
    }
  };
}

export const requireAuth = createRequireAuth();

export interface AuthLocals {
  userId: string;
  user: User & { _id: Types.ObjectId };
}

const loadAccount: RequestHandler = async (_req, res, next) => {
  const user = await UserModel.findById(res.locals.userId)
    .select("name email isDriver role");

  if (!user) {
    throw new AppError({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "User not found",
    });
  }

  res.locals.user = user;
  next();
};

export const requireUser = [requireAuth, loadAccount];

const checkDriver: RequestHandler = (_req, res, next) => {
  const user: AuthLocals["user"] = res.locals.user;
  if (!user.isDriver) {
    throw new AppError({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Driver capability is required to create a ride",
    });
  }
  next();
};

const checkAdmin: RequestHandler = (_req, res, next) => {
  const user: AuthLocals["user"] = res.locals.user;
  if (user.role !== "ADMIN") {
    throw new AppError({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Administrator role is required",
    });
  }
  next();
};

export const requireDriver = [...requireUser, checkDriver];
export const requireAdmin = [...requireUser, checkAdmin];
