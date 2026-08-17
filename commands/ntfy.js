const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  EmbedBuilder,
} = require('discord.js');
const db = require('../db');
const logger = require('../logger');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ntfy')
    .setDescription('Manage Ntfy topic bridges and webhooks')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand((subcommand) =>
      subcommand
        .setName('add')
        .setDescription(
          'Add or update an ntfy topic bridge to a Discord channel'
        )
        .addStringOption((option) =>
          option
            .setName('topic')
            .setDescription('The ntfy topic name (e.g. my-server-alerts)')
            .setRequired(true)
        )
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription(
              'Target Discord channel (defaults to current channel)'
            )
            .addChannelTypes(
              ChannelType.GuildText,
              ChannelType.GuildAnnouncement
            )
            .setRequired(false)
        )
        .addStringOption((option) =>
          option
            .setName('server_url')
            .setDescription('Ntfy server URL (defaults to https://ntfy.sh)')
            .setRequired(false)
        )
        .addStringOption((option) =>
          option
            .setName('auth_token')
            .setDescription('Optional authentication token for private topics')
            .setRequired(false)
        )
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('remove')
        .setDescription('Remove an ntfy topic bridge')
        .addStringOption((option) =>
          option
            .setName('topic')
            .setDescription('The ntfy topic name to remove')
            .setRequired(true)
        )
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('list')
        .setDescription('List all configured ntfy topic bridges')
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('test')
        .setDescription('Send a test notification through the ntfy bridge')
        .addStringOption((option) =>
          option
            .setName('topic')
            .setDescription('Topic to send test notification for')
            .setRequired(true)
        )
    ),

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand();
    logger.info(
      `User ${interaction.user.tag} (${interaction.user.id}) executed /ntfy ${subcommand}`
    );

    if (subcommand === 'add') {
      const topic = interaction.options.getString('topic').trim();
      const channel =
        interaction.options.getChannel('channel') || interaction.channel;
      const serverUrl = (
        interaction.options.getString('server_url') || 'https://ntfy.sh'
      ).trim();
      const authToken = (
        interaction.options.getString('auth_token') || ''
      ).trim();

      db.addNtfyBridge(topic, channel.id, serverUrl, authToken);

      // Sync active streams if service exists on client
      if (interaction.client.ntfyBridge) {
        interaction.client.ntfyBridge.syncTopicStreams();
      }

      const port = process.env.NTFY_PORT || 3000;
      const embed = new EmbedBuilder()
        .setTitle('✅ Ntfy Bridge Configured')
        .setColor(0x2ecc71)
        .addFields(
          { name: 'Topic', value: `\`${topic}\``, inline: true },
          { name: 'Channel', value: `<#${channel.id}>`, inline: true },
          { name: 'Server URL', value: `\`${serverUrl}\``, inline: false },
          {
            name: 'Incoming Webhook Endpoint',
            value: `\`POST http://<bot-ip>:${port}/webhook\`\nHeader: \`X-Topic: ${topic}\` or Body: \`{"topic": "${topic}", "message": "..."}\``,
            inline: false,
          }
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed] });
    }

    if (subcommand === 'remove') {
      const topic = interaction.options.getString('topic').trim();
      const existing = db.getNtfyBridge(topic);

      if (!existing) {
        return interaction.reply({
          content: `❌ No bridge found for topic \`${topic}\`.`,
          ephemeral: true,
        });
      }

      db.removeNtfyBridge(topic);

      if (interaction.client.ntfyBridge) {
        interaction.client.ntfyBridge.syncTopicStreams();
      }

      return interaction.reply({
        content: `🗑️ Removed ntfy bridge for topic \`${topic}\`.`,
      });
    }

    if (subcommand === 'list') {
      const bridges = db.getAllNtfyBridges();
      if (bridges.length === 0) {
        return interaction.reply({
          content:
            'ℹ️ No ntfy topic bridges configured yet. Use `/ntfy add` to create one.',
        });
      }

      const embed = new EmbedBuilder()
        .setTitle('📢 Active Ntfy Topic Bridges')
        .setColor(0x3498db)
        .setDescription(
          bridges
            .map(
              (b, index) =>
                `**${index + 1}. Topic:** \`${b.topic}\` ➡️ <#${b.channel_id}>\n  • Server: \`${b.server_url}\` ${b.auth_token ? '🔑 *(Authenticated)*' : ''}`
            )
            .join('\n\n')
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed] });
    }

    if (subcommand === 'test') {
      const topic = interaction.options.getString('topic').trim();
      const bridge = db.getNtfyBridge(topic);

      if (!bridge) {
        return interaction.reply({
          content: `❌ No bridge configured for topic \`${topic}\`. Add it first using \`/ntfy add\`.`,
          ephemeral: true,
        });
      }

      if (interaction.client.ntfyBridge) {
        await interaction.client.ntfyBridge.relayToDiscord(bridge.channel_id, {
          topic: topic,
          title: '🧪 Test Notification',
          message:
            'This is a test notification sent from the Sebaz Ntfy Bridge!',
          priority: 3,
          tags: ['test', 'sebaz', 'tada'],
          time: Math.floor(Date.now() / 1000),
        });
        return interaction.reply({
          content: `✅ Test notification sent to channel <#${bridge.channel_id}> for topic \`${topic}\`.`,
        });
      } else {
        return interaction.reply({
          content: '⚠️ Ntfy bridge service is not running on the client.',
          ephemeral: true,
        });
      }
    }
  },
};
