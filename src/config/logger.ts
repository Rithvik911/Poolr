import pino, {
  type DestinationStream,
  type Logger,
  type LoggerOptions,
} from "pino";

const REDACTED_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "authorization",
  "password",
  "passwordHash",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "*.authorization",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.secret",
];

export function createLogger(
  destination?: DestinationStream,
): Logger {
  const level =
    process.env.LOG_LEVEL ??
    (process.env.NODE_ENV === "test" && !destination
      ? "silent"
      : "info");

  const options: LoggerOptions = {
    level,
    base: {
      service: "poolr-api",
      environment: process.env.NODE_ENV ?? "development",
    },
    redact: {
      paths: REDACTED_PATHS,
      censor: "[REDACTED]",
    },
    serializers: {
      err: pino.stdSerializers.err,
    },
  };

  return destination
    ? pino(options, destination)
    : pino(options);
}

export const logger = createLogger();
