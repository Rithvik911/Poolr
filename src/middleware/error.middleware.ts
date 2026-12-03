import type {
  NextFunction,
  Request,
  Response,
} from "express";
import type { Logger } from "pino";
import { logger } from "../config/logger";
import { AppError } from "../errors/app-error";

function isMalformedJsonError(
  error: unknown,
): boolean {
  return (
    error instanceof SyntaxError &&
    "status" in error &&
    error.status === 400 &&
    "body" in error
  );
}

export function notFoundMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  next(
    new AppError({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Route not found",
      details: {
        method: req.method,
        path: req.originalUrl,
      },
    }),
  );
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const parserErrorType =
    error instanceof Error && "type" in error ? error.type : undefined;
  // The connection is gone. The HTTP logger records the interrupted request.
  if (parserErrorType === "request.aborted") return;

  const requestId = res.locals.requestId as string;
  const requestLogger =
    (res.locals.logger as Logger | undefined) ??
    logger.child({ requestId });

  let appError: AppError;
  let unexpectedError: unknown;

  if (error instanceof AppError) {
    appError = error;
  } else if (isMalformedJsonError(error)) {
    appError = new AppError({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "Request body contains invalid JSON",
    });
  } else if (parserErrorType === "entity.too.large") {
    appError = new AppError({
      statusCode: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: "Request body exceeds the 100 KB limit",
    });
  } else {
    unexpectedError = error;

    appError = new AppError({
      statusCode: 500,
      code: "INTERNAL",
      message: "An unexpected error occurred",
    });
  }

  const logContext = {
    statusCode: appError.statusCode,
    errorCode: appError.code,
    ...(unexpectedError === undefined
      ? {}
      : { err: unexpectedError }),
  };

  if (appError.statusCode >= 500) {
    requestLogger.error(logContext, "Request failed");
  } else {
    requestLogger.warn(logContext, "Request rejected");
  }

  res.status(appError.statusCode).json({
    error: {
      code: appError.code,
      message: appError.message,
      details: appError.details ?? {},
      requestId,
    },
  });
}
