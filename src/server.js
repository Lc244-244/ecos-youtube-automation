const express = require("express");
const { google } = require("googleapis");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const multer = require("multer");

const app = express();
app.disable("x-powered-by");
app.use(express.urlencoded({ extended: false }));

const required = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI", "ADMIN_API_TOKEN"];
const missing = required.filter((key) => !process.env[key]);
const STATE_TTL_MS = 10 * 60 * 1000;
const states = new Map();
const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 6 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (["image/jpeg", "image/png"].includes(file.mimetype)) return cb(null, true);
    cb(new Error("Use somente JPEG ou PNG."));
  }
}).single("banner");

function oauthClient() {
  return new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI);
}

function isAdmin(value) {
  const supplied = Buffer.from(String(value || ""));
  const expected = Buffer.from(process.env.ADMIN_API_TOKEN || "");
  return expected.length > 0 && supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

function currentRefreshToken() {
  return process.env.GOOGLE_REFRESH_TOKEN || "";
}

function imageDimensions(buffer, isPng) {
  if (isPng) {
    if (buffer.length < 24) return null;
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  let offset = 2;
  const sof = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) { offset++; continue; }
    while (buffer[offset] === 0xff) offset++;
    const marker = buffer[offset++];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buffer.length) return null;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) return null;
    if (sof.has(marker)) {
      return { height: buffer.readUInt16BE(offset + 3), width: buffer.readUInt16BE(offset + 5) };
    }
    offset += length;
  }
  return null;
}

app.get("/", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.type("html").send('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ECOS — Banner</title><body style="font-family:system-ui,sans-serif;max-width:560px;margin:32px auto;padding:16px"><h2>ECOS DO INEXPLICÁVEL</h2><h3>Verificar conexão do YouTube</h3><p><input id="admin-token" type="password" placeholder="Digite aqui o ADMIN_API_TOKEN" autocomplete="current-password" required style="width:100%;padding:12px;box-sizing:border-box"></p><button id="verify-channel" type="button">Verificar canal agora</button><p id="verify-result" role="status"></p><h3>Trocar banner</h3><form id="banner-form"><p><input id="banner-file" type="file" accept="image/jpeg,image/png" required></p><button type="submit">Trocar agora</button></form><p id="result" role="status"></p><hr><h3>Autorizar canal (primeira configuração)</h3><form method="post" action="/auth/google"><p><input type="password" name="key" placeholder="ADMIN_API_TOKEN" required style="width:100%;padding:12px;box-sizing:border-box"></p><button type="submit">Autorizar canal Google</button></form><script>document.getElementById("verify-channel").addEventListener("click",async()=>{const out=document.getElementById("verify-result");const token=document.getElementById("admin-token").value;if(!token){out.textContent="Digite a senha administrativa no campo abaixo.";return;}out.textContent="Consultando YouTube...";try{const response=await fetch("/channel/verify",{headers:{"x-admin-token":token}});const data=await response.json();out.textContent=data.verified?"Conexão confirmada: "+data.channelTitle+" (ID: "+data.channelId+")":(data.error||"Não foi possível verificar.");}catch{out.textContent="Falha de conexão.";}});document.getElementById("banner-form").addEventListener("submit",async(e)=>{e.preventDefault();const r=document.getElementById("result");const t=document.getElementById("admin-token").value;const f=document.getElementById("banner-file").files[0];if(!f){r.textContent="Escolha uma imagem.";return;}r.textContent="Enviando...";const b=new FormData();b.append("banner",f);try{const q=await fetch("/channel/banner",{method:"POST",headers:{"x-admin-token":t},body:b});const j=await q.json();r.textContent=j.message||j.error||"Resposta recebida.";}catch{r.textContent="Falha de conexão.";}});</script></body></html>');
});

app.get("/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, service: "ECOS YouTube Automation", missing, authorized: Boolean(currentRefreshToken()) });
});

app.get("/channel/verify", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!isAdmin(req.get("x-admin-token"))) return res.status(401).json({ ok: false, error: "Não autorizado." });
  const refreshToken = currentRefreshToken();
  if (!refreshToken) return res.status(401).json({ ok: false, error: "GOOGLE_REFRESH_TOKEN ausente." });
  try {
    const auth = oauthClient();
    auth.setCredentials({ refresh_token: refreshToken });
    const youtube = google.youtube({ version: "v3", auth });
    const response = await youtube.channels.list({ part: ["id", "snippet"], mine: true });
    const channel = response.data.items?.[0];
    if (!channel) return res.status(404).json({ ok: false, error: "Nenhum canal encontrado para a conta autorizada." });
    return res.json({ ok: true, verified: true, channelId: channel.id, channelTitle: channel.snippet?.title || null });
  } catch (err) {
    console.error("Channel verification:", err.message);
    return res.status(502).json({ ok: false, verified: false, error: "O Google não confirmou o acesso ao canal. Verifique as credenciais e permissões." });
  }
});

