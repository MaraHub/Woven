const { app } = require("@azure/functions");
const { TableClient } = require("@azure/data-tables");
const { createHash, randomUUID } = require("node:crypto");

const TABLES = {
  users: "WovenUsers",
  journeys: "WovenJourneys",
  contributions: "WovenContributions",
};
const ALLOWED_KINDS = new Set([
  "Experience",
  "Learn something",
  "Something to own",
  "Personal goal",
  "For my child",
]);
const tableClients = new Map();

function json(status, body) {
  return { status, jsonBody: body, headers: { "content-type": "application/json; charset=utf-8" } };
}

function authenticatedUser(request) {
  const encoded = request.headers.get("x-ms-client-principal");
  if (!encoded) return null;

  try {
    const principal = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    if (!principal.userId || !principal.identityProvider) return null;
    const claims = Array.isArray(principal.claims) ? principal.claims : [];
    const claim = (...names) => claims.find((item) => names.includes(item.typ))?.val;
    const email = claim("email", "emails", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress") || undefined;
    const displayName = claim("name", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name") || principal.userDetails || "WOVEN member";
    const id = createHash("sha256").update(`${principal.identityProvider}:${principal.userId}`).digest("hex");
    return { id, provider: principal.identityProvider, displayName: String(displayName).slice(0, 120), email };
  } catch {
    return null;
  }
}

async function getTable(name) {
  const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
  if (!connectionString) throw new Error("Azure Storage settings are missing.");

  let entry = tableClients.get(name);
  if (!entry) {
    const client = TableClient.fromConnectionString(connectionString, name);
    const ready = client.createTable().catch((error) => {
      if (error.statusCode !== 409) throw error;
    });
    entry = { client, ready };
    tableClients.set(name, entry);
  }
  await entry.ready;
  return entry.client;
}

function odata(value) {
  return String(value).replace(/'/g, "''");
}

async function queryEntities(client, filter) {
  const entities = [];
  for await (const entity of client.listEntities({ queryOptions: { filter } })) entities.push(entity);
  return entities;
}

async function guard(handler, request, context) {
  const user = authenticatedUser(request);
  if (!user) return json(401, { error: "Please sign in to continue." });
  try {
    return await handler(request, context, user);
  } catch (error) {
    context.error("WOVEN API request failed", error);
    if (error.message === "Azure Storage settings are missing.") {
      return json(503, { error: "The WOVEN data service is not configured yet." });
    }
    return json(500, { error: "We could not complete that request. Please try again." });
  }
}

async function readProfile(user) {
  const client = await getTable(TABLES.users);
  try {
    return await client.getEntity(user.provider, user.id);
  } catch (error) {
    if (error.statusCode !== 404) throw error;
    const profile = {
      partitionKey: user.provider,
      rowKey: user.id,
      id: user.id,
      provider: user.provider,
      displayName: user.displayName,
      createdAt: new Date().toISOString(),
    };
    if (user.email) profile.email = user.email;
    try {
      await client.createEntity(profile);
      return profile;
    } catch (createError) {
      if (createError.statusCode !== 409) throw createError;
      return client.getEntity(user.provider, user.id);
    }
  }
}

async function findJourney(id) {
  const client = await getTable(TABLES.journeys);
  const entities = await queryEntities(client, `RowKey eq '${odata(id)}'`);
  return entities[0] || null;
}

async function listJourneyContributions(journeyId) {
  const client = await getTable(TABLES.contributions);
  return queryEntities(client, `journeyId eq '${odata(journeyId)}'`);
}

function safeJourney(journey, raisedAmount = 0, contributionCount = 0) {
  return {
    id: journey.id,
    title: journey.title,
    kind: journey.kind,
    description: journey.description,
    targetAmount: journey.targetAmount ?? null,
    visibility: journey.visibility,
    ownerName: journey.ownerName,
    createdAt: journey.createdAt,
    raisedAmount,
    contributionCount,
  };
}

app.http("profile", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "me",
  handler: (request, context) => guard(async (_request, _context, user) => json(200, await readProfile(user)), request, context),
});

app.http("listJourneys", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "journeys",
  handler: (request, context) => guard(async (_request, _context, user) => {
    const client = await getTable(TABLES.journeys);
    const entities = await queryEntities(client, `PartitionKey eq '${odata(user.id)}'`);
    entities.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json(200, { journeys: entities.map((journey) => ({
      ...safeJourney(journey),
      shareUrl: journey.visibility === "unlisted" ? `/journey.html?id=${encodeURIComponent(journey.id)}` : null,
    })) });
  }, request, context),
});

app.http("createJourney", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "journeys",
  handler: (request, context) => guard(async (req, _context, user) => {
    let input;
    try { input = await req.json(); } catch { return json(400, { error: "Enter the journey details and try again." }); }
    if (!input || typeof input !== "object") return json(400, { error: "Enter the journey details and try again." });
    const title = typeof input.title === "string" ? input.title.trim() : "";
    const description = typeof input.description === "string" ? input.description.trim() : "";
    const kind = ALLOWED_KINDS.has(input.kind) ? input.kind : "Experience";
    const targetAmount = input.targetAmount === "" || input.targetAmount == null ? null : Number(input.targetAmount);
    const visibility = input.visibility === "unlisted" ? "unlisted" : "private";
    if (!title || title.length > 100) return json(400, { error: "Journey titles must be between 1 and 100 characters." });
    if (description.length > 2000) return json(400, { error: "Journey descriptions can be up to 2,000 characters." });
    if (targetAmount !== null && (!Number.isFinite(targetAmount) || targetAmount < 0 || targetAmount > 1000000)) {
      return json(400, { error: "Enter a valid target amount, up to €1,000,000." });
    }
    const journey = {
      partitionKey: user.id,
      rowKey: randomUUID(),
      ownerId: user.id,
      ownerName: user.displayName,
      title,
      kind,
      description,
      visibility,
      createdAt: new Date().toISOString(),
    };
    journey.id = journey.rowKey;
    if (targetAmount !== null) journey.targetAmount = targetAmount;
    await (await getTable(TABLES.journeys)).createEntity(journey);
    return json(201, { journey: safeJourney(journey), shareUrl: visibility === "unlisted" ? `/journey.html?id=${journey.id}` : null });
  }, request, context),
});

