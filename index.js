require("dotenv").config();

const http = require("http");

const PORT = process.env.PORT || 3000;

http.createServer((req, res) => {

    res.writeHead(200, {
        "Content-Type": "text/plain"
    });

    res.end(
        "Dibiaa Ticket Sync Bot is running"
    );

}).listen(
    PORT,
    "0.0.0.0",
    () => {
        console.log(
            `HTTP server running on port ${PORT}`
        );
    }
);


const {
    Client,
    GatewayIntentBits,
    ComponentType
} = require("discord.js");


const client = new Client({

    intents: [

        GatewayIntentBits.Guilds,

        GatewayIntentBits.GuildMembers,

        GatewayIntentBits.GuildMessages,

        GatewayIntentBits.MessageContent

    ]

});


const GOOGLE_SCRIPT_URL =
    process.env.GOOGLE_SCRIPT_URL;


const POLL_INTERVAL = 3000;


// ==========================================
// PROCESSED SETS
// ==========================================

const processedClaims =
    new Set();

const processedCloses =
    new Set();

const closeSyncAttempts =
    new Map();

const processedUsers =
    new Set();

const processedTicketTypes =
    new Set();

const ticketTypeSyncAttempts =
    new Map();

const ticketTypes =
    new Map();


let scanning = false;


// ==========================================
// SEND DATA TO GOOGLE SHEETS
// ==========================================

async function sendToGoogleSheets(data) {

    try {

        console.log(
            "Sending to Google:",
            JSON.stringify(data)
        );


        const response =
            await fetch(
                GOOGLE_SCRIPT_URL,
                {

                    method: "POST",

                    headers: {
                        "Content-Type":
                            "application/json"
                    },

                    body:
                        JSON.stringify(data)

                }
            );


        const text =
            await response.text();


        console.log(
            "Google Response:",
            text
        );


        return text;


    } catch (error) {

        console.error(
            "Google Sheets Error:",
            error.message
        );

        return null;
    }
}


// ==========================================
// GET DISCORD USERNAME
// ==========================================

async function getUserName(
    guild,
    userId
) {

    if (!userId) {
        return "";
    }


    try {

        const member =
            await guild.members.fetch(
                userId
            );


        return (
            member.user.username ||
            member.user.globalName ||
            member.displayName ||
            ""
        );


    } catch {

        return "";
    }
}


// ==========================================
// READ TICKET DETAILS FROM DISCORD
// ==========================================

function getTicketIdFromChannel(channel) {
    const match = String(channel?.name || "")
        .match(/^ticket-(\d+)$/i);

    return match ? match[1] : "";
}


function extractUserId(value) {
    const text = String(value || "");
    const mention = text.match(/<@!?(\d{17,20})>/);

    if (mention) {
        return mention[1];
    }

    const rawId = text.match(/(?:^|[^\d])(\d{17,20})(?!\d)/);
    return rawId ? rawId[1] : "";
}


function getField(embed, fieldName) {
    const normalize = value => String(value || "")
        // Tickets.bot prefixes embed labels with custom Discord emojis,
        // for example: <:id:1234567890> Ticket ID.
        .replace(/<a?:[a-z0-9_]+:\d+>/gi, " ")
        .replace(/[^a-z0-9]+/gi, " ")
        .trim()
        .toLowerCase();

    const target = normalize(fieldName);
    const fields = embed?.fields || [];
    const field = fields.find(item =>
        normalize(item.name) === target
    );

    return field ? String(field.value || "") : "";
}


async function getTicketCreator(channel, messages) {
    try {
        const ordered = Array.from(messages.values()).reverse();

        // Tickets.bot may mention the opener in its channel creation message.
        for (const message of ordered) {
            const users = message.mentions?.users;
            if (!users) continue;

            for (const user of users.values()) {
                if (!user.bot) return user;
            }
        }
    } catch (error) {
        console.log(
            `Ticket creator read error (${channel.name}):`,
            error.message
        );
    }

    // The sheet's open event already supplies the user ID when no opener
    // mention is present in the ticket channel messages.
    return null;
}


function normalizeTicketType(value) {
    const name = String(value || "").trim().replace(/^@/, "");

    if (/^support\s+team$/i.test(name)) return "Support Team";
    if (/^hr\s+support\s+team$/i.test(name)) return "HR Support Team";
    if (/^maintenance\s+ticket$/i.test(name)) return "Maintenance Ticket";

    return "";
}


