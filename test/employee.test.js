import test from 'node:test';
import assert from 'node:assert/strict';
import { testDatabase } from './support/database.js';
import { migrate } from '../src/migrate.js';
import { createApp } from '../src/app.js';
import { createStaff } from '../src/staffApi.js';
import { randomUUID } from 'node:crypto';

test('four portals: document review, approvals, cash, permissions and administration',async t=>{
 const {db,close}=await testDatabase();t.after(close);await migrate(db);
 const password='Testing-four-portals!';
 for(const role of ['ADMIN','EMPLOYEE','MANAGER'])await createStaff(db,{role,email:role.toLowerCase()+'@example.test',first_name:role,last_name:'Test',password,mustChange:role==='ADMIN'});
 const server=createApp(db).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;
 const cookies={};async function call(role,path,body,method=body===undefined?'GET':'POST',key){const r=await fetch(base+'/api'+(role==='customer'?'':'/'+role)+path,{method,headers:{'Content-Type':'application/json','X-Requested-With':'bank-client',Cookie:cookies[role]||'',...(key?{'Idempotency-Key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});if(r.headers.get('set-cookie'))cookies[role]=r.headers.get('set-cookie').split(';')[0];return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text()};}
 const ok=async(role,path,body,status=200,method)=>{const r=await call(role,path,body,method);assert.equal(r.status,status,JSON.stringify(r));return r.data;};
 const login=async role=>ok(role,'/auth/login',{email:role+'@example.test',password});
 await login('admin');await login('employee');await login('manager');
 await t.test('temporary staff password blocks work until changed',async()=>{assert.equal((await call('admin','/users')).status,403);await ok('admin','/auth/password',{current_password:password,new_password:password+'New'});assert.ok((await ok('admin','/users')).users.length);});
 let cid,cn,customerCookie,otherCookie,otherId,otherNumber,a,b;
 const register=async(email,phone)=>{cookies.customer='';const d=await ok('customer','/auth/register',{email,phone,password,first_name:'Fictional',last_name:'Customer',address:'A fictional address',date_of_birth:'2000-01-01'},201);await ok('customer','/auth/login',{email,password});return d;};
 await register('one@example.test','9990000011');customerCookie=cookies.customer;let me=await ok('customer','/me');cid=me.customer_id;cn=me.customer_number;
 await t.test('documents are mandatory and private, file types validated',async()=>{
  assert.equal((await call('customer','/kyc/submit',{})).status,409);
  assert.equal((await call('customer','/kyc/documents',{kind:'IDENTITY',filename:'bad.html',data:Buffer.from('<html>bad file</html>').toString('base64')})).status,400);
  for(const kind of ['IDENTITY','ADDRESS'])await ok('customer','/kyc/documents',{kind,filename:'sample.pdf',data:Buffer.from('%PDF-1.4\nFictional test evidence').toString('base64')},201);
  const docs=(await ok('customer','/kyc')).documents;assert.equal(docs.length,2);const file=await call('customer','/documents/'+docs[0].document_id);assert.equal(file.status,200);assert.match(file.data,/^%PDF-/);const own=cookies.customer;cookies.customer='';assert.equal((await call('customer','/documents/'+docs[0].document_id)).status,401);cookies.customer=own;
 });
 async function kycReview(){const submission=await ok('customer','/kyc/submit',{},201);const rid=submission.request.request_id;assert.equal((await call('manager',`/requests/${rid}/decide`,{decision:'APPROVED',reason:'Reviewed all documents'})).status,409);assert.equal((await call('employee',`/requests/${rid}/review`,{action:'RECOMMENDED',reason:'Reviewed all documents'})).status,409);
  for(const d of (await ok('customer','/kyc')).documents)await ok('employee',`/documents/${d.document_id}/review`,{status:'REVIEWED',reason:'Fictional evidence checked'});
  await ok('employee',`/requests/${rid}/review`,{action:'RECOMMENDED',reason:'Evidence matches profile'});await ok('manager',`/requests/${rid}/decide`,{decision:'APPROVED',reason:'Evidence and review checked'});return rid;
 }
 await t.test('KYC employee recommendation precedes manager approval',async()=>{await kycReview();assert.equal((await ok('customer','/me')).kyc_status,'VERIFIED');});
 async function reviewAndApprove(w){await ok('employee',`/requests/${w.request_id}/review`,{action:'RECOMMENDED',reason:'Reviewed request and authority'});await ok('manager',`/requests/${w.request_id}/decide`,{decision:'APPROVED',reason:'Approved after employee review'});}
 await t.test('customer and employee cannot invoke manager approvals',async()=>{
  a=(await ok('customer','/accounts',{account_type:'SAVINGS'},201)).account;const w=(await ok('customer','/requests')).requests.find(x=>x.kind==='ACCOUNT');assert.equal((await call('employee',`/requests/${w.request_id}/decide`,{decision:'APPROVED',reason:'Trying to bypass manager'})).status,404);const manager=cookies.manager;cookies.manager=customerCookie;assert.equal((await call('manager','/requests')).status,401);cookies.manager=manager;await reviewAndApprove(w);assert.equal((await ok('customer','/accounts')).accounts[0].status,'ACTIVE');
 });
 await t.test('cash funding posts balanced ledger only once after manager approval',async()=>{
  const w=(await ok('employee','/cash',{kind:'DEPOSIT',account_number:a.account_number,customer_number:cn,amount:'5000',receipt:'TEST RECEIPT 001'},201)).request;
  assert.equal((await call('employee','/cash',{kind:'DEPOSIT',account_number:a.account_number,customer_number:cn,amount:'5000',receipt:'TEST RECEIPT 001'})).status,409);
  assert.equal((await ok('customer','/accounts')).accounts[0].current_balance,'0.0000');await ok('manager',`/requests/${w.request_id}/decide`,{decision:'APPROVED',reason:'Fictional receipt confirmed'});assert.equal((await ok('customer','/accounts')).accounts[0].current_balance,'5000.0000');assert.equal((await call('manager',`/requests/${w.request_id}/decide`,{decision:'APPROVED',reason:'Accidental duplicate decision'})).status,409);
  const net=(await db.query("SELECT sum(CASE WHEN entry_type='CREDIT' THEN amount ELSE -amount END)::text AS net FROM transaction_entries")).rows[0].net;assert.equal(Number(net),0);
 });
 await register('two@example.test','9990000022');otherCookie=cookies.customer;me=await ok('customer','/me');otherId=me.customer_id;otherNumber=me.customer_number;
 for(const kind of ['IDENTITY','ADDRESS'])await ok('customer','/kyc/documents',{kind,filename:'proof.pdf',data:Buffer.from('%PDF-1.4\nFictional test evidence').toString('base64')},201);
 await kycReview();b=(await ok('customer','/accounts',{account_type:'SAVINGS'},201)).account;await reviewAndApprove((await ok('customer','/requests')).requests.find(x=>x.kind==='ACCOUNT'));
 await t.test('active-account joint addition needs recipient consent and manager approval',async()=>{
  cookies.customer=customerCookie;await ok('customer',`/accounts/${a.account_id}/invitations`,{customer_number:otherNumber},201);cookies.customer=otherCookie;const invite=(await ok('customer','/invitations')).invitations[0];await ok('customer',`/invitations/${invite.invitation_id}/respond`,{decision:'ACCEPTED'});assert.equal((await ok('customer','/accounts')).accounts.length,1);await reviewAndApprove((await ok('customer','/requests')).requests.find(x=>x.kind==='JOINT'));assert.equal((await ok('customer','/accounts')).accounts.length,2);
  assert.equal((await call('customer','/transfers',{source_account_id:a.account_id,destination_account_number:b.account_number,amount:'10',description:'no authority'},'POST',randomUUID())).status,403);
 });
 await t.test('joint transfer permission requires both consents',async()=>{
  cookies.customer=customerCookie;const w=(await ok('customer',`/accounts/${a.account_id}/permission`,{customer_id:otherId,allow:true},201)).request;
  assert.equal((await call('employee',`/requests/${w.request_id}/review`,{action:'RECOMMENDED',reason:'Missing other holder consent'})).status,409);cookies.customer=otherCookie;await ok('customer',`/requests/${w.request_id}/consent`,{});await reviewAndApprove(w);
  assert.equal((await call('customer','/transfers',{source_account_id:a.account_id,destination_account_number:b.account_number,amount:'100',description:'Joint transfer'},'POST',randomUUID())).status,201);
 });
 await t.test('beneficiaries, filtered statements, notifications and support persist',async()=>{
  await ok('customer','/beneficiaries',{nickname:'Joint account',account_number:a.account_number},201);assert.equal((await ok('customer','/beneficiaries')).beneficiaries.length,1);assert.ok((await ok('customer',`/statement/${b.account_id}`)).transactions.length);assert.ok((await ok('customer','/notifications')).notifications.length);await ok('customer','/notifications/read',{});
  await ok('customer','/tickets',{subject:'A test support issue',message:'Please help with my fictional account'},201);const ticket=(await ok('employee','/tickets')).tickets[0];await ok('employee',`/tickets/${ticket.ticket_id}/reply`,{message:'We checked this fictional request.'});assert.equal((await ok('customer',`/tickets/${ticket.ticket_id}`)).messages.length,2);await ok('employee',`/tickets/${ticket.ticket_id}/resolve`,{});
 });
 await t.test('admin limits, staff creation, session revocation and role boundaries',async()=>{
  await ok('admin','/settings',{key:'transfer_limit',value:'50',reason:'Lower the test transfer limit'});assert.equal((await call('customer','/transfers',{source_account_id:a.account_id,destination_account_number:b.account_number,amount:'100',description:'Over limit'},'POST',randomUUID())).status,409);
  const newStaff=await ok('admin','/staff',{role:'EMPLOYEE',email:'newstaff@example.test',first_name:'New',last_name:'Employee'},201);assert.ok(newStaff.temporary_password.length>=12);
  assert.equal((await call('admin','/requests')).status,404);assert.equal((await call('employee','/settings')).status,404);
  const users=(await ok('admin','/users')).users,emp=users.find(u=>u.email==='employee@example.test');await ok('admin',`/users/${emp.user_id}/status`,{status:'SUSPENDED',reason:'Testing immediate session revocation'});assert.equal((await call('employee','/me')).status,401);await ok('admin',`/users/${emp.user_id}/status`,{status:'ACTIVE',reason:'Restore test employee access'});await login('employee');
 });
 await t.test('freeze prevents posting; zero balance closure is enforced',async()=>{
  await ok('manager',`/accounts/${a.account_id}/status`,{status:'FROZEN',reason:'Testing frozen account behavior'});const w=(await ok('employee','/cash',{kind:'WITHDRAWAL',account_number:b.account_number,customer_number:otherNumber,amount:'200',receipt:'TEST WITHDRAWAL'},201)).request;assert.equal((await call('manager',`/requests/${w.request_id}/decide`,{decision:'APPROVED',reason:'Should fail insufficient funds'})).status,409);assert.equal((await call('customer',`/accounts/${b.account_id}/closure-consent`,{})).status,409);await ok('manager',`/requests/${w.request_id}/decide`,{decision:'REJECTED',reason:'Insufficient funds in account'});await ok('manager',`/accounts/${a.account_id}/status`,{status:'ACTIVE',reason:'Unfreeze after testing controls'});
 });
 await t.test('withdrawal and closure complete without erasing transaction history',async()=>{
  const w=(await ok('employee','/cash',{kind:'WITHDRAWAL',account_number:b.account_number,customer_number:otherNumber,amount:'100',receipt:'TEST WITHDRAWAL 2'},201)).request;await ok('manager',`/requests/${w.request_id}/decide`,{decision:'APPROVED',reason:'Withdraw remaining fictional funds'});const closure=(await ok('customer',`/accounts/${b.account_id}/closure-consent`,{},201)).request;await reviewAndApprove(closure);assert.equal((await ok('customer','/accounts')).accounts.find(x=>x.account_id===b.account_id).status,'CLOSED');assert.equal((await ok('customer',`/statement/${b.account_id}`)).transactions.length,2);await assert.rejects(db.query('DELETE FROM transactions'),/immutable/);
 });
 await t.test('assignments and staff password reset enforce access changes',async()=>{
  const employee=(await ok('manager','/employees')).employees.find(x=>x.email==='employee@example.test');
  const ticket=(await ok('manager','/tickets')).tickets[0];await ok('manager','/assign',{type:'TICKET',id:ticket.ticket_id,employee_id:employee.user_id});
  assert.equal((await ok('employee','/tickets')).tickets[0].assigned_to,employee.user_id);
  const extra=await ok('admin','/staff',{role:'EMPLOYEE',email:'reviewer@example.test',first_name:'Reviewer',last_name:'Test',mustChange:false},201);
  const old=cookies.employee;await ok('employee','/auth/login',{email:extra.email,password:extra.temporary_password});
  assert.equal((await call('employee','/customers')).status,403);
  await ok('employee','/auth/password',{current_password:extra.temporary_password,new_password:' Reviewer-new-password! '});
  const target=(await ok('admin','/users')).users.find(x=>x.email===extra.email);
  const reset=await ok('admin',`/users/${target.user_id}/reset`,{});assert.ok(reset.temporary_password);
  assert.equal((await call('employee','/me')).status,401);cookies.employee=old;
 });
 await t.test('private proof ownership and system-account isolation',async()=>{
  const ownDoc=(await ok('customer','/kyc')).documents[0];cookies.customer=customerCookie;
  assert.equal((await call('customer','/documents/'+ownDoc.document_id)).status,404);
  assert.equal((await call('admin','/documents/'+ownDoc.document_id)).status,404);
  assert.equal((await call('customer','/transfers',{source_account_id:a.account_id,destination_account_number:'SYSTEM-CASH-CLEARING',amount:'1',description:'Forbidden system transfer'},'POST',randomUUID())).status,403);
  cookies.customer=otherCookie;
 });
 await t.test('reports and audit contain decisions without password hashes',async()=>{assert.ok((await ok('manager','/reports')).transactions.length);const data=await ok('admin','/audit');assert.ok(data.events.some(e=>e.action==='APPROVED'));assert.ok(!JSON.stringify(data).includes('password_hash'));});
});
