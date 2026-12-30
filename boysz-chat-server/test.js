const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'boysz-chat-test-'));
const server = require('./server');
test('akun, pesan pribadi, sesi, dan data persisten', async () => {
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 const base = `http://127.0.0.1:${server.address().port}`;
 async function call(route, method='GET', body, token) { const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})}); return { status:r.status, data:await r.json() }; }
 try {
  for (const username of ['alice','bobby','charlie']) assert.equal((await call('/register','POST',{username,password:'password123'})).status,201);
  assert.equal((await call('/register','POST',{username:'ALICE',password:'password123'})).status,409);
  assert.equal((await call('/login','POST',{username:'alice',password:'wrongpass'})).status,401);
  const a=(await call('/login','POST',{username:'alice',password:'password123'})).data;
  const b=(await call('/login','POST',{username:'bobby',password:'password123'})).data;
  const c=(await call('/login','POST',{username:'charlie',password:'password123'})).data;
  assert.equal((await call('/users')).status,401);
  assert.equal((await call('/messages/'+b.user.id,'POST',{text:'Halo!'},a.token)).status,201);
  assert.equal((await call('/messages/'+a.user.id,'GET',null,b.token)).data.messages[0].text,'Halo!');
  assert.equal((await call('/messages/'+b.user.id,'GET',null,c.token)).data.messages.length,0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR,'chat.json'))).messages.length,1);
  assert.equal((await call('/logout','POST',null,a.token)).status,200);
  assert.equal((await call('/users','GET',null,a.token)).status,401);
 } finally { await new Promise(resolve=>server.close(resolve)); fs.rmSync(process.env.DATA_DIR,{recursive:true,force:true}); }
});