app.post("/auth/google", (req, res) => {
  if (missing.length) return res.status(503).send("Configuração incompleta no Render.");
  if (!isAdmin(req.body.key)) return res.status(401).send("Não autorizado.");
  const now = Date.now();
  for (const [state, createdAt] of states) if (now - createdAt > STATE_TTL_MS) states.delete(state);
  const state = crypto.randomBytes(32).toString("hex");
  states.set(state, now);
  res.redirect(oauthClient().generateAuthUrl({
    access_type: "offline", prompt: "consent", include_granted_scopes: true,
    scope: ["https://www.googleapis.com/auth/youtube"], state
  }));
});

app.get("/oauth2callback", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const state = String(req.query.state || "");
  const createdAt = states.get(state);
  states.delete(state);
  if (req.query.error) return res.status(400).send("Autorização Google cancelada ou recusada.");
  if (!req.query.code || !createdAt || Date.now() - createdAt > STATE_TTL_MS) {
    return res.status(400).send("Autorização inválida ou expirada. Inicie novamente pelo painel.");
  }
  try {
    const { tokens } = await oauthClient().getToken(String(req.query.code));
    if (!tokens.refresh_token) return res.status(400).send("O Google não enviou um refresh token. Revogue o acesso antigo e tente novamente.");
    res.type("text/plain").send("Canal autorizado. Copie o valor abaixo e salve no Render como GOOGLE_REFRESH_TOKEN. Trate-o como senha: não compartilhe nem publique.\n\n" + tokens.refresh_token);
  } catch (err) {
    console.error("OAuth callback:", err.message);
    res.status(500).send("Não foi possível concluir a autorização.");
  }
});

app.post("/channel/banner", (req, res, next) => {
  if (!isAdmin(req.get("x-admin-token"))) return res.status(401).json({ ok: false, error: "Senha administrativa incorreta." });
  upload(req, res, (err) => {
    if (err) return res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ ok: false, error: err.message || "Arquivo inválido." });
    next();
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: "Selecione uma imagem JPEG ou PNG de até 6 MB." });
  try {
    const refreshToken = currentRefreshToken();
    if (!refreshToken) return res.status(401).json({ ok: false, error: "Canal ainda não autorizado. Configure GOOGLE_REFRESH_TOKEN no Render." });
    const header = Buffer.alloc(8);
    const handle = await fs.promises.open(req.file.path, "r");
    try { await handle.read(header, 0, 8, 0); } finally { await handle.close(); }
    const isJpeg = header.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    const isPng = header.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (!isJpeg && !isPng) return res.status(400).json({ ok: false, error: "O conteúdo não corresponde a um JPEG/PNG válido." });
    const imageBuffer = await fs.promises.readFile(req.file.path);
    const dimensions = imageDimensions(imageBuffer, isPng);
    if (!dimensions) return res.status(400).json({ ok: false, error: "Não consegui ler as dimensões da imagem enviada." });
    const ratio = dimensions.width / dimensions.height;
    if (dimensions.width < 2048 || dimensions.height < 1152 || Math.abs(ratio - (16 / 9)) > 0.01) {
      return res.status(400).json({ ok: false, error: `Imagem fora do padrão do YouTube: ${dimensions.width}×${dimensions.height}. Exigido: proporção 16:9 e pelo menos 2048×1152.` });
    }

    const auth = oauthClient();
    auth.setCredentials({ refresh_token: refreshToken });
    const youtube = google.youtube({ version: "v3", auth });
    const response = await youtube.channels.list({ part: ["brandingSettings"], mine: true });
    const channel = response.data.items?.[0];
    if (!channel) throw new Error("Canal não encontrado na conta autorizada.");
    const banner = await youtube.channelBanners.insert({
      media: { mimeType: isPng ? "image/png" : "image/jpeg", body: fs.createReadStream(req.file.path) }
    });
    if (!banner.data.url) throw new Error("YouTube não retornou a URL do banner.");
    const brandingSettings = channel.brandingSettings || {};
    brandingSettings.image = { ...(brandingSettings.image || {}), bannerExternalUrl: banner.data.url };
    await youtube.channels.update({ part: ["brandingSettings"], requestBody: { id: channel.id, brandingSettings } });
    res.json({ ok: true, message: "Banner atualizado no YouTube.", channelId: channel.id });
  } catch (err) {
    const apiError = err?.response?.data?.error;
    const apiMessage = apiError?.message || err.message || "Erro sem mensagem retornada.";
    const reasons = Array.isArray(apiError?.errors) ? apiError.errors.map((item) => item.reason).filter(Boolean) : [];
    const status = err?.response?.status || null;
    console.error("Banner upload failed:", JSON.stringify({ status, message: apiMessage, reasons, code: err.code || null }));
    const detail = `YouTube API${status ? " HTTP " + status : ""}: ${apiMessage}${reasons.length ? " (motivo: " + reasons.join(", ") + ")" : ""}`;
    res.status(502).json({ ok: false, error: detail });
  } finally {
    await fs.promises.unlink(req.file.path).catch(() => {});
  }
});

app.listen(process.env.PORT || 3000, () => console.log("ECOS YouTube Automation iniciado."));
