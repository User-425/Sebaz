const { Events } = require('discord.js');
const logger = require('../logger');
const NtfyBridgeService = require('../services/ntfyBridge');
const Voice247Service = require('../services/voice247');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    logger.info(`Logged in as ${client.user.tag}`);

    client.ntfyBridge = new NtfyBridgeService(client);
    client.ntfyBridge.start();

    client.voice247 = new Voice247Service(client);
    await client.voice247.init();
  },
};
