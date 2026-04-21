// ============================================================
//  VAULT REMINDER BOT  —  vault-bot.js
//  Sends a Discord message 30 minutes before each vault opens
// ============================================================
//
//  SETUP STEPS:
//  1. npm init -y
//  2. npm install discord.js
//  3. Go to https://discord.com/developers/applications
//     → New Application → Bot → Reset Token → copy token
//  4. Enable "Message Content Intent" under Bot → Privileged Gateway Intents
//  5. Invite bot to your server (OAuth2 → URL Generator):
//     Scopes: bot   |   Permissions: Send Messages, View Channels
//  6. Right-click your vault channel → Copy Channel ID
//     (Enable Developer Mode in Discord settings first)
//  7. Fill in the three config values below
//  8. node vault-bot.js
//
//  FREE HOSTING: Deploy to Railway.app or Render.com
//  → Push this file + package.json to a GitHub repo
//  → Connect repo to Railway/Render, set env vars, deploy
// ============================================================

const { Client, GatewayIntentBits, EmbedBuilder } = require("discord.js");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

// ── CONFIG ─────────────────────────────────────────────────
const BOT_TOKEN    = process.env.BOT_TOKEN;       // from .env file
const CHANNEL_ID   = process.env.CHANNEL_ID;      // from .env file

// Load schedule from JSON file
const scheduleFilePath = path.join(__dirname, "schedule.json");
const scheduleData = JSON.parse(fs.readFileSync(scheduleFilePath, "utf8"));
const SCHEDULE = scheduleData.schedule;
const REMINDER_MIN = scheduleData.reminder_minutes;
const GAME_RESET_HOUR = scheduleData.game_reset_hour;
const GAME_RESET_MINUTE = scheduleData.game_reset_minute;
// ───────────────────────────────────────────────────────────

const DAY_NAMES = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const DAY_NAMES_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_SHORT = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const GAME_TIME_OFFSET_MS = -2 * 60 * 60 * 1000;

// ── HELPERS ────────────────────────────────────────────────

function getNextOccurrence(dayOfWeek, hour, minute, delayMs = 0) {
  const now = new Date();
  const gameNow = new Date(now.getTime() + GAME_TIME_OFFSET_MS);
  const gameYear = gameNow.getUTCFullYear();
  const gameMonth = gameNow.getUTCMonth();
  const gameDate = gameNow.getUTCDate();

  let targetGame = new Date(Date.UTC(gameYear, gameMonth, gameDate, hour, minute, 0, 0));
  const diff = (dayOfWeek - targetGame.getUTCDay() + 7) % 7;
  if (diff) {
    targetGame = new Date(targetGame.getTime() + diff * 86400_000);
  }

  let target = new Date(targetGame.getTime() - GAME_TIME_OFFSET_MS);
  if (target <= now) {
    target = new Date(target.getTime() + 7 * 86400_000);
  }
  return new Date(target.getTime() + delayMs);
}

function formatCountdown(ms) {
  if (ms <= 0) return "OPEN NOW";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  return `${m}m ${sec}s`;
}

function formatGameTime(date) {
  const gameDate = new Date(date.getTime() + GAME_TIME_OFFSET_MS);
  return gameDate.toLocaleTimeString("en-GB", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "UTC"
  });
}

function getGameDay(date) {
  return new Date(date.getTime() + GAME_TIME_OFFSET_MS).getUTCDay();
}

function msUntil(date) {
  return date.getTime() - Date.now();
}

// ── BOT SETUP ──────────────────────────────────────────────

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const scheduledTimers = new Map(); // key = "player-vaultTimestamp" or "vault-open-vaultTimestamp"

function getVaultsForDay(day) {
  return SCHEDULE.filter(entry => entry.day === day);
}

function scheduleReminder(entry, channel) {
  const vaultTime = getNextOccurrence(entry.day, entry.hour, entry.minute);
  const reminderTime = new Date(vaultTime.getTime() - REMINDER_MIN * 60 * 1000);
  const msToReminder = msUntil(reminderTime);

  // Don't schedule if reminder time already passed
  if (msToReminder < 0) return;

  const key = `${entry.player}-${vaultTime.getTime()}`;
  if (scheduledTimers.has(key)) return; // already scheduled

  console.log(`[SCHEDULED] ${entry.player} → reminder in ${Math.round(msToReminder/60000)}min (vault at ${DAY_SHORT[entry.day]} ${String(entry.hour).padStart(2,"0")}:${String(entry.minute).padStart(2,"0")})`);

  const timer = setTimeout(async () => {
    try {
      // 30-minute warning
      const embed = new EmbedBuilder()
        .setColor(0xF0C040)
        .setTitle("⚔️ Vault Opening Soon!")
        .setDescription(
          `**${entry.player}**'s vault opens in **${REMINDER_MIN} minutes**!\n` +
          `📅 ${DAY_NAMES[entry.day]} at **${String(entry.hour).padStart(2,"0")}:${String(entry.minute).padStart(2,"0")}** (Game Time)\n\n` +
          `Get ready to grab resources! Vault stays open for **30 minutes**.`
        )
        .setFooter({ text: "Max 2 vaults per day per player • 7-day cooldown" })
        .setTimestamp(vaultTime);

      await channel.send({ embeds: [embed] });
      console.log(`[SENT] 30-min reminder for ${entry.player}`);
    } catch (err) {
      console.error(`[ERROR] Failed to send reminder for ${entry.player}:`, err.message);
    }

    scheduledTimers.delete(key);

    // Schedule next week's reminder automatically
    setTimeout(() => scheduleReminder(entry, channel), 60_000);
  }, msToReminder);

  scheduledTimers.set(key, timer);

  // Schedule "Vault is open now" message
  const vaultOpenKey = `vault-open-${vaultTime.getTime()}`;
  if (!scheduledTimers.has(vaultOpenKey)) {
    const msToVaultOpen = msUntil(vaultTime);
    if (msToVaultOpen > 0) {
      const vaultOpenTimer = setTimeout(async () => {
        try {
          const openEmbed = new EmbedBuilder()
            .setColor(0x00FF00)
            .setTitle("🔓 Vault is Open Now!")
            .setDescription(
              `**${entry.player}**'s vault is now open!\n` +
              `⏱️ Open for **30 minutes**\n\n` +
              `Rush in and grab the loot!`
            )
            .setTimestamp(vaultTime);

          await channel.send({ embeds: [openEmbed] });
          console.log(`[SENT] Vault open announcement for ${entry.player}`);
        } catch (err) {
          console.error(`[ERROR] Failed to send vault open message for ${entry.player}:`, err.message);
        }

        scheduledTimers.delete(vaultOpenKey);
      }, msToVaultOpen);

      scheduledTimers.set(vaultOpenKey, vaultOpenTimer);
    }
  }
}

