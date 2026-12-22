# MSE for Telegram

Run `mse` with administrator privileges. All actions are in the interactive menu.

## First setup

Enter the Telegram API ID, API hash, bot token, numeric Telegram user ID and Tailscale auth key. Use Space to edit a field and Enter to save it. Confirm the form to install the services with default settings.

Open **Telegram Serverless** in the menu and enter the BotFather CLI token for this bot's dedicated Serverless project. The installer publishes the dashboard and starts the connector. Send `/start` to the bot in a private chat. Only the configured Telegram user can open the dashboard.

Repeat the Serverless menu action after changing the owner or updating the Mini App. The dashboard requires Telegram Serverless. There is no self-hosted dashboard.

## Services

| Unit | Purpose |
| --- | --- |
| mse-router | Extension gateway on the Tailscale Funnel port and administrative API on a separate loopback port |
| mse-bot | Telethon notifications and dashboard launch button |
| mse-dashboard | Outbound connector to Telegram Serverless |
| mse-watchdog.timer | Recovery of an active Tailscale Funnel |

The Mini App uses the Telegram SDK. The Serverless endpoint checks the owner ID. The connector retrieves pending commands through the Telegram Cloud management API and verifies the signed Telegram session locally before execution. Pending requests expire in 25 seconds. Reply chunks expire in 180 seconds. Reopen the Mini App after 15 minutes to renew the session.

The CLI token stays on the server. Keep the environment file and Telethon session private. The connector uses the management run interface of @tgcloud/cli 0.3.0. If Telegram changes that interface or limits requests, check the connector log in **Service Control**.
