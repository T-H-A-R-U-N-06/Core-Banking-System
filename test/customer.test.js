import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './support/database.js';
import { migrate } from '../src/migrate.js';
import { seedDemo } from '../src/demo.js';
import { createApp } from '../src/app.js';
import { fixtures } from './support/fixtures.js';

test('customer API end-to-end against isolated PostgreSQL',async t=>{
  const {db,close}=await testDatabase();t.after(close);
  // Reproduce the user's already-applied original migration, then upgrade it.
  await db.query(await readFile(new URL('../database/migrations/001_create_core_tables.sql',import.meta.url),'utf8'));
  await migrate(db);await migrate(db);
  assert.equal((await db.query('SELECT * FROM schema_migrations')).rowCount,6);
  const password=' Demo-test-password! ';
  if(process.env.TEST_DATABASE_URL){await seedDemo(db,password);await assert.rejects(seedDemo(db,password),/empty database/);}
  else {await assert.rejects(seedDemo(db,password),/ending _demo or _test/);await fixtures(db,password);}
  const server=createApp(db).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const base=`http://127.0.0.1:${server.address().port}`;
  async function call(path,{method='GET',body,cookie,key,headers={}}={}){
    const response=await fetch(base+'/api'+path,{method,headers:{'Content-Type':'application/json','X-Requested-With':'bank-client',...(cookie?{Cookie:cookie}:{}),...(key?{'Idempotency-Key':key}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
    return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0],headers:response.headers};
  }
  async function login(email){const r=await call('/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200,JSON.stringify(r.data));assert.match(r.headers.get('set-cookie'),/HttpOnly/);assert.match(r.headers.get('set-cookie'),/SameSite=Strict/);return r.cookie;}
  const arun=await login('arun@example.test'),priya=await login('priya@example.test'),dev=await login('dev@example.test');
  await t.test('authentication and CSRF protection',async()=>{
    assert.equal((await call('/me')).status,401);
    assert.equal((await call('/auth/login',{method:'POST',body:{email:'arun@example.test',password:'incorrect'}})).status,401);
    assert.equal((await call('/accounts',{method:'POST',cookie:arun,body:{account_type:'SAVINGS'},headers:{Origin:'https://untrusted.test'}})).status,403);
    assert.equal((await call('/accounts',{method:'POST',cookie:arun,body:{account_type:'SAVINGS'},headers:{'X-Requested-With':''}})).status,403);
  });
  const a=(await call('/accounts',{cookie:arun})).data.accounts[0];
  const d=(await call('/accounts',{cookie:dev})).data.accounts[0];
  await t.test('ownership and read-only joint membership',async()=>{
    assert.equal((await call('/accounts',{cookie:arun})).data.accounts.length,1);
    const joint=(await call('/accounts',{cookie:priya})).data.accounts.find(x=>x.account_id===a.account_id);
    assert.equal(joint.holder_type,'JOINT');assert.equal(joint.can_transfer,false);
    assert.equal((await call(`/accounts/${d.account_id}/transactions`,{cookie:arun})).status,404);
  });
  const transfer={source_account_id:a.account_id,destination_account_number:d.account_number,amount:'100.25',description:'Integration transfer'};
  const send=(body=transfer,cookie=arun,key=randomUUID())=>call('/transfers',{method:'POST',cookie,body,key});
  await t.test('atomic transfer, balanced ledger, replay and key conflict',async()=>{
    const key=randomUUID(),first=await send(transfer,arun,key);assert.equal(first.status,201,JSON.stringify(first.data));
    const retry=await send(transfer,arun,key);assert.equal(retry.status,200);assert.equal(retry.data.transaction_id,first.data.transaction_id);
    assert.equal((await send({...transfer,amount:'101'},arun,key)).status,409);
    const rows=(await db.query('SELECT account_number,current_balance FROM accounts WHERE NOT system_account ORDER BY account_id')).rows;
    assert.equal(rows[0].current_balance,'9899.7500');assert.equal(rows[2].current_balance,'2100.2500');
    const ledger=await db.query("SELECT count(*)::int AS n,sum(CASE WHEN entry_type='CREDIT' THEN amount ELSE -amount END)::text AS net FROM transaction_entries");
    assert.equal(ledger.rows[0].n,2);assert.equal(Number(ledger.rows[0].net),0);
    assert.equal((await call(`/accounts/${a.account_id}/transactions`,{cookie:arun})).data.transactions[0].entry_type,'DEBIT');
  });
  await t.test('unauthorized, insufficient, invalid and frozen transfers change nothing',async()=>{
    const before=(await db.query('SELECT current_balance FROM accounts WHERE NOT system_account ORDER BY account_id')).rows;
    assert.equal((await send(transfer,priya)).status,403);assert.equal((await send(transfer,dev)).status,403);
    assert.equal((await send({...transfer,amount:'999999'})).status,409);
    assert.equal((await send({...transfer,amount:'-1'})).status,400);
    assert.equal((await send({...transfer,destination_account_number:a.account_number})).status,400);
    await db.query("UPDATE accounts SET status='FROZEN' WHERE account_id=$1",[d.account_id]);
    assert.equal((await send()).status,409);
    await db.query("UPDATE accounts SET status='ACTIVE' WHERE account_id=$1",[d.account_id]);
    assert.deepEqual((await db.query('SELECT current_balance FROM accounts WHERE NOT system_account ORDER BY account_id')).rows,before);
  });
  await t.test('registration and profile cannot self-approve or promote roles',async()=>{
    const body={email:'new@example.test',phone:'9123456789',password,first_name:'New',last_name:'Customer',date_of_birth:'2001-02-03',address:'A fictional test address',role:'ADMIN',kyc_status:'VERIFIED'};
    assert.equal((await call('/auth/register',{method:'POST',body})).status,201);
    assert.equal((await call('/auth/register',{method:'POST',body})).status,409);
    const cookie=await login(body.email),me=(await call('/me',{cookie})).data;
    assert.equal(me.kyc_status,'PENDING');
    assert.equal((await call('/me',{method:'PATCH',cookie,body:{phone:body.phone,address:'Another test address',kyc_status:'VERIFIED'}})).status,400);
    assert.equal((await call('/me',{method:'PATCH',cookie,body:{phone:body.phone}})).status,200);
    assert.equal((await call('/me',{cookie})).data.kyc_status,'PENDING');
    const role=await db.query('SELECT role_name FROM users JOIN roles USING(role_id) WHERE email=$1',[body.email]);assert.equal(role.rows[0].role_name,'CUSTOMER');
  });
  await t.test('failure after debiting rolls back balances, transfer and ledger',async()=>{
    const before=(await db.query('SELECT current_balance FROM accounts WHERE NOT system_account ORDER BY account_id')).rows;
    const count=(await db.query('SELECT count(*)::int AS n FROM transactions')).rows[0].n;
    await db.query('ALTER TABLE transaction_entries ADD CONSTRAINT test_reject_amount CHECK (amount <> 12.34)');
    try{assert.equal((await send({...transfer,amount:'12.34'})).status,500);}
    finally{await db.query('ALTER TABLE transaction_entries DROP CONSTRAINT test_reject_amount');}
    assert.deepEqual((await db.query('SELECT current_balance FROM accounts WHERE NOT system_account ORDER BY account_id')).rows,before);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM transactions')).rows[0].n,count);
  });
  await t.test('pending KYC cannot transfer, even with holder permission',async()=>{
    await db.query("UPDATE customers SET kyc_status='PENDING' WHERE customer_number='DEMO001'");
    try{assert.equal((await send()).status,403);}
    finally{await db.query("UPDATE customers SET kyc_status='VERIFIED' WHERE customer_number='DEMO001'");}
  });
  await t.test('pending account and joint invitation require recipient consent',async()=>{
    const created=await call('/accounts',{method:'POST',cookie:arun,body:{account_type:'SAVINGS',status:'ACTIVE',current_balance:'9999'}});
    assert.equal(created.status,201);const pending=created.data.account;
    assert.equal(pending.status,'PENDING');assert.equal(pending.current_balance,'0.0000');
    assert.equal((await call(`/accounts/${pending.account_id}/invitations`,{method:'POST',cookie:arun,body:{customer_number:'DEMO003'}})).status,201);
    const invitation=(await call('/invitations',{cookie:dev})).data.invitations[0];
    assert.equal((await call(`/invitations/${invitation.invitation_id}/respond`,{method:'POST',cookie:priya,body:{decision:'ACCEPTED'}})).status,404);
    assert.equal((await call(`/invitations/${invitation.invitation_id}/respond`,{method:'POST',cookie:dev,body:{decision:'ACCEPTED'}})).status,200);
    const joint=(await call('/accounts',{cookie:dev})).data.accounts.find(x=>x.account_id===pending.account_id);
    assert.equal(joint.holder_type,'JOINT');assert.equal(joint.can_transfer,false);
    assert.equal((await call(`/invitations/${invitation.invitation_id}/respond`,{method:'POST',cookie:dev,body:{decision:'DECLINED'}})).status,409);
  });
  await t.test('parallel requests cannot overdraw the same source',async()=>{
    const results=await Promise.all([send({...transfer,amount:'6000'}),send({...transfer,amount:'6000'})]);
    assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
    assert.equal((await db.query('SELECT current_balance FROM accounts WHERE account_id=$1',[a.account_id])).rows[0].current_balance,'3899.7500');
  });
  await t.test('logout invalidates the server-side session',async()=>{
    assert.equal((await call('/auth/logout',{method:'POST',cookie:arun,body:{}})).status,200);
    assert.equal((await call('/me',{cookie:arun})).status,401);
  });
});