function scheduleAll(channel) {
  for (const entry of SCHEDULE) {
    scheduleReminder(entry, channel);
  }
}

function getNextResetTime() {
  const now = new Date();
  const gameNow = new Date(now.getTime() + GAME_TIME_OFFSET_MS);
  const gameYear = gameNow.getUTCFullYear();
  const gameMonth = gameNow.getUTCMonth();
  const gameDate = gameNow.getUTCDate();

  let targetGame = new Date(Date.UTC(gameYear, gameMonth, gameDate, GAME_RESET_HOUR, GAME_RESET_MINUTE, 0, 0));
  
  let target = new Date(targetGame.getTime() - GAME_TIME_OFFSET_MS);
  if (target <= now) {
    target = new Date(target.getTime() + 86400_000);
  }
  
  return target;
}

function scheduleDailyReset(channel) {
  const resetTime = getNextResetTime();
  const msToReset = msUntil(resetTime);

  console.log(`[SCHEDULED] Daily reset announcement in ${Math.round(msToReset/60000)}min (${resetTime.toLocaleString()})`);

  const resetTimer = setTimeout(async () => {
    try {
      const resetGameDay = getGameDay(resetTime);
      const vaultsToday = getVaultsForDay(resetGameDay);

      if (vaultsToday.length > 0) {
        const vaultList = vaultsToday
          .map(v => `• **${v.player}** at **${String(v.hour).padStart(2,"0")}:${String(v.minute).padStart(2,"0")}**`)
          .join("\n");

        const resetEmbed = new EmbedBuilder()
          .setColor(0x7289DA)
          .setTitle("🌅 Daily Vault Schedule")
          .setDescription(
            `**${DAY_NAMES_FULL[resetGameDay]}'s Vaults:**\n\n` +
            vaultList
          )
          .setFooter({ text: "Get ready for the day ahead! (Game Time)" })
          .setTimestamp(resetTime);

        await channel.send({ embeds: [resetEmbed] });
        console.log(`[SENT] Daily reset announcement for ${DAY_NAMES_FULL[resetGameDay]}`);
      }
    } catch (err) {
      console.error(`[ERROR] Failed to send daily reset announcement:`, err.message);
    }

    // Reschedule for next day
    setTimeout(() => scheduleDailyReset(channel), 60_000);
  }, msToReset);
}

// Re-check every hour to catch any missed or re-scheduled vaults
function startPeriodicRefresh(channel) {
  setInterval(() => {
    console.log("[REFRESH] Re-checking schedule...");
    scheduleAll(channel);
  }, 60 * 60 * 1000);
}

// ── STARTUP ────────────────────────────────────────────────

client.once("ready", async () => {
  console.log(`✅ Vault bot logged in as ${client.user.tag}`);

  const channel = await client.channels.fetch(CHANNEL_ID).catch(err => {
    console.error("❌ Could not find channel. Check CHANNEL_ID:", err.message);
    process.exit(1);
  });

  if (!channel.isTextBased()) {
    console.error("❌ Channel is not a text channel.");
    process.exit(1);
  }

  console.log(`📡 Posting reminders to: #${channel.name}`);
  scheduleAll(channel);
  scheduleDailyReset(channel);
  startPeriodicRefresh(channel);

  // Print upcoming schedule to console
  console.log("\n── Upcoming reminders ──");
  SCHEDULE.forEach(e => {
    const t = getNextOccurrence(e.day, e.hour, e.minute);
    const r = new Date(t.getTime() - REMINDER_MIN * 60 * 1000);
    console.log(`  ${e.player.padEnd(18)} vault: ${DAY_SHORT[e.day]} ${String(e.hour).padStart(2,"0")}:${String(e.minute).padStart(2,"0")}  →  reminder: ${r.toLocaleString()}`);
  });
  console.log("────────────────────────\n");
});

client.login(BOT_TOKEN);
