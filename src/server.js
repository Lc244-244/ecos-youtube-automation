const express = require("express");
const { google } = require("googleapis");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const multer = require("multer");

const app = express();
const upload = multer({ dest: os.tmpdir(), limits: { fileSize: 6 * 1024 * 1024 }, fileFilter: (_req, file, cb) => cb(null, ["image/jpeg", "image/png"].includes(file.mimetype)) });
app.disable("x-powered-by");

const required = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI", "ADMIN_API_TOKEN"];
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const missing = required.filter((key) => !process.env[key]);

function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

const sessions = new Map();

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "ECOS YouTube Automation",
    stage: missing.length ? "needs_configuration" : "ready_for_oauth",
    missing
  });
});

app.get("/auth/google", (req, res) => {
  if (missing.length) {
    return res.status(503).json({ ok: false, error: "Configuração incompleta", missing });
  }

  const now = Date.now();
  for (const [key, value] of sessions) {
    if (now - value.createdAt > OAUTH_STATE_TTL_MS) sessions.delete(key);
  }
  const state = crypto.randomBytes(32).toString("hex");
  sessions.set(state, { createdAt: now });

  const url = oauthClient().generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: ["https://www.googleapis.com/auth/youtube"],
    state
  });

  res.redirect(url);
});

app.get("/oauth2callback", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { code, state, error } = req.query;
  if (error) return res.status(400).send("Autorização Google cancelada ou recusada.");
  const pending = state ? sessions.get(String(state)) : null;
  if (!code || !pending || Date.now() - pending.createdAt > OAUTH_STATE_TTL_MS) {
    if (state) sessions.delete(String(state));
    return res.status(400).send("Estado OAuth inválido ou expirado.");
  }

  sessions.delete(String(state));

  try {
    const { tokens } = await oauthClient().getToken(String(code));
    // O token é mantido apenas em memória neste protótipo. Persistência segura
    // deverá ser configurada no host antes de reinícios/deploys.
    app.locals.oauthTokens = tokens;
    res.send("Canal autorizado. Retorne ao painel para verificar o estado.");
  } catch (err) {
    console.error("Falha no callback OAuth:", err.message);
    res.status(500).send("Não foi possível concluir a autorização.");
  }
});

app.post("/channel/banner", (req, res, next) => {
  const supplied = req.get("x-admin-token") || "";
  const expected = process.env.ADMIN_API_TOKEN || "";
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ ok: false, error: "Acesso administrativo não autorizado." });
  }
  next();
}, upload.single("banner"), async (req, res) => {
  const tokens = app.locals.oauthTokens;
  if (!tokens) return res.status(401).json({ ok: false, error: "Canal ainda não autorizado." });
  if (!req.file) return res.status(400).json({ ok: false, error: "Envie um arquivo JPEG ou PNG de até 6 MB no campo banner." });

  try {
    const signature = await fs.promises.readFile(req.file.path);
    const isJpeg = signature.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    const isPng = signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (!isJpeg && !isPng) return res.status(400).json({ ok: false, error: "O conteúdo do arquivo não é um JPEG/PNG válido." });
    const auth = oauthClient();
    auth.setCredentials(tokens);
    const youtube = google.youtube({ version: "v3", auth });
    const channelResponse = await youtube.channels.list({ part: ["id"], mine: true });
    const channelId = channelResponse.data.items?.[0]?.id;
    if (!channelId) throw new Error("Nenhum canal foi encontrado na conta autorizada.");

    const bannerResponse = await youtube.channelBanners.insert({
      media: { mimeType: req.file.mimetype, body: fs.createReadStream(req.file.path) }
    });
    const bannerUrl = bannerResponse.data.url;
    if (!bannerUrl) throw new Error("Google não retornou a URL do banner enviado.");

    await youtube.channels.update({
      part: ["brandingSettings"],
      requestBody: { id: channelId, brandingSettings: { image: { bannerExternalUrl: bannerUrl } } }
    });

    res.json({ ok: true, message: "Banner atualizado.", channelId });
  } catch (err) {
    console.error("Falha ao atualizar banner:", err.message);
    res.status(500).json({ ok: false, error: "Falha ao atualizar banner pela YouTube Data API." });
  } finally {
    fs.promises.unlink(req.file.path).catch(() => {});
  }
});

app.get("/auth/status", (_req, res) => {
  res.set("Cache-Control", "no-store");
  const tokens = app.locals.oauthTokens;
  res.json({
    authorized: Boolean(tokens && (tokens.refresh_token || tokens.access_token)),
    persistence: "memory_only_prototype"
  });
});

app.listen(process.env.PORT || 3000, () => {
  console.log("ECOS YouTube Automation iniciado.");
});
