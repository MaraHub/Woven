const { app } = require("@azure/functions");
const { TableClient } = require("@azure/data-tables");
const { createHash, randomUUID } = require("node:crypto");
const { lookup } = require("node:dns/promises");
const { isIP } = require("node:net");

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

function displayNameFor(value, email) {
  const candidate = String(value || "").trim();
  if (candidate && !candidate.includes("@")) return candidate.slice(0, 120);
  const localPart = String(email || candidate).split("@", 1)[0].replace(/[._+-]+/g, " ").trim();
  if (!localPart) return "WOVEN member";
  return localPart.split(/\s+/).map((part) => part.charAt(0).toLocaleUpperCase() + part.slice(1)).join(" ").slice(0, 120);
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
    const givenName = claim("given_name", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname");
    const familyName = claim("family_name", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname");
    const rawDisplayName = claim("name", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name")
      || [givenName, familyName].filter(Boolean).join(" ")
      || principal.userDetails;
    const rawImageUrl = claim("picture", "photo", "avatar_url");
    let imageUrl;
    if (rawImageUrl) {
      try {
        const parsed = new URL(rawImageUrl);
        if (parsed.protocol === "https:" && !parsed.username && !parsed.password && rawImageUrl.length <= 2048) imageUrl = parsed.href;
      } catch {}
    }
    const id = createHash("sha256").update(`${principal.identityProvider}:${principal.userId}`).digest("hex");
    return { id, provider: principal.identityProvider, displayName: displayNameFor(rawDisplayName, email), email, imageUrl };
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
  const options = filter ? { queryOptions: { filter } } : {};
  for await (const entity of client.listEntities(options)) entities.push(entity);
  return entities;
}


function isPublicIp(address) {
  const family = isIP(address);
  if (family === 4) {
    const octets = address.split(".").map(Number);
    const [a, b, c] = octets;
    return !(a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0 && c === 0)
      || (a === 198 && (b === 18 || b === 19)));
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    if (normalized.startsWith("::ffff:")) {
      const mapped = normalized.slice(7);
      return isIP(mapped) === 4 ? isPublicIp(mapped) : false;
    }
    return !(normalized === "::" || normalized === "::1"
      || /^f[cd]/.test(normalized) || /^fe[89ab]/.test(normalized)
      || /^ff/.test(normalized));
  }
  return false;
}

async function assertPublicHttpsUrl(url) {
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
    throw new Error("Use a public HTTPS product link.");
  }
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || isIP(host)) {
    throw new Error("Product links must point to a public website.");
  }
  const addresses = await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicIp(address))) {
    throw new Error("Product links must point to a public website.");
  }
}

function htmlText(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/\s+/g, " ").trim();
}

function tagAttributes(tag) {
  const attributes = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attributes[match[1].toLowerCase()] = htmlText(match[2] ?? match[3] ?? match[4]);
  }
  return attributes;
}

function productJsonLd(html) {
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(match[1]);
      const queue = Array.isArray(data) ? [...data] : [data];
      while (queue.length) {
        const item = queue.shift();
        if (!item || typeof item !== "object") continue;
        if (Array.isArray(item)) { queue.push(...item); continue; }
        if (item["@graph"]) queue.push(...(Array.isArray(item["@graph"]) ? item["@graph"] : [item["@graph"]]));
        const type = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
        if (type.some((value) => String(value).toLowerCase() === "product")) return item;
      }
    } catch { /* ignore malformed structured data */ }
  }
  return null;
}

async function extractProductFields(html, baseUrl) {
  const metas = new Map();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = tagAttributes(match[0]);
    const key = (attrs.property || attrs.name || "").toLowerCase();
    if (key && attrs.content) metas.set(key, attrs.content);
  }
  const structured = productJsonLd(html) || {};
  const offers = Array.isArray(structured.offers) ? structured.offers[0] : structured.offers || {};
  const rawPrice = metas.get("product:price:amount") || offers.price || offers.lowPrice;
  const price = Number(String(rawPrice || "").replace(/[^\d.,-]/g, "").replace(",", "."));
  const rawImage = metas.get("og:image") || metas.get("twitter:image")
    || (Array.isArray(structured.image) ? structured.image[0] : structured.image);
  let image = typeof rawImage === "object" && rawImage ? rawImage.url || rawImage.contentUrl : rawImage;
  if (image) {
    try {
      const imageUrl = new URL(image, baseUrl);
      await assertPublicHttpsUrl(imageUrl);
      image = imageUrl.href;
    } catch { image = ""; }
  } else image = "";
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = htmlText(metas.get("og:title") || structured.name || (titleMatch && titleMatch[1])).slice(0, 200);
  const currency = String(metas.get("product:price:currency") || offers.priceCurrency || "EUR").toUpperCase();
  return {
    title,
    image,
    price: Number.isFinite(price) && price > 0 ? price : null,
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "EUR",
  };
}

