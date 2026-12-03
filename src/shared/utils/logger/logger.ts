import winston from 'winston';

const logLevel = process.env.NODE_ENV === 'production' ? 'info' : 'debug';

const jsonFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.json(),
);

const consoleFormat =
  process.env.NODE_ENV === 'production'
    ? jsonFormat
    : winston.format.combine(
        winston.format.colorize(),
        winston.format.simple(),
        winston.format.printf(({ level, message, ...meta }) => {
          return `${level}: ${message} ${
            Object.keys(meta).length ? JSON.stringify(meta, null, 2) : ''
          }`;
        }),
      );

const transports = [new winston.transports.Console({ format: consoleFormat })];

export const logger = winston.createLogger({
  level: logLevel,
  format: jsonFormat,
  transports,
});
