const { Events } = require('discord.js');
const logger = require('../logger');

module.exports = {
  name: Events.VoiceStateUpdate,
  async execute(oldState, newState) {
    const client = newState.client;
    // Only handle state updates for the bot itself
    if (newState.id !== client.user.id) return;

    const guildId = newState.guild.id;
    const voice247 = client.voice247;
    if (!voice247) return;

    const status = voice247.getStatus(guildId);
    if (!status.enabled) return;

    // If bot was disconnected from a voice channel while 24/7 is enabled
    if (oldState.channelId && !newState.channelId) {
      logger.warn(
        `Bot was disconnected from voice channel in guild ${guildId} while 24/7 mode is active. Reconnecting...`
      );
      voice247.scheduleReconnect(
        guildId,
        status.config.channel_id,
        status.config.text_channel_id,
        3000
      );
    }
  },
};
