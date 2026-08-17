const http = require('http');
const logger = require('../logger');
const db = require('../db');
const { EmbedBuilder } = require('discord.js');

class NtfyBridgeService {
  constructor(client) {
    this.client = client;
    this.server = null;
    this.topicStreams = new Map(); // topic -> { abortController, reconnectTimeout }
    this.port = parseInt(process.env.NTFY_PORT, 10) || 3000;
  }

  start() {
    this.startWebhookServer();
    this.syncTopicStreams();
  }

  stop() {
    if (this.server) {
      this.server.close(() => {
        logger.info('[Ntfy Bridge] Webhook HTTP server stopped.');
      });
      this.server = null;
    }
    for (const [topic, stream] of this.topicStreams.entries()) {
      this.stopTopicStream(topic);
    }
  }

  // --- HTTP Webhook Listener ---
  startWebhookServer() {
    this.server = http.createServer((req, res) => {
      if (req.method === 'POST') {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk.toString();
        });
        req.on('end', async () => {
          try {
            const data = JSON.parse(body);
            // Handle header or query or URL path override for topic
            const urlObj = new URL(
              req.url,
              `http://${req.headers.host || 'localhost'}`
            );
            const pathTopic = urlObj.pathname.split('/').filter(Boolean).pop();
            const topic =
              data.topic ||
              req.headers['x-topic'] ||
              urlObj.searchParams.get('topic') ||
              (pathTopic !== 'webhook' && pathTopic !== 'ntfy'
                ? pathTopic
                : null);

            if (!topic) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error:
                    'Missing topic in request body, header, or query param',
                })
              );
              return;
            }

            // Standard ntfy webhook check
            const bridge = db.getNtfyBridge(topic);
            if (!bridge) {
              res.writeHead(440, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  warning: `No Discord channel bridged for topic: ${topic}`,
                })
              );
              return;
            }

            await this.relayToDiscord(bridge.channel_id, data);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                status: 'ok',
                topic,
                channel_id: bridge.channel_id,
              })
            );
          } catch (err) {
            logger.error(`[Ntfy Webhook Error] ${err.message}`);
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid JSON payload' }));
          }
        });
      } else if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'healthy',
            active_streams: this.topicStreams.size,
          })
        );
      } else {
        res.writeHead(405, { 'Content-Type': 'text/plain' });
        res.end('Method Not Allowed');
      }
    });

    this.server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        logger.error(`[Ntfy Bridge] Port ${this.port} is already in use.`);
      } else {
        logger.error(`[Ntfy Bridge] Server error: ${err.message}`);
      }
    });

    this.server.listen(this.port, () => {
      logger.info(
        `[Ntfy Bridge] Webhook HTTP server listening on port ${this.port}`
      );
    });
  }

  // --- Topic Stream Management ---
  syncTopicStreams() {
    const bridges = db.getAllNtfyBridges();
    const activeTopics = new Set(bridges.map((b) => b.topic));

    // Stop removed streams
    for (const topic of this.topicStreams.keys()) {
      if (!activeTopics.has(topic)) {
        this.stopTopicStream(topic);
      }
    }

    // Start missing streams
    for (const bridge of bridges) {
      if (!this.topicStreams.has(bridge.topic)) {
        this.startTopicStream(bridge);
      }
    }
  }

  startTopicStream(bridge, retryDelay = 2000) {
    const { topic, server_url, auth_token, channel_id } = bridge;
    const cleanServer = (server_url || 'https://ntfy.sh').replace(/\/+$/, '');
    const streamUrl = `${cleanServer}/${encodeURIComponent(topic)}/json`;

    const controller = new AbortController();
    this.topicStreams.set(topic, {
      abortController: controller,
      reconnectTimeout: null,
    });

    logger.info(
      `[Ntfy Stream] Subscribing to topic: ${topic} @ ${cleanServer}`
    );

    const headers = {};
    if (auth_token) {
      headers['Authorization'] = `Bearer ${auth_token}`;
    }

    fetch(streamUrl, { signal: controller.signal, headers })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop(); // Keep incomplete line

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const eventData = JSON.parse(trimmed);
              if (eventData.event === 'message') {
                await this.relayToDiscord(channel_id, eventData);
              }
            } catch (err) {
              logger.warn(
                `[Ntfy Stream] Could not parse event line: ${trimmed}`
              );
            }
          }
        }

        // Connection finished naturally, schedule reconnect
        this.scheduleReconnect(bridge, retryDelay);
      })
      .catch((err) => {
        if (err.name === 'AbortError') {
          logger.info(`[Ntfy Stream] Stopped subscription for topic: ${topic}`);
          return;
        }
        logger.error(`[Ntfy Stream] Error on topic ${topic}: ${err.message}`);
        this.scheduleReconnect(bridge, Math.min(retryDelay * 2, 60000));
      });
  }

  scheduleReconnect(bridge, delay) {
    const stream = this.topicStreams.get(bridge.topic);
    if (!stream) return;

    logger.info(
      `[Ntfy Stream] Reconnecting topic ${bridge.topic} in ${delay}ms...`
    );
    stream.reconnectTimeout = setTimeout(() => {
      this.startTopicStream(bridge, delay);
    }, delay);
  }

  stopTopicStream(topic) {
    const stream = this.topicStreams.get(topic);
    if (stream) {
      if (stream.reconnectTimeout) clearTimeout(stream.reconnectTimeout);
      if (stream.abortController) stream.abortController.abort();
      this.topicStreams.delete(topic);
    }
  }

  // --- Discord Relay & Embed Formatting ---
  async relayToDiscord(channelId, data) {
    try {
      const channel = await this.client.channels.fetch(channelId);
      if (!channel) {
        logger.warn(`[Ntfy Relay] Channel ${channelId} not found.`);
        return;
      }

      const embed = this.createNtfyEmbed(data);
      await channel.send({ embeds: [embed] });
      logger.info(
        `[Ntfy Relay] Sent ntfy event [${data.topic || 'webhook'}] to channel #${channel.name || channelId}`
      );
    } catch (err) {
      logger.error(
        `[Ntfy Relay Error] Failed sending to channel ${channelId}: ${err.message}`
      );
    }
  }

  createNtfyEmbed(data) {
    const priorityColors = {
      1: 0x95a5a6, // Min / Gray
      2: 0x2ecc71, // Low / Green
      3: 0x3498db, // Default / Blue
      4: 0xe67e22, // High / Orange
      5: 0xe74c3c, // Max / Red
    };

    const priorityNames = {
      1: 'Min',
      2: 'Low',
      3: 'Default',
      4: 'High',
      5: 'Urgent',
    };

    const priority = data.priority || 3;
    const color = priorityColors[priority] || priorityColors[3];
    const priorityLabel = priorityNames[priority] || 'Default';

    const title =
      data.title ||
      (data.topic ? `Notification: ${data.topic}` : 'Ntfy Notification');
    const embed = new EmbedBuilder()
      .setTitle(title)
      .setDescription(data.message || '*No message content*')
      .setColor(color)
      .setTimestamp(data.time ? new Date(data.time * 1000) : new Date());

    const fields = [];

    if (data.topic) {
      fields.push({ name: 'Topic', value: `\`${data.topic}\``, inline: true });
    }

    fields.push({
      name: 'Priority',
      value: `\`${priorityLabel} (${priority})\``,
      inline: true,
    });

    if (Array.isArray(data.tags) && data.tags.length > 0) {
      fields.push({ name: 'Tags', value: data.tags.join(', '), inline: true });
    }

    if (fields.length > 0) {
      embed.addFields(fields);
    }

    if (data.click) {
      embed.setURL(data.click);
    }

    if (data.attachment && data.attachment.url) {
      const url = data.attachment.url;
      const isImage =
        /\.(jpg|jpeg|png|gif|webp)(\?.*)?$/i.test(url) ||
        (data.attachment.type && data.attachment.type.startsWith('image/'));
      if (isImage) {
        embed.setImage(url);
      } else {
        embed.addFields({
          name: 'Attachment',
          value: `[${data.attachment.name || 'Download File'}](${url})`,
        });
      }
    }

    embed.setFooter({ text: 'Ntfy Bridge • Sebaz' });
    return embed;
  }
}

module.exports = NtfyBridgeService;