async function readProductMetadata(productUrl) {
  if (!productUrl) return null;
  let current = new URL(productUrl);
  try {
    for (let redirects = 0; redirects <= 3; redirects += 1) {
      await assertPublicHttpsUrl(current);
      const response = await fetch(current, {
        redirect: "manual",
        signal: AbortSignal.timeout(6500),
        headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "WOVEN product preview bot" },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location || redirects === 3) break;
        current = new URL(location, current);
        continue;
      }
      const contentType = response.headers.get("content-type") || "";
      if (!response.ok || !contentType.toLowerCase().includes("text/html")) break;
      const reader = response.body?.getReader();
      if (!reader) break;
      const chunks = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1_000_000) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
      if (size > 1_000_000) break;
      const html = new TextDecoder().decode(Buffer.concat(chunks));
      return { ...await extractProductFields(html, current), resolvedUrl: current.href };
    }
  } catch { /* keep the original link and let the owner fill in the journey manually */ }
  return { title: "", image: "", price: null, currency: "EUR", resolvedUrl: productUrl };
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
    const profile = await client.getEntity(user.provider, user.id);
    const updates = { partitionKey: user.provider, rowKey: user.id };
    const updatedName = String(profile.displayName || "").includes("@")
      ? user.displayName
      : displayNameFor(profile.displayName, profile.email || user.email);
    if (updatedName !== profile.displayName) {
      updates.displayName = updatedName;
      profile.displayName = updatedName;
    }
    if (user.imageUrl && profile.imageUrl !== user.imageUrl) {
      updates.imageUrl = user.imageUrl;
      profile.imageUrl = user.imageUrl;
    }
    if (Object.keys(updates).length > 2) await client.updateEntity(updates, "Merge");
    return profile;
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
    if (user.imageUrl) profile.imageUrl = user.imageUrl;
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
    productUrl: journey.productUrl || null,
    productResolvedUrl: journey.productResolvedUrl || journey.productUrl || null,
    productTitle: journey.productTitle || null,
    productImage: journey.productImage || null,
    productPrice: journey.productPrice ?? null,
    productCurrency: journey.productCurrency || "EUR",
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
    const allPledges = await queryEntities(await getTable(TABLES.contributions), "");
    const pledgeTotals = new Map();
    for (const pledge of allPledges) {
      const current = pledgeTotals.get(pledge.journeyId) || { count: 0, amount: 0, supporters: new Map() };
      current.count += 1;
      current.amount += Number(pledge.amount) || 0;
      if (pledge.contributorId) {
        const supporter = current.supporters.get(pledge.contributorId) || {
          id: pledge.contributorId,
          displayName: pledge.contributorName || null,
          imageUrl: pledge.contributorImage || null,
          amount: 0,
          pledgeCount: 0,
        };
        supporter.amount += Number(pledge.amount) || 0;
        supporter.pledgeCount += 1;
        if (!supporter.displayName && pledge.contributorName) supporter.displayName = pledge.contributorName;
        if (!supporter.imageUrl && pledge.contributorImage) supporter.imageUrl = pledge.contributorImage;
        current.supporters.set(pledge.contributorId, supporter);
      }
      pledgeTotals.set(pledge.journeyId, current);
    }
    const ownerJourneyIds = new Set(entities.map((journey) => journey.id));
    const missingProfiles = new Set();
    for (const pledge of allPledges) {
      const totals = pledgeTotals.get(pledge.journeyId);
      const supporter = totals?.supporters.get(pledge.contributorId);
      if (ownerJourneyIds.has(pledge.journeyId) && supporter && (!supporter.displayName || supporter.displayName.includes("@") || !supporter.imageUrl) && pledge.contributorId) {
        missingProfiles.add(pledge.contributorId);
      }
    }
    const profiles = await Promise.all([...missingProfiles].map(async (id) => {
      const matches = await queryEntities(await getTable(TABLES.users), `RowKey eq '${odata(id)}'`);
      return [id, matches[0] || null];
    }));
    const profilesById = new Map(profiles);
    entities.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json(200, { journeys: entities.map((journey) => ({
      ...safeJourney(journey, pledgeTotals.get(journey.id)?.amount || 0, pledgeTotals.get(journey.id)?.count || 0),
      contributors: [...(pledgeTotals.get(journey.id)?.supporters.values() || [])].map((supporter) => {
        const profile = profilesById.get(supporter.id);
        return {
          displayName: displayNameFor(supporter.displayName || profile?.displayName, profile?.email),
          imageUrl: supporter.imageUrl || profile?.imageUrl || null,
          amount: supporter.amount,
          pledgeCount: supporter.pledgeCount,
        };
      }),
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
    try { input = await req.json(); } catch { return json(400, { error: "Enter the gift idea details and try again." }); }
    if (!input || typeof input !== "object") return json(400, { error: "Enter the gift idea details and try again." });
    const title = typeof input.title === "string" ? input.title.trim() : "";
    const description = typeof input.description === "string" ? input.description.trim() : "";
    const kind = ALLOWED_KINDS.has(input.kind) ? input.kind : "Experience";
    const requestedTarget = input.targetAmount === "" || input.targetAmount == null ? null : Number(input.targetAmount);
    const rawProductUrl = typeof input.productUrl === "string" ? input.productUrl.trim() : "";
    let productUrl = "";
    if (rawProductUrl) {
      try {
        const parsed = new URL(rawProductUrl);
        if (parsed.protocol !== "https:" || parsed.username || parsed.password || rawProductUrl.length > 2048) throw new Error();
        productUrl = parsed.href;
      } catch {
        return json(400, { error: "Enter a valid product link that starts with https://." });
      }
    }
    const product = await readProductMetadata(productUrl);
    const targetAmount = requestedTarget === null && product?.currency === "EUR"
      && product.price > 0 && product.price <= 1000000 ? product.price : requestedTarget;
    const visibility = input.visibility === "unlisted" ? "unlisted" : "private";
    if (!title || title.length > 100) return json(400, { error: "Gift idea titles must be between 1 and 100 characters." });
    if (description.length > 2000) return json(400, { error: "Gift idea descriptions can be up to 2,000 characters." });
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
    if (productUrl) journey.productUrl = productUrl;
    if (product?.resolvedUrl) journey.productResolvedUrl = product.resolvedUrl;
    if (product?.title) journey.productTitle = product.title;
    if (product?.image) journey.productImage = product.image;
    if (product?.price != null) journey.productPrice = product.price;
    if (product?.currency) journey.productCurrency = product.currency;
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
    if (!journey || (journey.ownerId !== user.id && journey.visibility !== "unlisted")) return json(404, { error: "We couldn't find that shared gift idea." });
    const contributions = await listJourneyContributions(journey.id);
    const raisedAmount = contributions.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    return json(200, { journey: { ...safeJourney(journey, raisedAmount, contributions.length), isOwner: journey.ownerId === user.id } });
  }, request, context),
});

app.http("deleteJourney", {
  methods: ["DELETE"],
  authLevel: "anonymous",
  route: "journeys/{id}",
  handler: (request, context) => guard(async (req, _context, user) => {
    const journey = await findJourney(req.params.id);
    if (!journey || journey.ownerId !== user.id) return json(404, { error: "We couldn't find that gift idea." });
    const contributions = await listJourneyContributions(journey.id);
    if (contributions.length) {
      return json(409, { error: "This gift idea has pledges recorded, so it can't be deleted." });
    }
    await (await getTable(TABLES.journeys)).deleteEntity(journey.partitionKey, journey.rowKey);
    return json(200, { deleted: true });
  }, request, context),
});

app.http("updateJourneySharing", {
  methods: ["PATCH"],
  authLevel: "anonymous",
  route: "journeys/{id}",
  handler: (request, context) => guard(async (req, _context, user) => {
    let input;
    try { input = await req.json(); } catch { return json(400, { error: "Choose whether this gift idea is private or shared." }); }
    if (!input || typeof input !== "object") return json(400, { error: "Choose whether this gift idea is private or shared." });
    if (!["private", "unlisted"].includes(input.visibility)) return json(400, { error: "Choose a valid sharing setting." });
    const journey = await findJourney(req.params.id);
    if (!journey || journey.ownerId !== user.id) return json(404, { error: "We couldn't find that gift idea." });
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
      productTitle: item.productTitle || null,
      productImage: item.productImage || null,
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
    if (!journeyId) return json(400, { error: "Choose a gift idea to support." });
    if (!Number.isFinite(amount) || amount < 1 || amount > 1000000) return json(400, { error: "Enter a pledge between €1 and €1,000,000." });
    if (message.length > 500) return json(400, { error: "Messages can be up to 500 characters." });
    const journey = await findJourney(journeyId);
    if (!journey || (journey.ownerId !== user.id && journey.visibility !== "unlisted")) return json(404, { error: "We couldn't find that shared gift idea." });
    const contribution = {
      partitionKey: user.id,
      rowKey: randomUUID(),
      journeyId: journey.id,
      journeyTitle: journey.title,
      contributorId: user.id,
      contributorName: user.displayName,
      amount,
      message,
      createdAt: new Date().toISOString(),
      kind: "pledge",
      status: "simulated",
    };
    if (journey.productTitle) contribution.productTitle = journey.productTitle;
    if (journey.productImage) contribution.productImage = journey.productImage;
    if (user.imageUrl) contribution.contributorImage = user.imageUrl;
    contribution.id = contribution.rowKey;
    await (await getTable(TABLES.contributions)).createEntity(contribution);
    return json(201, { contribution: { id: contribution.id, journeyId: contribution.journeyId, journeyTitle: contribution.journeyTitle, productTitle: contribution.productTitle || null, productImage: contribution.productImage || null, amount: contribution.amount, message: contribution.message, createdAt: contribution.createdAt, kind: contribution.kind, status: contribution.status } });
  }, request, context),
});
