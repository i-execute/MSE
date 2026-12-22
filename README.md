# MSE

Moodle extension gateway with Tailscale Funnel and a Telegram Serverless dashboard.

## Install

Run on a Linux server with systemd.

```bash
curl -fsSL https://raw.githubusercontent.com/i-execute/MSE/main/Storage/get.sh | sudo bash
```

Enter your Telegram API ID, API hash, bot token, user ID and Tailscale auth key. The installer sets up the services automatically.

Run `sudo mse`, select **Telegram Serverless** and enter the BotFather CLI token for this bot. Send `/start` to the bot to open the dashboard.
