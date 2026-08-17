const colors = {
  reset: '\x1b[0m',
  dim: '\x1b[90m',
  bold: '\x1b[1m',
  info: '\x1b[36m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
};

function formatMessage(level, message) {
  const timestamp = new Date().toISOString();
  const color = colors[level] || colors.reset;
  const levelStr = `${color}${colors.bold}[${level.toUpperCase()}]${colors.reset}`;
  const timeStr = `${colors.dim}[${timestamp}]${colors.reset}`;
  return `${timeStr} ${levelStr} ${message}`;
}

module.exports = {
  info: (msg) => console.log(formatMessage('info', msg)),
  warn: (msg) => console.warn(formatMessage('warn', msg)),
  error: (msg, err) => console.error(formatMessage('error', msg), err || ''),
};
