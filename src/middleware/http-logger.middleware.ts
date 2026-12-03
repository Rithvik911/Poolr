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
    const requestId = res.locals.requestId as string;
    const requestLogger = appLogger.child({ requestId });
    const request = { method: req.method, path: req.path };

    res.locals.logger = requestLogger;

    requestLogger.info({ req: request }, "HTTP request started");

    function elapsedMs(): number {
      const durationMs =
        Number(process.hrtime.bigint() - startedAt) /
        1_000_000;
      return Math.round(durationMs * 100) / 100;
    }

    function logCompleted(): void {
      res.off("close", logAborted);

      const context = {
        req: request,
        res: {
          statusCode: res.statusCode,
        },
        durationMs: elapsedMs(),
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
    }

    function logAborted(): void {
      res.off("finish", logCompleted);
      requestLogger.warn(
        { req: request, durationMs: elapsedMs() },
        "HTTP request aborted",
      );
    }

    res.once("finish", logCompleted);
    res.once("close", logAborted);
    next();
  };
}

export const httpLogger = createHttpLogger();
