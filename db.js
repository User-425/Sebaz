const Database = require('better-sqlite3');
const path = require('path');
const logger = require('./logger');

const db = new Database(path.join(__dirname, 'data.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ntfy_bridges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic TEXT NOT NULL UNIQUE,
    channel_id TEXT NOT NULL,
    server_url TEXT DEFAULT 'https://ntfy.sh',
    auth_token TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS voice_247 (
    guild_id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    text_channel_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Prepared statements for better performance and safety
const stmtInsertUser = db.prepare(
  'INSERT OR IGNORE INTO users (id) VALUES (?)'
);
const stmtGetUser = db.prepare('SELECT * FROM users WHERE id = ?');

const stmtInsertNtfyBridge = db.prepare(`
  INSERT INTO ntfy_bridges (topic, channel_id, server_url, auth_token)
  VALUES (?, ?, ?, ?)
  ON CONFLICT(topic) DO UPDATE SET
    channel_id = excluded.channel_id,
    server_url = excluded.server_url,
    auth_token = excluded.auth_token;
`);
const stmtDeleteNtfyBridge = db.prepare(
  'DELETE FROM ntfy_bridges WHERE topic = ?'
);
const stmtGetNtfyBridge = db.prepare(
  'SELECT * FROM ntfy_bridges WHERE topic = ?'
);
const stmtGetAllNtfyBridges = db.prepare(
  'SELECT * FROM ntfy_bridges ORDER BY created_at DESC'
);

const stmtInsertVoice247 = db.prepare(`
  INSERT INTO voice_247 (guild_id, channel_id, text_channel_id)
  VALUES (?, ?, ?)
  ON CONFLICT(guild_id) DO UPDATE SET
    channel_id = excluded.channel_id,
    text_channel_id = excluded.text_channel_id;
`);
const stmtDeleteVoice247 = db.prepare(
  'DELETE FROM voice_247 WHERE guild_id = ?'
);
const stmtGetVoice247 = db.prepare(
  'SELECT * FROM voice_247 WHERE guild_id = ?'
);
const stmtGetAllVoice247 = db.prepare(
  'SELECT * FROM voice_247 ORDER BY created_at DESC'
);

module.exports = {
  db,
  addUser: (id) => stmtInsertUser.run(id),
  getUser: (id) => stmtGetUser.get(id),
  addNtfyBridge: (
    topic,
    channelId,
    serverUrl = 'https://ntfy.sh',
    authToken = ''
  ) => stmtInsertNtfyBridge.run(topic, channelId, serverUrl, authToken),
  removeNtfyBridge: (topic) => stmtDeleteNtfyBridge.run(topic),
  getNtfyBridge: (topic) => stmtGetNtfyBridge.get(topic),
  getAllNtfyBridges: () => stmtGetAllNtfyBridges.all(),
  addVoice247: (guildId, channelId, textChannelId = null) =>
    stmtInsertVoice247.run(guildId, channelId, textChannelId),
  removeVoice247: (guildId) => stmtDeleteVoice247.run(guildId),
  getVoice247: (guildId) => stmtGetVoice247.get(guildId),
  getAllVoice247: () => stmtGetAllVoice247.all(),
  close: () => {
    logger.info('Closing database connection...');
    db.close();
  },
};
