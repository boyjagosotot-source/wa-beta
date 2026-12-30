const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
const dbFile = path.join(dataDir, 'chat.json');
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
let db = fs.existsSync(dbFile) ? JSON.parse(fs.readFileSync(dbFile, 'utf8')) : { users: [], sessions: [], messages: [] };
let queue = Promise.resolve();
function save() { const tmp = dbFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db), { mode: 0o600 }); fs.renameSync(tmp, dbFile); }
function reply(res, code, body) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(body)); }
function hash(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function cleanUser(u) { return { id: u.id, username: u.username }; }
async function body(req) { let s = ''; for await (const chunk of req) { s += chunk; if (Buffer.byteLength(s) > 16384) throw new Error('Terlalu besar'); } return JSON.parse(s || '{}'); }
const attempts = new Map();
function limited(req) { const key = req.socket.remoteAddress; const now = Date.now(); let a = attempts.get(key) || []; a = a.filter(t => now - t < 60000); a.push(now); attempts.set(key, a); if (attempts.size > 5000) for (const [k,v] of attempts) if (now - v[v.length-1] >= 60000) attempts.delete(k); return a.length > 30; }
async function handle(req, res) {
 const url = new URL(req.url, 'http://localhost');
 if (req.method === 'GET' && url.pathname === '/health') return reply(res, 200, { ok: true });
 if (req.method === 'POST' && ['/register','/login'].includes(url.pathname)) {
  if (limited(req)) return reply(res, 429, { error: 'Terlalu banyak percobaan, coba lagi nanti.' });
  let b; try { b = await body(req); } catch { return reply(res, 400, { error: 'Permintaan tidak valid.' }); }
  const username = typeof b.username === 'string' ? b.username.trim() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username) || password.length < 8 || password.length > 128) return reply(res, 400, { error: 'Username 3–24 huruf, angka, atau garis bawah; kata sandi 8–128 karakter.' });
  if (url.pathname === '/register') {
   if (db.users.some(u => u.username.toLowerCase() === username.toLowerCase())) return reply(res, 409, { error: 'Username sudah digunakan.' });
   const salt = crypto.randomBytes(16).toString('hex'); const passwordHash = (await scrypt(password, salt, 64)).toString('hex');
   const user = { id: crypto.randomUUID(), username, salt, passwordHash }; db.users.push(user); save(); return reply(res, 201, { user: cleanUser(user) });
  }
  const user = db.users.find(u => u.username.toLowerCase() === username.toLowerCase());
  const derived = await scrypt(password, user ? user.salt : 'dummy-salt-for-login', 64);
  if (!user || !crypto.timingSafeEqual(derived, Buffer.from(user.passwordHash, 'hex'))) return reply(res, 401, { error: 'Username atau kata sandi salah.' });
  const token = crypto.randomBytes(32).toString('hex'); const now = Date.now(); db.sessions = db.sessions.filter(s => s.expires > now); db.sessions.push({ userId: user.id, tokenHash: hash(token), expires: now + 30*86400000 }); save(); return reply(res, 200, { token, user: cleanUser(user) });
 }
 const token = (req.headers.authorization || '').replace(/^Bearer /, '');
 const session = token && db.sessions.find(s => s.tokenHash === hash(token) && s.expires > Date.now());
 const user = session && db.users.find(u => u.id === session.userId);
 if (!user) return reply(res, 401, { error: 'Sesi berakhir, silakan masuk lagi.' });
 if (req.method === 'POST' && url.pathname === '/logout') { db.sessions = db.sessions.filter(s => s !== session); save(); return reply(res, 200, { ok: true }); }
 if (req.method === 'GET' && url.pathname === '/users') return reply(res, 200, { users: db.users.filter(u => u.id !== user.id).map(cleanUser) });
 const match = url.pathname.match(/^\/messages\/([a-f0-9-]{36})$/i);
 if (match) {
  const other = db.users.find(u => u.id === match[1]); if (!other || other.id === user.id) return reply(res, 404, { error: 'Pengguna tidak ditemukan.' });
  if (req.method === 'GET') { const messages = db.messages.filter(m => (m.from === user.id && m.to === other.id) || (m.from === other.id && m.to === user.id)).slice(-200); return reply(res, 200, { messages }); }
  if (req.method === 'POST') { let b; try { b = await body(req); } catch { return reply(res, 400, { error: 'Permintaan tidak valid.' }); } const text = typeof b.text === 'string' ? b.text.trim() : ''; if (!text || text.length > 2000) return reply(res, 400, { error: 'Pesan harus berisi 1–2000 karakter.' }); const message = { id: crypto.randomUUID(), from: user.id, to: other.id, text, createdAt: new Date().toISOString() }; db.messages.push(message); save(); return reply(res, 201, { message }); }
 }
 return reply(res, 404, { error: 'Rute tidak ditemukan.' });
}
const server = http.createServer((req,res) => { queue = queue.then(() => handle(req,res)).catch(err => { console.error('Request failed:', err.message); if (!res.headersSent) reply(res, 500, { error: 'Terjadi kesalahan server.' }); else res.end(); }); });
if (require.main === module) { const port = Number(process.env.PORT || 3000); server.listen(port, '0.0.0.0', () => console.log(`Boysz Chat server listening on ${port}`)); }
module.exports = server;
