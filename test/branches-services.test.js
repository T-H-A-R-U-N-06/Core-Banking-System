import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './support/database.js';
import { migrate } from '../src/migrate.js';
import { createApp } from '../src/app.js';
import { createStaff } from '../src/staffApi.js';
import { hashPassword } from '../src/security.js';

test('branches, service requests and loan lifecycle',async t=>{
 const {db,close}=await testDatabase();t.after(close);await migrate(db);await migrate(db);
 const password='Branch-test-password!';const hash=await hashPassword(password);
 await createStaff(db,{role:'ADMIN',email:'admin@example.test',first_name:'Admin',last_name:'Test',password,mustChange:false});
 const north=(await db.query("INSERT INTO branches(branch_code,branch_name,address) VALUES('NORTH','North Branch','Fictional north address') RETURNING branch_id")).rows[0].branch_id;
 for(const [role,branch,email]of [['EMPLOYEE','1','employee@example.test'],['MANAGER','1','manager@example.test'],['EMPLOYEE',north,'north-employee@example.test'],['MANAGER',north,'north-manager@example.test']])await createStaff(db,{role,email,first_name:'Staff',last_name:'Test',password,mustChange:false,branch_id:branch});
 async function customer(email,num,branch){const u=(await db.query("INSERT INTO users(role_id,email,password_hash) SELECT role_id,$1,$2 FROM roles WHERE role_name='CUSTOMER' RETURNING user_id",[email,hash])).rows[0];const c=(await db.query("INSERT INTO customers(user_id,customer_number,first_name,last_name,date_of_birth,address,kyc_status,branch_id) VALUES($1,$2,'Fictional','Test','2000-01-01','Old fictional address','VERIFIED',$3) RETURNING customer_id",[u.user_id,num,branch])).rows[0];const a=(await db.query("INSERT INTO accounts(account_number,account_type,status,current_balance,available_balance,branch_id) VALUES($1,'SAVINGS','ACTIVE',10000,10000,$2) RETURNING *",['AC-'+num,branch])).rows[0];await db.query("INSERT INTO account_holders(account_id,customer_id,holder_type,can_transfer,membership_approved) VALUES($1,$2,'PRIMARY',TRUE,TRUE)",[a.account_id,c.customer_id]);return {...c,user_id:u.user_id,account:a};}
 const one=await customer('one@example.test','MAIN-CUSTOMER','1'),two=await customer('two@example.test','NORTH-CUSTOMER',north);
 const server=createApp(db).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;
 const cookies={};async function call(who,role,path,body,method=body===undefined?'GET':'POST',key){const r=await fetch(base+'/api'+(role==='customer'?'':'/'+role)+path,{method,headers:{'Content-Type':'application/json','X-Requested-With':'bank-client',Cookie:cookies[who]||'',...(key?{'Idempotency-Key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});if(r.headers.get('set-cookie'))cookies[who]=r.headers.get('set-cookie').split(';')[0];return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text()};}
 const ok=async(who,role,path,body,status=200,method)=>{const r=await call(who,role,path,body,method);assert.equal(r.status,status,JSON.stringify(r));return r.data;};
 for(const [who,role,email]of [['admin','admin','admin@example.test'],['e','employee','employee@example.test'],['m','manager','manager@example.test'],['ne','employee','north-employee@example.test'],['nm','manager','north-manager@example.test'],['one','customer','one@example.test'],['two','customer','two@example.test']])await ok(who,role,'/auth/login',{email,password});
 const recommend=(request,who='e')=>ok(who,'employee',`/requests/${request}/review`,{action:'RECOMMENDED',reason:'Reviewed fictional application'});
 const decide=(request,extra={},who='m')=>ok(who,'manager',`/requests/${request}/decide`,{decision:'APPROVED',reason:'Approved fictional application',...extra});
 await t.test('staff branch restrictions cover lists, details, writes, reports and assignments',async()=>{
  assert.equal((await ok('e','employee','/customers')).customers.length,1);assert.equal((await ok('ne','employee','/accounts')).accounts.length,1);
  assert.equal((await call('e','employee','/customers/'+two.customer_id)).status,404);
  assert.equal((await call('m','manager','/accounts/'+two.account.account_id+'/status',{status:'FROZEN',reason:'Not allowed in other branch'})).status,404);
  assert.equal((await call('e','employee','/cash',{kind:'DEPOSIT',account_number:two.account.account_number,customer_number:'NORTH-CUSTOMER',amount:'10',receipt:'Wrong branch cash'})).status,404);
  const r=(await ok('two','customer','/accounts',{account_type:'CURRENT',branch_id:north},201)).account;
  const pending=(await ok('two','customer','/requests')).requests.find(w=>w.account_id===r.account_id);
  assert.equal((await call('m','manager',`/requests/${pending.request_id}/decide`,{decision:'APPROVED',reason:'Other branch not authorized'})).status,404);
  const mainEmployee=(await ok('m','manager','/employees')).employees[0];assert.equal((await call('nm','manager','/assign',{type:'REQUEST',id:pending.request_id,employee_id:mainEmployee.user_id})).status,400);
  assert.ok(!(await ok('e','employee','/requests')).requests.some(w=>w.branch_id===north));await recommend(pending.request_id,'ne');await decide(pending.request_id,{},'nm');
 });
 await t.test('same-bank beneficiaries and transfers work between branches',async()=>{
  await ok('one','customer','/beneficiaries',{account_number:two.account.account_number,nickname:'North friend'},201);assert.equal((await ok('one','customer','/beneficiaries')).beneficiaries[0].branch_name,'North Branch');
  const result=await call('one','customer','/transfers',{source_account_id:one.account.account_id,destination_account_number:two.account.account_number,amount:'50',description:'Across branches'},'POST',randomUUID());assert.equal(result.status,201);
  assert.ok((await ok('nm','manager','/reports')).transactions.some(x=>x.transaction_id===result.data.transaction_id));
  assert.equal((await call('one','customer','/beneficiaries',{account_number:'OTHER-BANK-123',nickname:'Unsupported'})).status,400);
 });
 let card;
 await t.test('card issuance is reviewed; owner blocks immediately and cannot unblock',async()=>{
  const w=(await ok('one','customer','/services/card',{account_id:one.account.account_id},201)).request;await recommend(w.request_id);await decide(w.request_id);card=(await ok('one','customer','/cards')).cards[0];assert.match(card.card_reference,/DEMO-CARD-/);
  assert.equal((await call('two','customer',`/cards/${card.card_id}/block`,{reason:'Not my card'})).status,404);assert.equal((await call('ne','employee',`/cards/${card.card_id}/block`,{reason:'Wrong branch protective action'})).status,404);
  await ok('one','customer',`/cards/${card.card_id}/block`,{reason:'Fictional lost card'});await ok('one','customer',`/cards/${card.card_id}/block`,{reason:'Duplicate safe retry'});
  assert.equal((await ok('one','customer','/cards')).cards[0].status,'BLOCKED');assert.equal((await ok('one','customer','/services')).requests.filter(w=>w.kind==='CARD_BLOCK').length,1);
  assert.equal((await call('one','customer',`/cards/${card.card_id}/unblock`,{})).status,404);
 });
 await t.test('address-change proof is reviewed and applied only on manager approval',async()=>{
  assert.equal((await call('one','customer','/me',{phone:'9999999911',address:'Bypass address approval'},'PATCH')).status,400);
  const proof={filename:'new-address.pdf',data:Buffer.from('%PDF-1.4\nFictional new address').toString('base64')};
  const w=(await ok('one','customer','/services/address',{address:'New approved fictional address',...proof},201)).request;
  assert.equal((await ok('one','customer','/me')).address,'Old fictional address');assert.equal((await call('e','employee',`/requests/${w.request_id}/review`,{action:'RECOMMENDED',reason:'Missing evidence review'})).status,409);
  assert.equal((await call('ne','employee',`/services/${w.request_id}/document-review`,{status:'REVIEWED',reason:'Wrong branch evidence review'})).status,404);
  await ok('e','employee',`/services/${w.request_id}/document-review`,{status:'REVIEWED',reason:'Fictional proof matches new address'});await recommend(w.request_id);await decide(w.request_id);
  const profile=await ok('one','customer','/me');assert.equal(profile.address,'New approved fictional address');assert.equal(profile.kyc_status,'VERIFIED');
  const rejected=(await ok('one','customer','/services/address',{address:'Rejected fictional address',...proof},201)).request;await ok('e','employee',`/services/${rejected.request_id}/document-review`,{status:'REVIEWED',reason:'Fictional evidence checked'});await recommend(rejected.request_id);await decide(rejected.request_id,{decision:'REJECTED'});assert.equal((await ok('one','customer','/me')).address,profile.address);
 });
 let loan;
 await t.test('loan application captures type/amount and keeps funds unchanged before disbursement',async()=>{
  const before=(await ok('one','customer','/accounts')).accounts[0].current_balance;
  loan=(await ok('one','customer','/loans',{account_id:one.account.account_id,loan_type:'EDUCATION',amount:'1200'},201)).loan;
  assert.equal((await call('one','customer','/loans',{account_id:one.account.account_id,loan_type:'PERSONAL',amount:'1200'})).status,409);
  assert.equal((await call('nm','manager','/loans/'+loan.loan_id)).status,404);
  assert.equal((await call('two','customer','/loans/'+loan.loan_id)).status,404);
  await recommend(loan.request_id);assert.equal((await call('m','manager',`/requests/${loan.request_id}/decide`,{decision:'APPROVED',annual_rate:'99',term_months:12,reason:'Invalid interest rate terms'})).status,400);
  await decide(loan.request_id,{annual_rate:'12',term_months:3});assert.equal((await ok('one','customer','/accounts')).accounts[0].current_balance,before);
  assert.equal((await call('m','manager',`/loans/${loan.loan_id}/disburse`,{reason:'Cannot disburse before acceptance'})).status,409);
  const offer=await ok('one','customer','/loans/'+loan.loan_id);assert.equal(offer.loan.status,'APPROVED');assert.equal(offer.illustration.schedule.length,3);await ok('one','customer',`/loans/${loan.loan_id}/accept`,{accept_terms:true});
 });
 await t.test('disbursement posts once, generates monthly EMIs, and blocks linked account closure',async()=>{
  const before=(await ok('one','customer','/accounts')).accounts[0].current_balance;
  await ok('m','manager',`/loans/${loan.loan_id}/disburse`,{reason:'Customer accepted approved terms'});assert.equal((await call('m','manager',`/loans/${loan.loan_id}/disburse`,{reason:'Duplicate disbursement attempt'})).status,409);
  const data=await ok('one','customer','/loans/'+loan.loan_id);assert.equal(data.loan.status,'ACTIVE');assert.equal(data.installments.length,3);assert.equal(Number((await ok('one','customer','/accounts')).accounts[0].current_balance),Number(before)+1200);
  assert.equal((await call('one','customer',`/accounts/${one.account.account_id}/invitations`,{customer_number:'NORTH-CUSTOMER'})).status,409);
  // Force only a zero test fixture balance to isolate the open-loan closure guard.
  const saved=(await db.query('SELECT current_balance FROM accounts WHERE account_id=$1',[one.account.account_id])).rows[0].current_balance;await db.query('UPDATE accounts SET current_balance=0,available_balance=0 WHERE account_id=$1',[one.account.account_id]);
  const closure=(await ok('one','customer',`/accounts/${one.account.account_id}/closure-consent`,{},201)).request;await recommend(closure.request_id);assert.equal((await call('m','manager',`/requests/${closure.request_id}/decide`,{decision:'APPROVED',reason:'Open loan must prevent closure'})).status,409);await decide(closure.request_id,{decision:'REJECTED'});await db.query('UPDATE accounts SET current_balance=$1,available_balance=$1 WHERE account_id=$2',[saved,one.account.account_id]);
 });
 await t.test('EMIs are ordered, atomic, ownership checked and replay safe; final payment closes loan',async()=>{
  const rows=(await ok('one','customer','/loans/'+loan.loan_id)).installments;
  assert.equal((await call('one','customer',`/loans/${loan.loan_id}/repay`,{installment_id:rows[1].installment_id})).status,409);
  assert.equal((await call('two','customer',`/loans/${loan.loan_id}/repay`,{installment_id:rows[0].installment_id})).status,404);
  const savedBalance=(await db.query('SELECT current_balance FROM accounts WHERE account_id=$1',[one.account.account_id])).rows[0].current_balance;await db.query('UPDATE accounts SET current_balance=0,available_balance=0 WHERE account_id=$1',[one.account.account_id]);assert.equal((await call('one','customer',`/loans/${loan.loan_id}/repay`,{installment_id:rows[0].installment_id})).status,409);assert.equal((await ok('one','customer','/loans/'+loan.loan_id)).installments[0].status,'UNPAID');await db.query('UPDATE accounts SET current_balance=$1,available_balance=$1 WHERE account_id=$2',[savedBalance,one.account.account_id]);
  const first=await ok('one','customer',`/loans/${loan.loan_id}/repay`,{installment_id:rows[0].installment_id});const balance=(await ok('one','customer','/accounts')).accounts[0].current_balance;
  const repeat=await ok('one','customer',`/loans/${loan.loan_id}/repay`,{installment_id:rows[0].installment_id});assert.equal(repeat.transaction_id,first.transaction_id);assert.equal(repeat.replayed,true);assert.equal((await ok('one','customer','/accounts')).accounts[0].current_balance,balance);
  await db.query('ALTER TABLE transaction_entries ADD CONSTRAINT fail_emi CHECK(amount <> '+rows[1].amount+') NOT VALID');try{assert.equal((await call('one','customer',`/loans/${loan.loan_id}/repay`,{installment_id:rows[1].installment_id})).status,500);}finally{await db.query('ALTER TABLE transaction_entries DROP CONSTRAINT fail_emi');}
  assert.equal((await ok('one','customer','/accounts')).accounts[0].current_balance,balance);assert.equal((await ok('one','customer','/loans/'+loan.loan_id)).installments[1].status,'UNPAID');
  for(const i of rows.slice(1))await ok('one','customer',`/loans/${loan.loan_id}/repay`,{installment_id:i.installment_id});const end=await ok('one','customer','/loans/'+loan.loan_id);assert.equal(end.loan.status,'CLOSED');assert.equal(end.loan.outstanding_principal,'0.00');assert.ok(end.installments.every(i=>i.status==='PAID'));
  assert.equal(Number((await db.query("SELECT sum(CASE WHEN entry_type='CREDIT' THEN amount ELSE -amount END)::text AS net FROM transaction_entries")).rows[0].net),0);
 });
 await t.test('admin branch management, staff reassignment and session revocation',async()=>{
  await ok('admin','admin','/branches',{branch_code:'EAST',branch_name:'East Branch',address:'Fictional east address'},201);const east=(await ok('admin','admin','/branches')).branches.find(b=>b.branch_code==='EAST');const employee=(await ok('admin','admin','/users')).users.find(u=>u.email==='north-employee@example.test');await ok('admin','admin',`/users/${employee.user_id}/branch`,{branch_id:east.branch_id,reason:'Move staff to new branch'});assert.equal((await call('ne','employee','/me')).status,401);
  assert.equal((await call('admin','admin','/branches/1',{branch_name:'Main Branch',address:'Main fictional address',status:'INACTIVE',reason:'Cannot deactivate occupied branch'},'PATCH')).status,409);
  const all=(await ok('admin','admin','/loans')).loans;assert.ok(all.length);assert.ok((await ok('m','manager','/audit')).events.every(e=>e.branch_id==='1'));
 });
});
