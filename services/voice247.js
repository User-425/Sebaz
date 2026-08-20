const {
  joinVoiceChannel,
  getVoiceConnection,
  VoiceConnectionStatus,
  entersState,
} = require('@discordjs/voice');
const db = require('../db');
const logger = require('../logger');

class Voice247Service {
  constructor(client) {
    this.client = client;
    this.connections = new Map(); // guildId -> connection
    this.reconnectTimers = new Map(); // guildId -> setTimeout id
  }

  async init() {
    logger.info('Initializing 24/7 Voice Service...');
    const records = db.getAllVoice247();
    logger.info(`Found ${records.length} 24/7 voice channel configuration(s).`);

    for (const record of records) {
      try {
        await this.connectGuildVoice(
          record.guild_id,
          record.channel_id,
          record.text_channel_id
        );
      } catch (err) {
        logger.error(
          `Failed to connect 24/7 voice for guild ${record.guild_id}:`,
          err
        );
      }
    }
  }

  async connectGuildVoice(guildId, channelId, textChannelId = null) {
    const guild =
      this.client.guilds.cache.get(guildId) ||
      (await this.client.guilds.fetch(guildId).catch(() => null));
    if (!guild) {
      logger.warn(`Guild ${guildId} not found for 24/7 voice connection.`);
      return null;
    }

    const channel =
      guild.channels.cache.get(channelId) ||
      (await guild.channels.fetch(channelId).catch(() => null));
    if (!channel || !channel.isVoiceBased()) {
      logger.warn(
        `Voice channel ${channelId} not found or invalid in guild ${guildId}.`
      );
      return null;
    }

    // Clear existing reconnect timer if any
    if (this.reconnectTimers.has(guildId)) {
      clearTimeout(this.reconnectTimers.get(guildId));
      this.reconnectTimers.delete(guildId);
    }

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
      selfMute: false,
    });

    this.connections.set(guildId, connection);

    // Connection state management
    connection.on(
      VoiceConnectionStatus.Disconnected,
      async (oldState, newState) => {
        logger.warn(`Voice connection disconnected in guild ${guildId}.`);
        try {
          await Promise.race([
            entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
            entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
          ]);
          // Reconnecting automatically
        } catch (error) {
          logger.warn(
            `Disconnect unresolvable automatically in guild ${guildId}. Cleaning up and reconnecting...`
          );
          try {
            connection.destroy();
          } catch (_) {}
          this.connections.delete(guildId);
          this.scheduleReconnect(guildId, channelId, textChannelId);
        }
      }
    );

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      logger.info(`Voice connection destroyed in guild ${guildId}.`);
      this.connections.delete(guildId);
    });

    logger.info(
      `Connected 24/7 voice channel '${channel.name}' (${channelId}) in guild '${guild.name}' (${guildId}).`
    );
    return connection;
  }

  scheduleReconnect(guildId, channelId, textChannelId = null, delayMs = 5000) {
    if (this.reconnectTimers.has(guildId)) return;

    logger.info(
      `Scheduling 24/7 voice reconnect for guild ${guildId} in ${delayMs}ms...`
    );
    const timer = setTimeout(async () => {
      this.reconnectTimers.delete(guildId);
      const config = db.getVoice247(guildId);
      if (config) {
        logger.info(`Reconnecting 24/7 voice for guild ${guildId}...`);
        await this.connectGuildVoice(
          config.guild_id,
          config.channel_id,
          config.text_channel_id
        ).catch((err) => {
          logger.error(
            `Error during scheduled 24/7 reconnect for guild ${guildId}:`,
            err
          );
        });
      }
    }, delayMs);

    this.reconnectTimers.set(guildId, timer);
  }

  async join(guildId, channelId, textChannelId = null) {
    db.addVoice247(guildId, channelId, textChannelId);
    return await this.connectGuildVoice(guildId, channelId, textChannelId);
  }

  leave(guildId) {
    db.removeVoice247(guildId);

    if (this.reconnectTimers.has(guildId)) {
      clearTimeout(this.reconnectTimers.get(guildId));
      this.reconnectTimers.delete(guildId);
    }

    const connection =
      this.connections.get(guildId) || getVoiceConnection(guildId);
    if (connection) {
      try {
        connection.destroy();
      } catch (err) {
        logger.error(`Error destroying connection for guild ${guildId}:`, err);
      }
    }
    this.connections.delete(guildId);
    logger.info(
      `Removed 24/7 voice mode and disconnected from guild ${guildId}.`
    );
  }

  getStatus(guildId) {
    const config = db.getVoice247(guildId);
    if (!config) return { enabled: false };

    const connection =
      this.connections.get(guildId) || getVoiceConnection(guildId);
    return {
      enabled: true,
      config,
      connected: !!connection,
      state: connection ? connection.state.status : 'disconnected',
      ping: connection?.ping?.udp ?? null,
    };
  }

  destroyAll() {
    logger.info('Destroying all active voice connections...');
    for (const [guildId, timer] of this.reconnectTimers.entries()) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();

    for (const [guildId, connection] of this.connections.entries()) {
      try {
        connection.destroy();
      } catch (_) {}
    }
    this.connections.clear();
  }
}

module.exports = Voice247Service;