function getTicketTypeFromMessage(message, guild) {
    const parts = [String(message?.content || "")];
    const embeds = message?.embeds || [];

    for (const embed of embeds) {
        for (const field of embed.fields || []) {
            const name = String(field.name || "");
            const value = String(field.value || "");

            if (/ticket\s*type/i.test(name) && value.trim()) {
                const typeRoleId = value.match(/<@&(\d+)>/);
                if (typeRoleId) {
                    const role = guild.roles.cache.get(typeRoleId[1]);
                    if (role) {
                        const ticketType = normalizeTicketType(role.name);
                        if (ticketType) return ticketType;
                    }
                }

                const ticketType = normalizeTicketType(value);
                if (ticketType) return ticketType;
            }
        }
    }

    const text = parts.join("\n");
    const roleIds = new Set();

    for (const role of message?.mentions?.roles?.values?.() || []) {
        roleIds.add(role.id);
    }

    for (const match of text.matchAll(/<@&(\d+)>/g)) {
        roleIds.add(match[1]);
    }

    for (const roleId of roleIds) {
        const role = guild.roles.cache.get(roleId);
        if (role) {
            const ticketType = normalizeTicketType(role.name);
            if (ticketType) return ticketType;
        }
    }

    // Some message payloads expose the role label as plain text instead of
    // a resolved role object. Accept only the three configured ticket types.
    const knownType = text.match(/\b(HR\s+Support\s+Team|Support\s+Team|Maintenance\s+Ticket)\b/i);
    if (knownType) {
        return normalizeTicketType(knownType[1]);
    }

    return "";
}


function getTicketTypeFromMessages(messages, guild) {
    // Ticket creation messages are oldest, so prefer the first type tag found.
    const ordered = Array.from(messages.values()).reverse();

    for (const message of ordered) {
        const ticketType = getTicketTypeFromMessage(message, guild);
        if (ticketType) return ticketType;
    }

    return "";
}


async function getTicketTypeFromChannel(channel, guild) {
    if (!channel) return "";

    try {
        const messages = await channel.messages.fetch({ limit: 100 });
        return getTicketTypeFromMessages(messages, guild);
    } catch (error) {
        console.log(
            `Ticket type read error (${channel.name}):`,
            error.message
        );
        return "";
    }
}


// ==========================================
// PROCESS TICKET CREATOR
// ==========================================

async function processTicketCreator(
    channel,
    guild,
    messages
) {

    const ticketId =
        getTicketIdFromChannel(
            channel
        );


    if (!ticketId) {
        return;
    }


    if (
        processedUsers.has(
            ticketId
        )
    ) {
        return;
    }


    const creator =
        await getTicketCreator(
            channel,
            messages
        );


    if (!creator) {
        processedUsers.add(ticketId);
        return;
    }


    processedUsers.add(
        ticketId
    );


    console.log("");
    console.log(
        "================================="
    );

    console.log(
        "TICKET CREATOR DETECTED"
    );

    console.log(
        "Ticket:",
        ticketId
    );

    console.log(
        "Discord User:",
        creator.username
    );

    console.log(
        "================================="
    );


    await sendToGoogleSheets({

        action:
            "update_user_id",

        ticket_id:
            ticketId,

        user_id:
            creator.username

    });
}


async function processTicketType(channel, guild, messages) {
    const ticketId = getTicketIdFromChannel(channel);
    if (!ticketId) return "";

    let ticketType = getTicketTypeFromMessages(messages, guild);
    if (!ticketType) return "";

    ticketTypes.set(ticketId, ticketType);

    const lastAttempt = ticketTypeSyncAttempts.get(ticketId) || 0;

    if (
        !processedTicketTypes.has(ticketId) &&
        Date.now() - lastAttempt >= 30000
    ) {
        ticketTypeSyncAttempts.set(ticketId, Date.now());

        const response = await sendToGoogleSheets({
            action: "ticket_type",
            ticket_id: ticketId,
            ticket_type: ticketType
        });

        try {
            if (JSON.parse(response || "{}").success) {
                processedTicketTypes.add(ticketId);
                ticketTypeSyncAttempts.delete(ticketId);
            }
        } catch {
            // Retry on a later scan if Apps Script did not return JSON.
        }
    }

    return ticketType;
}


// ==========================================
// GET TRANSCRIPT LINK
// ==========================================

function getTranscriptLink(
    message
) {

    try {

        for (
            const row
            of message.components || []
        ) {

            for (
                const component
                of row.components || []
            ) {

                if (
                    component.type ===
                    ComponentType.Button
                ) {

                    const label =
                        String(
                            component.label ||
                            ""
                        ).toLowerCase();


                    if (
                        label.includes(
                            "view online transcript"
                        ) &&
                        component.url
                    ) {

                        return component.url;
                    }
                }
            }
        }

    } catch (error) {

        console.log(
            "Transcript button read error:",
            error.message
        );
    }


    return "";
}


