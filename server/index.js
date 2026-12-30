import express from 'express';
import cors from 'cors';
import multer from 'multer';
import archiver from 'archiver';
import { WebSocketServer } from 'ws';
import http from 'http';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const WORKSPACES = path.join(DATA, 'workspaces');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const PROJECTS_FILE = path.join(DATA, 'projects.json');

await fsp.mkdir(WORKSPACES, { recursive: true });
await fsp.mkdir(DATA, { recursive: true });

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use('/api/preview', express.static(WORKSPACES));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/terminal' });

const sessions = new Map();

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}
function safeProjectId(id) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error('Invalid project id');
  return id;
}
function projectPath(id) {
  const safe = safeProjectId(id);
  return path.join(WORKSPACES, safe);
}
function safeInside(root, relative) {
  const resolved = path.resolve(root, relative);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) throw new Error('Path escapes project workspace');
  return resolved;
}

async function listProjects() {
  const state = readJson(PROJECTS_FILE, { projects: [] });
  return state.projects;
}
async function saveProjects(projects) {
  writeJson(PROJECTS_FILE, { projects });
}

app.get('/api/projects', async (_req, res) => {
  res.json(await listProjects());
});

app.post('/api/projects', async (req, res) => {
  try {
    const name = String(req.body.name || 'Untitled project').trim().slice(0, 100);
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const dir = projectPath(id);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.mkdir(path.join(dir, 'src'), { recursive: true });
    await fsp.writeFile(path.join(dir, 'README.md'), `# ${name}\n\nCreated in FAHEEM ABDULLAH.\n`);
    await fsp.writeFile(path.join(dir, 'index.html'), `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${name.replace(/[<>&"]/g, '')}</title>
  </head>
  <body>
    <main style="min-height:100vh;display:grid;place-items:center;font-family:system-ui;background:#111;color:#fff">
      <p>Project workspace ready.</p>
    </main>
  </body>
</html>
`);
    const project = { id, name, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), conversations: [] };
    const projects = await listProjects();
    projects.unshift(project);
    await saveProjects(projects);
    res.status(201).json(project);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.patch('/api/projects/:id', async (req, res) => {
  try {
    const id = safeProjectId(req.params.id);
    const projects = await listProjects();
    const project = projects.find((item) => item.id === id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (req.body.name) project.name = String(req.body.name).trim().slice(0, 100);
    project.updatedAt = new Date().toISOString();
    await saveProjects(projects);
    res.json(project);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/api/projects/:id', async (req, res) => {
  try {
    const id = safeProjectId(req.params.id);
    const projects = (await listProjects()).filter((item) => item.id !== id);
    await saveProjects(projects);
    await fsp.rm(projectPath(id), { recursive: true, force: true });
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

async function getTree(dir, relative = '') {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const items = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const rel = path.join(relative, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) items.push({ name: entry.name, path: rel, type: 'folder', children: await getTree(path.join(dir, entry.name), rel) });
    else {
      const stat = await fsp.stat(path.join(dir, entry.name));
      items.push({ name: entry.name, path: rel, type: 'file', size: stat.size });
    }
  }
  return items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1));
}

app.get('/api/projects/:id/files', async (req, res) => {
  try {
    const dir = projectPath(req.params.id);
    await fsp.mkdir(dir, { recursive: true });
    res.json(await getTree(dir));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/projects/:id/files/content', async (req, res) => {
  try {
    const file = safeInside(projectPath(req.params.id), String(req.query.path || ''));
    const stat = await fsp.stat(file);
    if (!stat.isFile()) return res.status(400).json({ error: 'Not a file' });
    if (stat.size > 2_000_000) return res.status(413).json({ error: 'File exceeds 2 MB limit' });
    res.json({ content: await fsp.readFile(file, 'utf8') });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.put('/api/projects/:id/files/content', async (req, res) => {
  try {
    const dir = projectPath(req.params.id);
    const file = safeInside(dir, String(req.body.path || ''));
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, String(req.body.content ?? ''), 'utf8');
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/projects/:id/files', async (req, res) => {
  try {
    const dir = projectPath(req.params.id);
    const file = safeInside(dir, String(req.body.path || ''));
    await fsp.mkdir(path.dirname(file), { recursive: true });
    if (req.body.type === 'folder') await fsp.mkdir(file, { recursive: true });
    else await fsp.writeFile(file, String(req.body.content ?? ''), { flag: 'wx' });
    res.status(201).json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.delete('/api/projects/:id/files', async (req, res) => {
  try {
    const dir = projectPath(req.params.id);
    const file = safeInside(dir, String(req.body.path || ''));
    await fsp.rm(file, { recursive: true, force: true });
    res.json({ ok: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/settings', (_req, res) => {
  const settings = readJson(SETTINGS_FILE, {});
  res.json({ provider: settings.provider || 'openai', model: settings.model || '', endpoint: settings.endpoint || '', hasApiKey: Boolean(settings.apiKey) });
});

app.put('/api/settings', (req, res) => {
  const current = readJson(SETTINGS_FILE, {});
  const settings = {
    provider: String(req.body.provider || current.provider || 'openai'),
    model: String(req.body.model || current.model || ''),
    endpoint: String(req.body.endpoint || current.endpoint || ''),
    apiKey: String(req.body.apiKey || current.apiKey || '')
  };
  writeJson(SETTINGS_FILE, settings);
  res.json({ provider: settings.provider, model: settings.model, endpoint: settings.endpoint, hasApiKey: Boolean(settings.apiKey) });
});

async function callOpenAICompatible(settings, messages) {
  const endpoint = settings.endpoint || 'https://api.openai.com/v1';
  const model = settings.model || 'gpt-4o-mini';
  const response = await fetch(`${endpoint.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey || ''}` },
    body: JSON.stringify({ model, messages, stream: false })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `Provider returned ${response.status}`);
  return data.choices?.[0]?.message?.content || '';
}

async function callGemini(settings, messages) {
  if (!settings.apiKey) throw new Error('Gemini API key is not configured.');
  const model = settings.model || 'gemini-2.0-flash';
  const endpoint = settings.endpoint || 'https://generativelanguage.googleapis.com/v1beta';
  const contents = messages.filter((m) => m.role !== 'system').map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }]
  }));
  const systemInstruction = messages.find((m) => m.role === 'system')?.content;
  const body = { contents };
  if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };
  const response = await fetch(`${endpoint.replace(/\/$/, '')}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `Provider returned ${response.status}`);
  return data.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') || '';
}

app.post('/api/projects/:id/chat', async (req, res) => {
  try {
    const id = safeProjectId(req.params.id);
    const projects = await listProjects();
    const project = projects.find((item) => item.id === id);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const settings = readJson(SETTINGS_FILE, {});
    if (!settings.apiKey) return res.status(400).json({ error: 'No AI provider API key configured. Open Settings to connect a provider.' });

    const dir = projectPath(id);
    const tree = await getTree(dir);
    const system = `You are the FAHEEM ABDULLAH autonomous coding agent. Analyze the project and return a concise implementation plan. To actually create or modify project files, include complete files using this exact format: \`\`\`file:relative/path.ext\n<complete file content>\n\`\`\`. Do not wrap a file in any other language fence. Use only paths inside the project. Existing project tree: ${JSON.stringify(tree)}. Never invent command results or URLs.`;
    const conversation = project.conversations || [];
    const messages = [
      { role: 'system', content: system },
      ...conversation.slice(-20).flatMap((m) => [{ role: m.role === 'agent' ? 'assistant' : 'user', content: m.content }]),
      { role: 'user', content: String(req.body.message || '') }
    ];
    let answer;
    if (settings.provider === 'gemini') answer = await callGemini(settings, messages);
    else answer = await callOpenAICompatible(settings, messages);
    const fileBlocks = [...answer.matchAll(/```file:([^\n]+)\n([\s\S]*?)```/g)];
    const appliedFiles = [];
    for (const match of fileBlocks) {
      const relative = match[1].trim();
      const target = safeInside(dir, relative);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, match[2], 'utf8');
      appliedFiles.push(relative);
    }
    if (appliedFiles.length) {
      answer += `\n\n**Applied files:** ${appliedFiles.map((file) => `\`${file}\``).join(', ')}`;
    }
    project.conversations = [...conversation, { role: 'user', content: String(req.body.message || ''), at: new Date().toISOString() }, { role: 'agent', content: answer, at: new Date().toISOString() }];
    project.updatedAt = new Date().toISOString();
    await saveProjects(projects);
    res.json({ content: answer });
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

app.post('/api/projects/:id/command', (req, res) => {
  const raw = String(req.body.command || '').trim();
  if (!raw) return res.status(400).json({ error: 'Command is required' });
  const dangerous = /(^|[;&|]\s*)(rm\s+-rf|mkfs|shutdown|reboot|dd\s|sudo)\b/i.test(raw);
  if (dangerous) return res.status(403).json({ error: 'Destructive command blocked. Approval is required.' });
  const dir = projectPath(req.params.id);
  const child = spawn(raw, { cwd: dir, shell: true, env: { ...process.env, CI: '1' }, timeout: 120_000 });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  child.on('close', (code) => res.json({ code, output }));
  child.on('error', (error) => res.status(400).json({ error: error.message }));
});

app.post('/api/projects/:id/import', multer({ storage: multer.memoryStorage(), limits: { fileSize: 25_000_000 } }).single('archive'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Upload an archive' });
  res.status(501).json({ error: 'Archive import is not available in this runtime. Filesystem import infrastructure is required.' });
});

app.get('/api/projects/:id/export', async (req, res) => {
  try {
    const dir = projectPath(req.params.id);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}.zip"`);
    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('error', (error) => res.destroy(error));
    archive.pipe(res);
    archive.directory(dir, false);
    await archive.finalize();
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get('/api/preview/*splat', (req, res) => {
  const rest = req.params.splat?.[0] || '';
  const parts = rest.split('/');
  const id = parts.shift();
  if (!id) return res.status(404).send('Preview not found');
  const dir = projectPath(id);
  const relative = parts.join('/') || 'index.html';
  const target = safeInside(dir, relative);
  res.sendFile(target, (error) => {
    if (error) res.status(404).send('Preview file not found');
  });
});

wss.on('connection', (socket) => {
  socket.on('message', (raw) => {
    try {
      const message = JSON.parse(raw.toString());
      if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong' }));
    } catch {
      socket.send(JSON.stringify({ type: 'error', message: 'Invalid WebSocket message' }));
    }
  });
});

const DIST = path.join(ROOT, 'dist');
app.use(express.static(DIST, { fallthrough: true }));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/preview/')) return next();
  res.sendFile(path.join(DIST, 'index.html'), (error) => {
    if (error) next(error);
  });
});

const PORT = Number(process.env.PORT || 3001);
server.listen(PORT, '0.0.0.0', () => console.log(`FAHEEM ABDULLAH backend listening on ${PORT}`));
