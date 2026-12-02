import type {
  NextFunction,
  Request,
  RequestHandler,
  Response,
} from "express";
import type { Logger } from "pino";
import { logger } from "../config/logger";

export function createHttpLogger(
  appLogger: Logger = logger,
): RequestHandler {
  return (
    req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    const startedAt = process.hrtime.bigint();
    const requestPath =
      req.originalUrl.split("?")[0] || req.path;
    const requestId = res.locals.requestId as string;
    const requestLogger = appLogger.child({ requestId });

    res.locals.logger = requestLogger;

    requestLogger.info(
      {
        req: {
          method: req.method,
          path: requestPath,
          headers: req.headers,
        },
      },
      "HTTP request started",
    );

    res.once("finish", () => {
      const durationMs =
        Number(process.hrtime.bigint() - startedAt) /
        1_000_000;

      const context = {
        req: {
          method: req.method,
          path: requestPath,
        },
        res: {
          statusCode: res.statusCode,
        },
        durationMs:
          Math.round(durationMs * 100) / 100,
      };

      if (res.statusCode >= 500) {
        requestLogger.error(
          context,
          "HTTP request completed",
        );
        return;
      }

      if (res.statusCode >= 400) {
        requestLogger.warn(
          context,
          "HTTP request completed",
        );
        return;
      }

      requestLogger.info(
        context,
        "HTTP request completed",
      );
    });

    next();
  };
}

export const httpLogger = createHttpLogger();
