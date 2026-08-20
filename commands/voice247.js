const {
  SlashCommandBuilder,
  ChannelType,
  EmbedBuilder,
} = require('discord.js');
const logger = require('../logger');

async function isOwner(interaction) {
  const ownerId = process.env.OWNER_ID;
  if (ownerId && interaction.user.id === ownerId.trim()) {
    return true;
  }
  try {
    const app = await interaction.client.application.fetch();
    if (app.owner) {
      if (app.owner.id) {
        return interaction.user.id === app.owner.id;
      }
      if (app.owner.members) {
        return app.owner.members.has(interaction.user.id);
      }
    }
  } catch (err) {
    logger.error('Failed to fetch application owner:', err);
  }
  return false;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('voice247')
    .setDescription('Configure 24/7 voice channel connection for bot owner')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('join')
        .setDescription('Make the bot join a voice channel 24/7')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription(
              'Target voice channel (defaults to your current voice channel)'
            )
            .addChannelTypes(
              ChannelType.GuildVoice,
              ChannelType.GuildStageVoice
            )
            .setRequired(false)
        )
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('leave')
        .setDescription('Make the bot leave the 24/7 voice channel')
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('status')
        .setDescription('Check 24/7 voice channel status')
    ),

  async execute(interaction) {
    if (!(await isOwner(interaction))) {
      return interaction.reply({
        content: '⛔ This command is restricted to the bot owner.',
        ephemeral: true,
      });
    }

    if (!interaction.guild) {
      return interaction.reply({
        content: '❌ This command can only be used in a server.',
        ephemeral: true,
      });
    }

    const subcommand = interaction.options.getSubcommand();
    const service = interaction.client.voice247;

    if (!service) {
      return interaction.reply({
        content: '⚠️ 24/7 Voice service is not initialized on client.',
        ephemeral: true,
      });
    }

    if (subcommand === 'join') {
      let targetChannel = interaction.options.getChannel('channel');

      if (!targetChannel) {
        const memberVoiceChannel = interaction.member?.voice?.channel;
        if (!memberVoiceChannel) {
          return interaction.reply({
            content:
              '❌ Please specify a voice channel or join a voice channel first.',
            ephemeral: true,
          });
        }
        targetChannel = memberVoiceChannel;
      }

      await interaction.deferReply();

      try {
        const connection = await service.join(
          interaction.guildId,
          targetChannel.id,
          interaction.channelId
        );

        if (!connection) {
          return interaction.editReply({
            content: `❌ Failed to join voice channel <#${targetChannel.id}>.`,
          });
        }

        const embed = new EmbedBuilder()
          .setTitle('🎙️ 24/7 Voice Mode Activated')
          .setColor(0x2ecc71)
          .setDescription(
            `The bot has joined <#${targetChannel.id}> and will remain connected **24/7**.`
          )
          .addFields(
            { name: 'Channel', value: `<#${targetChannel.id}>`, inline: true },
            { name: 'Guild', value: interaction.guild.name, inline: true },
            { name: 'Self-Deafened', value: '✅ Enabled', inline: true }
          )
          .setTimestamp();

        return interaction.editReply({ embeds: [embed] });
      } catch (err) {
        logger.error('Error joining 24/7 voice channel:', err);
        return interaction.editReply({
          content: `❌ Error connecting to voice channel: ${err.message}`,
        });
      }
    }

    if (subcommand === 'leave') {
      const status = service.getStatus(interaction.guildId);
      if (!status.enabled) {
        return interaction.reply({
          content: 'ℹ️ 24/7 voice mode is not active in this server.',
          ephemeral: true,
        });
      }

      service.leave(interaction.guildId);

      const embed = new EmbedBuilder()
        .setTitle('👋 24/7 Voice Mode Deactivated')
        .setColor(0xe74c3c)
        .setDescription(
          'Disconnected from voice channel and 24/7 mode disabled for this server.'
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed] });
    }

    if (subcommand === 'status') {
      const status = service.getStatus(interaction.guildId);

      if (!status.enabled) {
        return interaction.reply({
          content:
            'ℹ️ 24/7 Voice Mode is **disabled** for this server. Use `/voice247 join` to activate.',
        });
      }

      const embed = new EmbedBuilder()
        .setTitle('📊 24/7 Voice Status')
        .setColor(status.connected ? 0x3498db : 0xe67e22)
        .addFields(
          {
            name: 'Status',
            value: status.connected
              ? '🟢 Connected'
              : '🟡 Reconnecting/Disconnected',
            inline: true,
          },
          {
            name: 'Voice Channel',
            value: `<#${status.config.channel_id}>`,
            inline: true,
          },
          { name: 'State', value: `\`${status.state}\``, inline: true },
          {
            name: 'Latency (UDP)',
            value: status.ping !== null ? `${status.ping} ms` : 'N/A',
            inline: true,
          }
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed] });
    }
  },
};