app.http("getJourney", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "journeys/{id}",
  handler: (request, context) => guard(async (req, _context, user) => {
    const journey = await findJourney(req.params.id);
    if (!journey || (journey.ownerId !== user.id && journey.visibility !== "unlisted")) return json(404, { error: "We couldn't find that shared journey." });
    const contributions = await listJourneyContributions(journey.id);
    const raisedAmount = contributions.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    return json(200, { journey: { ...safeJourney(journey, raisedAmount, contributions.length), isOwner: journey.ownerId === user.id } });
  }, request, context),
});

app.http("updateJourneySharing", {
  methods: ["PATCH"],
  authLevel: "anonymous",
  route: "journeys/{id}",
  handler: (request, context) => guard(async (req, _context, user) => {
    let input;
    try { input = await req.json(); } catch { return json(400, { error: "Choose whether this journey is private or shared." }); }
    if (!input || typeof input !== "object") return json(400, { error: "Choose whether this journey is private or shared." });
    if (!["private", "unlisted"].includes(input.visibility)) return json(400, { error: "Choose a valid sharing setting." });
    const journey = await findJourney(req.params.id);
    if (!journey || journey.ownerId !== user.id) return json(404, { error: "We couldn't find that journey." });
    journey.visibility = input.visibility;
    await (await getTable(TABLES.journeys)).updateEntity(journey, "Replace");
    return json(200, { journey: safeJourney(journey), shareUrl: journey.visibility === "unlisted" ? `/journey.html?id=${journey.id}` : null });
  }, request, context),
});

app.http("listContributions", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "contributions",
  handler: (request, context) => guard(async (_request, _context, user) => {
    const client = await getTable(TABLES.contributions);
    const entities = await queryEntities(client, `PartitionKey eq '${odata(user.id)}'`);
    entities.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json(200, { contributions: entities.map((item) => ({
      id: item.id,
      journeyId: item.journeyId,
      journeyTitle: item.journeyTitle,
      amount: item.amount,
      message: item.message,
      createdAt: item.createdAt,
      kind: item.kind,
      status: item.status,
    })) });
  }, request, context),
});

app.http("createContribution", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "contributions",
  handler: (request, context) => guard(async (req, _context, user) => {
    let input;
    try { input = await req.json(); } catch { return json(400, { error: "Enter your pledge details and try again." }); }
    if (!input || typeof input !== "object") return json(400, { error: "Enter your pledge details and try again." });
    const journeyId = typeof input.journeyId === "string" ? input.journeyId : "";
    const amount = Number(input.amount);
    const message = typeof input.message === "string" ? input.message.trim() : "";
    if (!journeyId) return json(400, { error: "Choose a journey to support." });
    if (!Number.isFinite(amount) || amount < 1 || amount > 1000000) return json(400, { error: "Enter a pledge between €1 and €1,000,000." });
    if (message.length > 500) return json(400, { error: "Messages can be up to 500 characters." });
    const journey = await findJourney(journeyId);
    if (!journey || (journey.ownerId !== user.id && journey.visibility !== "unlisted")) return json(404, { error: "We couldn't find that shared journey." });
    if (journey.ownerId === user.id) return json(400, { error: "You can't add a pledge to your own journey." });
    const contribution = {
      partitionKey: user.id,
      rowKey: randomUUID(),
      journeyId: journey.id,
      journeyTitle: journey.title,
      contributorId: user.id,
      amount,
      message,
      createdAt: new Date().toISOString(),
      kind: "pledge",
      status: "simulated",
    };
    contribution.id = contribution.rowKey;
    await (await getTable(TABLES.contributions)).createEntity(contribution);
    return json(201, { contribution: { id: contribution.id, journeyId: contribution.journeyId, journeyTitle: contribution.journeyTitle, amount: contribution.amount, message: contribution.message, createdAt: contribution.createdAt, kind: contribution.kind, status: contribution.status } });
  }, request, context),
});
