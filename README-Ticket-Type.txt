Dibiaa Ticket Sync — Ticket Type addition

Only the Ticket Type feature is added to the supplied bot and Apps Script.

Ticket Type is read from the opening Tickets.bot role mention:
- @Support Team -> Support Team
- @HR Support Team -> HR Support Team
- @Maintenance Ticket -> Maintenance Ticket

The bot polls active ticket channels every 3 seconds. It reads up to 30 recent messages, finds the role mention, and sends a ticket_type update to the existing sheet row. The sheet lookup uses Ticket ID when present and Ticket Channel ID for channel names without a numeric ID. The Apps Script adds Ticket Type after Close Reason and before Transcript if the header is missing.

Setup:
1. Replace the existing Apps Script with google-apps-script/Code.gs, save, and deploy a new Web App version.
2. Deploy the updated bot files and keep the current .env values and Google Script URL.
3. In Discord Developer Portal, enable Message Content Intent. Ensure the bot can view ticket channels and read message history.

The supplied source referenced helper functions that were not defined in the ZIP. Minimal implementations are included so its existing ticket, claim, and close scans can run alongside Ticket Type detection.
