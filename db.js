const Database = require('better-sqlite3');
const path = require('path');
const logger = require('./logger');

const db = new Database(path.join(__dirname, 'data.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Prepared statements for better performance and safety
const stmtInsertUser = db.prepare(
  'INSERT OR IGNORE INTO users (id) VALUES (?)'
);
const stmtGetUser = db.prepare('SELECT * FROM users WHERE id = ?');

module.exports = {
  db,
  addUser: (id) => stmtInsertUser.run(id),
  getUser: (id) => stmtGetUser.get(id),
  close: () => {
    logger.info('Closing database connection...');
    db.close();
  },
};
