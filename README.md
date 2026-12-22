# MSE

Moodle extension gateway with Tailscale Funnel and a Telegram Mini App.

## Install

Run on a Linux server with systemd.

```bash
curl -fsSL https://raw.githubusercontent.com/i-execute/MSE/main/Storage/get.sh | sudo bash
```

Enter your Telegram API ID, API hash, bot token, user ID and Tailscale auth key. The installer sets up the services automatically.

Send `/start` to the bot and open Dashboard. Use `sudo mse` for Setup, Config and Doctor.
