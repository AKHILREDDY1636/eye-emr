// Minimal structured logger: one JSON object per line on stdout.
//
// Rule: callers pass only operational fields (request id, user id, route
// pattern, status, timings). Request/response bodies are never logged, so
// patient data cannot leak into logs.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

function threshold() {
  const fallback = process.env.NODE_ENV === 'test' ? 'silent' : 'info';
  return LEVELS[process.env.LOG_LEVEL ?? fallback] ?? LEVELS.info;
}

function write(level, msg, fields) {
  if (LEVELS[level] < threshold()) return;
  const line = JSON.stringify({ level, time: new Date().toISOString(), msg, ...fields });
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
}

export const logger = {
  debug: (msg, fields) => write('debug', msg, fields),
  info: (msg, fields) => write('info', msg, fields),
  warn: (msg, fields) => write('warn', msg, fields),
  error: (msg, fields) => write('error', msg, fields),
};