// ==========================================
// PROCESS CLAIM
// ==========================================

async function processClaim(
    message,
    guild
) {

    if (
        processedClaims.has(
            message.id
        )
    ) {
        return;
    }


    const ticketId =
        getTicketIdFromChannel(
            message.channel
        );


    if (!ticketId) {
        return;
    }


    const claimEmbed =
        message.embeds.find(
            embed => {

                const title =
                    String(
                        embed.title || ""
                    ).toLowerCase();


                return title.includes(
                    "claimed ticket"
                );
            }
        );


    if (!claimEmbed) {
        return;
    }


    processedClaims.add(
        message.id
    );


    const description =
        claimEmbed.description ||
        "";


    const claimedUserId =
        extractUserId(
            description
        );


    let claimedBy = "";


    if (claimedUserId) {

        claimedBy =
            await getUserName(
                guild,
                claimedUserId
            );

    } else {

        claimedBy =
            description
                .replace(
                    /<@!?\d+>/g,
                    ""
                )
                .trim();
    }


    console.log("");
    console.log(
        "================================="
    );

    console.log(
        "CLAIM DETECTED"
    );

    console.log(
        "Ticket:",
        ticketId
    );

    console.log(
        "Claimed By:",
        claimedBy
    );

    console.log(
        "Message:",
        message.id
    );

    console.log(
        "================================="
    );


    await sendToGoogleSheets({

        action:
            "claim",

        ticket_id:
            ticketId,

        claimed_by:
            claimedBy

    });
}



async function processClose(message, guild) {
    if (processedCloses.has(message.id)) {
        return;
    }

    const lastAttempt = closeSyncAttempts.get(message.id) || 0;
    if (Date.now() - lastAttempt < 30000) return;

    const closeEmbed = message.embeds.find(embed => {
        const title = String(embed.title || "").toLowerCase();
        return title.includes("ticket closed");
    });

    if (!closeEmbed) return;

    const ticketIdText = getField(closeEmbed, "Ticket ID").trim();
    closeSyncAttempts.set(message.id, Date.now());
    const ticketIdMatch = ticketIdText.match(/\d{1,20}/);
    const ticketId = ticketIdMatch ? ticketIdMatch[0] : "";

    if (!ticketId) {
        console.error(
            "Ticket close embed has no readable Ticket ID. Fields:",
            (closeEmbed.fields || []).map(field => field.name).join(", ")
        );
        return;
    }

    // CLOSED BY
    const closedByText = getField(closeEmbed, "Closed By");
    const closedById = extractUserId(closedByText);
    let closedBy = closedByText;

    if (closedById) {
        const discordName = await getUserName(guild, closedById);
        if (discordName) closedBy = discordName;
    }

    // CLAIMED BY
    const claimedByText = getField(closeEmbed, "Claimed By");
    const claimedById = extractUserId(claimedByText);
    let claimedBy = claimedByText;

    if (claimedById) {
        const discordName = await getUserName(guild, claimedById);
        if (discordName) claimedBy = discordName;
    }

    // CLOSE WITH REASON
    let closeReason =
        getField(closeEmbed, "Close Reason").trim();

    if (!closeReason) {
        closeReason = getField(closeEmbed, "Reason").trim();
    }

    // Embed description se reason nikalna
    if (!closeReason && closeEmbed.description) {
        const match = closeEmbed.description.match(
            /(?:close\s*)?reason\s*:\s*([\s\S]+)/i
        );

        if (match) {
            closeReason = match[1].trim();
        }
    }

    // Empty/placeholder reason ko blank rakho
    if (/^(none|n\/a|not provided|no reason)$/i.test(closeReason)) {
        closeReason = "";
    }

    // TRANSCRIPT LINK
    let transcript = getTranscriptLink(message);

    if (!transcript) {
        transcript = message.url;
    }

    // TICKET TYPE: read it from the closing message, cached channel scan,
    // or ticket channel history if that channel still exists.
    let ticketType = getTicketTypeFromMessage(message, guild);

    if (!ticketType) {
        ticketType = ticketTypes.get(ticketId) || "";
    }

    if (!ticketType) {
        const ticketChannel = guild.channels.cache.find(channel =>
            getTicketIdFromChannel(channel) === ticketId
        );

        ticketType = await getTicketTypeFromChannel(ticketChannel, guild);
    }

    if (ticketType) {
        ticketTypes.set(ticketId, ticketType);
    }

    // CLOSE TIME
    const closeTime = message.createdAt.toISOString();

    // LOGS
    console.log("=================================");
    console.log("CLOSE DETECTED");
    console.log("Ticket:", ticketId);
    console.log("Closed By:", closedBy);
    console.log("Claimed By:", claimedBy);
    console.log("Close Reason:", closeReason || "(reason not found)");
    console.log("Ticket Type:", ticketType || "(type not found)");
    console.log("Transcript:", transcript);
    console.log("=================================");

    // GOOGLE SHEETS
    const response = await sendToGoogleSheets({
        action: "close",
        ticket_id: ticketId,
        closed_by: closedBy,
        claimed_by: claimedBy,
        close_time: closeTime,
        close_reason: closeReason,
        ticket_type: ticketType,
        transcript: transcript
    });

    try {
        const result = JSON.parse(response || "{}");
        if (result.success) {
            processedCloses.add(message.id);
            closeSyncAttempts.delete(message.id);
        } else {
            console.error(
                `Google Sheets rejected close update for ticket ${ticketId}:`,
                result.error || response || "No response"
            );
        }
    } catch {
        console.error(
            `Could not confirm close update for ticket ${ticketId}; retrying on a later scan.`
        );
    }
}



