// ================================================================
// logger.js — Système de logs centralisé avec Winston
// ================================================================
const { createLogger, format, transports } = require('winston');
require('winston-daily-rotate-file');
const path = require('path');

const { combine, timestamp, printf, colorize, errors } = format;

// Format console lisible
const consoleFormat = printf(({ level, message, timestamp, stack }) => {
  const ts = timestamp.slice(11, 19);
  return `[${ts}] ${level}: ${stack || message}`;
});

// Format fichier JSON structuré
const fileFormat = combine(
  timestamp(),
  errors({ stack: true }),
  format.json()
);

// Rotation de fichiers de log (garde 14 jours)
const fileRotateTransport = new transports.DailyRotateFile({
  filename: path.join(__dirname, '../logs/bot-%DATE%.log'),
  datePattern: 'YYYY-MM-DD',
  maxFiles: '14d',
  maxSize: '20m',
  format: fileFormat,
});

const tradeRotateTransport = new transports.DailyRotateFile({
  filename: path.join(__dirname, '../logs/trades-%DATE%.log'),
  datePattern: 'YYYY-MM-DD',
  maxFiles: '30d',
  format: fileFormat,
  level: 'info',
});

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: combine(
    timestamp(),
    errors({ stack: true }),
  ),
  transports: [
    new transports.Console({
      format: combine(colorize(), timestamp(), consoleFormat),
    }),
    fileRotateTransport,
  ],
  exceptionHandlers: [
    new transports.File({ filename: path.join(__dirname, '../logs/exceptions.log') }),
  ],
});

// Logger séparé pour les trades uniquement
const tradeLogger = createLogger({
  level: 'info',
  format: fileFormat,
  transports: [tradeRotateTransport],
});

module.exports = { logger, tradeLogger };
