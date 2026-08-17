const { Events } = require('discord.js');
const logger = require('../logger');
const NtfyBridgeService = require('../services/ntfyBridge');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    logger.info(`Logged in as ${client.user.tag}`);

    client.ntfyBridge = new NtfyBridgeService(client);
    client.ntfyBridge.start();
  },
};