// ==========================================
// SCAN TRANSCRIPT CHANNEL
// ==========================================

async function scanTranscriptChannel(
    guild
) {

    const transcriptChannels = guild.channels.cache.filter(channel =>
        channel.isTextBased() &&
        /transcript|ticket[-_ ]?logs?/i.test(channel.name)
    );

    if (!transcriptChannels.size) {
        console.log(
            "No transcript or ticket-log channel found; close events cannot be scanned."
        );
        return;
    }

    for (const transcriptChannel of transcriptChannels.values()) {
        try {
            const messages = await transcriptChannel.messages.fetch({
                limit: 100
            });

            for (const message of messages.values()) {
                try {
                    await processClose(message, guild);
                } catch (error) {
                    console.error(
                        `Close event error (${transcriptChannel.name}, ${message.id}):`,
                        error.message
                    );
                }
            }
        } catch (error) {
            console.error(
                `Transcript scan error (${transcriptChannel.name}):`,
                error.message
            );
        }
    }
}


// ==========================================
// SCAN ACTIVE TICKET CHANNELS
// ==========================================

async function scanTicketChannels(
    guild
) {

    const ticketChannels =
        guild.channels.cache.filter(
            channel =>

                channel.isTextBased() &&

                /^ticket-\d+$/i.test(
                    channel.name
                )
        );


    for (
        const channel
        of ticketChannels.values()
    ) {

        try {

            // Messages
            const messages =
                await channel.messages.fetch({
                    limit: 100
                });


            // Ticket type (for example, the @Maintenance Ticket role mention)
            await processTicketType(
                channel,
                guild,
                messages
            );


            // Creator
            await processTicketCreator(
                channel,
                guild,
                messages
            );


            for (
                const message
                of messages.values()
            ) {

                await processClaim(
                    message,
                    guild
                );

                await processClose(
                    message,
                    guild
                );
            }


        } catch (error) {

            console.error(
                `Ticket channel scan error (${channel.name}):`,
                error.message
            );
        }
    }
}


// ==========================================
// COMPLETE SCAN
// ==========================================

async function scanEverything() {

    if (scanning) {
        return;
    }


    scanning = true;


    try {

        const guild =
            client.guilds.cache.first();


        if (!guild) {

            console.log(
                "No Discord server found"
            );

            return;
        }


        await guild.channels.fetch();
        await guild.roles.fetch();


        // ==================================
        // TRANSCRIPTS
        // ==================================

        await scanTranscriptChannel(
            guild
        );


        // ==================================
        // ACTIVE TICKETS
        // ==================================

        await scanTicketChannels(
            guild
        );


    } catch (error) {

        console.error(
            "Scan error:",
            error
        );


    } finally {

        scanning = false;
    }
}


// ==========================================
// BOT READY
// ==========================================

client.once(
    "clientReady",
    async () => {

        console.log("");
        console.log(
            "================================="
        );

        console.log(
            `Bot Online: ${client.user.tag}`
        );

        console.log(
            `Servers: ${client.guilds.cache.size}`
        );

        console.log(
            "Dibiaa Ticket Sync READY"
        );

        console.log(
            `Polling every ${POLL_INTERVAL / 1000} seconds`
        );

        console.log(
            "User ID column sync: Discord username"
        );

        console.log(
            "================================="
        );


        await scanEverything();


        setInterval(
            scanEverything,
            POLL_INTERVAL
        );
    }
);


// ==========================================
// ERROR HANDLING
// ==========================================

client.on(
    "error",
    error => {

        console.error(
            "Discord Client Error:",
            error
        );
    }
);


// ==========================================
// LOGIN
// ==========================================

client.login(
    process.env.DISCORD_BOT_TOKEN
);
