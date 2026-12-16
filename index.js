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

const processedUsers =
    new Set();

const processedTicketTypes =
    new Set();

const ticketTypeSyncAttempts =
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
// TICKET TYPE FROM THE OPENING ROLE MENTION
// ==========================================

function getTicketIdFromChannel(channel) {
    const match = String(channel?.name || "")
        .match(/^(?:ticket|it|hr|support|maintenance)(?:-[a-z0-9]+)*-(\d+)$/i);

    return match ? match[1] : "";
}


function isTicketChannel(channel) {
    const name = String(channel?.name || "");

    if (getTicketIdFromChannel(channel)) return true;

    // Maintenance channels may use a requester slug instead of a ticket number.
    return /^(?:maintenance-ticket|hr-support|support-team|support-ticket)(?:-[a-z0-9]+)+$/i.test(name);
}


function extractUserId(value) {
    const text = String(value || "");
    const mention = text.match(/<@!?(\d{17,20})>/);
    if (mention) return mention[1];

    const rawId = text.match(/(?:^|[^\d])(\d{17,20})(?!\d)/);
    return rawId ? rawId[1] : "";
}


function getField(embed, fieldName) {
    const normalize = value => String(value || "")
        .replace(/<a?:[a-z0-9_]+:\d+>/gi, " ")
        .replace(/[^a-z0-9]+/gi, " ")
        .trim()
        .toLowerCase();

    const target = normalize(fieldName);
    const field = (embed?.fields || []).find(item =>
        normalize(item.name) === target
    );

    return field ? String(field.value || "") : "";
}


async function getTicketCreator(channel) {
    try {
        const messages = await channel.messages.fetch({ limit: 100 });
        const ordered = Array.from(messages.values()).reverse();

        for (const message of ordered) {
            if (!message.author?.bot) continue;

            for (const user of message.mentions?.users?.values?.() || []) {
                if (!user.bot) return user;
            }
        }
    } catch (error) {
        console.log(
            `Ticket creator read error (${channel.name}):`,
            error.message
        );
    }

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
    const text = String(message?.content || "");
    const roleIds = new Set();

    for (const role of message?.mentions?.roles?.values?.() || []) {
        roleIds.add(role.id);
    }

    for (const match of text.matchAll(/<@&(\d+)>/g)) {
        roleIds.add(match[1]);
    }

    for (const roleId of roleIds) {
        const role = guild.roles.cache.get(roleId);
        if (!role) continue;

        const ticketType = normalizeTicketType(role.name);
        if (ticketType) return ticketType;
    }

    const plainTextType = text.match(
        /\b(HR\s+Support\s+Team|Support\s+Team|Maintenance\s+Ticket)\b/i
    );

    return plainTextType
        ? normalizeTicketType(plainTextType[1])
        : "";
}


function getTicketTypeFromMessages(messages, guild) {
    const ordered = Array.from(messages.values()).reverse();

    for (const message of ordered) {
        const ticketType = getTicketTypeFromMessage(message, guild);
        if (ticketType) return ticketType;
    }

    return "";
}


async function processTicketType(channel, guild, messages) {
    const ticketId = getTicketIdFromChannel(channel);
    const syncKey = ticketId || `channel:${channel.id}`;
    const ticketType = getTicketTypeFromMessages(messages, guild);

    if (!ticketType) return;
    if (processedTicketTypes.has(syncKey)) return;

    const lastAttempt = ticketTypeSyncAttempts.get(syncKey) || 0;
    if (Date.now() - lastAttempt < 10000) return;

    ticketTypeSyncAttempts.set(syncKey, Date.now());

    const response = await sendToGoogleSheets({
        action: "ticket_type",
        ticket_id: ticketId,
        ticket_channel_id: channel.id,
        ticket_type: ticketType
    });

    try {
        if (JSON.parse(response || "{}").success) {
            processedTicketTypes.add(syncKey);
            ticketTypeSyncAttempts.delete(syncKey);
        }
    } catch {
        console.error(
            `Ticket Type sync for ${ticketId || channel.name} will retry on a later scan.`
        );
    }
}


// ==========================================
// PROCESS TICKET CREATOR
// ==========================================

async function processTicketCreator(
    channel,
    guild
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
            guild
        );


    if (!creator) {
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

    const closeEmbed = message.embeds.find(embed => {
        const title = String(embed.title || "").toLowerCase();
        return title.includes("ticket closed");
    });

    if (!closeEmbed) return;

    const ticketId = getField(closeEmbed, "Ticket ID").trim();
    if (!ticketId) return;

    processedCloses.add(message.id);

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

    // CLOSE TIME
    const closeTime = message.createdAt.toISOString();

    // LOGS
    console.log("=================================");
    console.log("CLOSE DETECTED");
    console.log("Ticket:", ticketId);
    console.log("Closed By:", closedBy);
    console.log("Claimed By:", claimedBy);
    console.log("Close Reason:", closeReason || "(reason not found)");
    console.log("Transcript:", transcript);
    console.log("=================================");

    // GOOGLE SHEETS
    await sendToGoogleSheets({
        action: "close",
        ticket_id: ticketId,
        closed_by: closedBy,
        claimed_by: claimedBy,
        close_time: closeTime,
        close_reason: closeReason,
        transcript: transcript
    });
}



// ==========================================
// SCAN TRANSCRIPT CHANNEL
// ==========================================

async function scanTranscriptChannel(
    guild
) {

    const transcriptChannel =
        guild.channels.cache.find(
            channel =>

                channel.isTextBased() &&

                channel.name
                    .toLowerCase() ===
                "transcript"
        );


    if (!transcriptChannel) {

        console.log(
            "Transcript channel not found"
        );

        return;
    }


    try {

        const messages =
            await transcriptChannel
                .messages.fetch({
                    limit: 50
                });


        for (
            const message
            of messages.values()
        ) {

            await processClose(
                message,
                guild
            );
        }


    } catch (error) {

        console.error(
            "Transcript scan error:",
            error.message
        );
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
                isTicketChannel(channel)
        );


    for (
        const channel
        of ticketChannels.values()
    ) {

        try {

            // Creator
            await processTicketCreator(
                channel,
                guild
            );


            // Messages
            const messages =
                await channel.messages.fetch({
                    limit: 30
                });


            // Read the type role mention from the ticket's opening message.
            await processTicketType(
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
