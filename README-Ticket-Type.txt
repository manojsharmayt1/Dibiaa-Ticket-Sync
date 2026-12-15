Dibiaa Ticket Sync: Ticket Type column

Changes
- Adds a Ticket Type column after Close Reason and before Transcript.
- Reads only these ticket role mentions: @Support Team, @HR Support Team, and @Maintenance Ticket.
- Writes the ticket type to Google Sheets as soon as the bot scans a new or active ticket channel, then updates it again when the ticket closes.
- Scans transcript and ticket-log channels for close events, and retries a close update if Google Sheets does not confirm it.
- Ignores Tickets.bot's custom emoji prefixes in close-embed labels such as Ticket ID and Closed By.
- Does not derive Ticket Type from the Department field or the generic embed heading.
- Restores helper functions referenced by the supplied bot source so ticket scanning can identify ticket IDs, embed fields, and user mentions.

Setup
1. In the existing Google Apps Script project, replace the script with google-apps-script/Code.gs (also supplied separately as AppsScript-Ticket-Type.gs).
2. Save, then deploy a new version of the existing Web App deployment. Keep the same Web App URL in the bot's GOOGLE_SCRIPT_URL setting.
3. In Discord Developer Portal > your application > Bot > Privileged Gateway Intents, enable Message Content Intent. The bot needs this to read the role mention from the ticket message.
4. Make sure the bot can view the ticket channels and read their message history.
5. Replace the bot project files with the contents of Dibiaa-Ticket-Sync-main.zip, keep your existing .env values, and restart the bot.

The Apps Script adds the Ticket Type header automatically on its next POST. It inserts the column after Close Reason, before Transcript. The bot writes the matching role name (Support Team, HR Support Team, or Maintenance Ticket) and ignores the @Dibiaa Ticket Sync bot role. The Transcript cell remains the Tickets.bot transcript link; this bot does not scrape the external dashboard page.

Past tickets whose Discord ticket channels are already deleted can only be filled if the close message includes the type or the bot had read and cached the type before the channel closed. The dashboard transcript page from the example was not accessible to the web viewer, so automatic backfill from old dashboard transcript URLs is not included.
