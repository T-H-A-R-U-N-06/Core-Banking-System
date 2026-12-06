import { Router } from 'express';
import { transaction } from './config/database.js';
import { audit,notify,request,lockCustomer,checkDocuments,checkAccount } from './workflows.js';
import { fail,id,text,passwordValue,hashPassword,verifyPassword,digest } from './security.js';

export function customerExtras(db){
 const r=Router();
 r.post('/auth/password',async(req,res)=>{
  const next=passwordValue(req.body.new_password),old=passwordValue(req.body.current_password);
  await transaction(db,async c=>{const u=(await c.query('SELECT password_hash FROM users WHERE user_id=$1 FOR UPDATE',[req.customer.user_id])).rows[0];if(!await verifyPassword(old,u.password_hash))fail(403,'Current password is incorrect.');
   await c.query('UPDATE users SET password_hash=$1 WHERE user_id=$2',[await hashPassword(next),req.customer.user_id]);await c.query('DELETE FROM sessions WHERE user_id=$1',[req.customer.user_id]);await audit(c,req.customer.user_id,'PASSWORD_CHANGE','USER',req.customer.user_id);});res.json({message:'Password changed. Sign in again.'});
 });
 r.get('/kyc',async(req,res)=>res.json({documents:(await db.query('SELECT document_id,kind,filename,media_type,review_status,review_note,created_at FROM kyc_documents WHERE customer_id=$1 AND current_version ORDER BY kind',[req.customer.customer_id])).rows,requests:(await db.query("SELECT * FROM workflow_requests WHERE customer_id=$1 AND kind='KYC' ORDER BY request_id DESC LIMIT 10",[req.customer.customer_id])).rows}));
 r.post('/kyc/documents',async(req,res)=>{
  const b=req.body;if(!['IDENTITY','ADDRESS'].includes(b.kind))fail(400,'Select identity or address proof.');
  const filename=text(b.filename,'File name',1,150).replace(/[^a-zA-Z0-9_. -]/g,'_');
  if(typeof b.data!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.data))fail(400,'Invalid file data.');
  const content=Buffer.from(b.data,'base64');if(content.length>2097152||content.length<8)fail(400,'File must be between 8 bytes and 2 MB.');
  const type=content.subarray(0,5).toString()==='%PDF-'?'application/pdf':content.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':content[0]===255&&content[1]===216&&content[2]===255?'image/jpeg':null;
  if(!type)fail(400,'Only PDF, PNG and JPEG documents are accepted.');
  await transaction(db,async c=>{
   const customer=await lockCustomer(c,req.customer.customer_id);
   if(customer.kyc_status==='VERIFIED')fail(409,'KYC is verified. Contact support for identity changes.');
   if((await c.query("SELECT 1 FROM workflow_requests WHERE kind='KYC' AND customer_id=$1 AND status IN ('SUBMITTED','RECOMMENDED')",[customer.customer_id])).rowCount)fail(409,'Documents are under review. Wait for a decision or correction request.');
   await c.query('UPDATE kyc_documents SET current_version=FALSE WHERE customer_id=$1 AND kind=$2 AND current_version',[customer.customer_id,b.kind]);
   await c.query('INSERT INTO kyc_documents(customer_id,kind,filename,media_type,content,sha256) VALUES($1,$2,$3,$4,$5,$6)',[customer.customer_id,b.kind,filename,type,content,digest(content)]);
   await audit(c,req.customer.user_id,'UPLOAD_DOCUMENT','CUSTOMER',customer.customer_id,b.kind);
  });res.status(201).json({message:'Document uploaded privately. Submit KYC after uploading both proofs.'});
 });
 r.post('/kyc/submit',async(req,res)=>{const result=await transaction(db,async c=>{
  const customer=await lockCustomer(c,req.customer.customer_id);if(customer.kyc_status==='VERIFIED')fail(409,'KYC already verified.');await checkDocuments(c,customer.customer_id);
  await c.query("UPDATE customers SET kyc_status='PENDING',updated_at=now() WHERE customer_id=$1",[customer.customer_id]);return request(c,{kind:'KYC',customer:customer.customer_id,actor:req.customer.user_id});});res.status(201).json({request:result,message:'KYC submitted for employee review.'});});
 r.get('/documents/:id',async(req,res)=>{const d=(await db.query('SELECT * FROM kyc_documents WHERE document_id=$1 AND customer_id=$2',[id(req.params.id),req.customer.customer_id])).rows[0];if(!d)fail(404,'Document not found.');res.type(d.media_type).set('Content-Disposition',`attachment; filename="${d.filename}"`).send(Buffer.from(d.content));});
 r.get('/requests',async(req,res)=>res.json({requests:(await db.query(`SELECT w.* FROM workflow_requests w WHERE w.created_by=$1 OR w.customer_id=$2 OR w.account_id IN (SELECT account_id FROM account_holders WHERE customer_id=$2) ORDER BY request_id DESC LIMIT 200`,[req.customer.user_id,req.customer.customer_id])).rows}));
 r.get('/accounts/:id/holders',async(req,res)=>{
  const account=id(req.params.id);if(!(await db.query('SELECT 1 FROM account_holders WHERE account_id=$1 AND customer_id=$2',[account,req.customer.customer_id])).rowCount)fail(404,'Account not found.');
  res.json({holders:(await db.query('SELECT h.customer_id,c.customer_number,c.first_name,c.last_name,h.holder_type,h.can_transfer,h.membership_approved FROM account_holders h JOIN customers c USING(customer_id) WHERE h.account_id=$1',[account])).rows});
 });
 r.post('/accounts/:id/closure',async(req,res)=>{const result=await transaction(db,async c=>{
  const a=await checkAccount(c,id(req.params.id));if(a.status!=='ACTIVE')fail(409,'Only active accounts can be closed.');
  if(!(await c.query("SELECT 1 FROM account_holders WHERE account_id=$1 AND customer_id=$2 AND holder_type='PRIMARY'",[a.account_id,req.customer.customer_id])).rowCount)fail(403,'Only the primary holder may request closure.');
  if(Number(a.current_balance)!==0)fail(409,'Transfer or withdraw the entire balance before closure.');
  if((await c.query("SELECT 1 FROM account_holders WHERE account_id=$1 AND holder_type='JOINT'",[a.account_id])).rowCount)fail(409,'Joint accounts require all holders to consent. Use the closure-consent action first.');
  return request(c,{kind:'CLOSURE',customer:req.customer.customer_id,account:a.account_id,actor:req.customer.user_id});});res.status(201).json({request:result,message:'Closure request submitted.'});});
 r.post('/accounts/:id/closure-consent',async(req,res)=>{const result=await transaction(db,async c=>{
  const a=await checkAccount(c,id(req.params.id));if(a.status!=='ACTIVE'||Number(a.current_balance)!==0)fail(409,'Closure requires an active zero-balance account.');
  if(!(await c.query('SELECT 1 FROM account_holders WHERE account_id=$1 AND customer_id=$2',[a.account_id,req.customer.customer_id])).rowCount)fail(403,'Account access denied.');
  let w=(await c.query("SELECT * FROM workflow_requests WHERE kind='CLOSURE' AND account_id=$1 AND status IN ('SUBMITTED','RECOMMENDED') FOR UPDATE",[a.account_id])).rows[0];
  if(!w)w=await request(c,{kind:'CLOSURE',account:a.account_id,actor:req.customer.user_id,details:{consents:[]}});
  const consents=[...new Set([...(w.details.consents||[]),req.customer.customer_id])];await c.query('UPDATE workflow_requests SET details=$1 WHERE request_id=$2',[JSON.stringify({consents}),w.request_id]);await audit(c,req.customer.user_id,'CLOSURE_CONSENT','REQUEST',w.request_id);return w;});res.status(201).json({request:result,message:'Closure consent saved. All holders must consent before approval.'});});
 r.post('/accounts/:id/permission',async(req,res)=>{const result=await transaction(db,async c=>{
  const a=await checkAccount(c,id(req.params.id));if(a.status!=='ACTIVE')fail(409,'Account must be active.');const target=id(req.body.customer_id);if(typeof req.body.allow!=='boolean')fail(400,'Choose permission on or off.');
  if(!(await c.query("SELECT 1 FROM account_holders WHERE account_id=$1 AND customer_id=$2 AND holder_type='PRIMARY'",[a.account_id,req.customer.customer_id])).rowCount)fail(403,'Primary holder consent is required.');
  if(!(await c.query("SELECT 1 FROM account_holders WHERE account_id=$1 AND customer_id=$2 AND holder_type='JOINT' AND membership_approved",[a.account_id,target])).rowCount)fail(400,'Select an approved joint holder.');
  return request(c,{kind:'PERMISSION',customer:target,account:a.account_id,actor:req.customer.user_id,details:{allow:req.body.allow,primary_consent:true,joint_consent:false}});});res.status(201).json({request:result,message:'Permission request saved. The joint holder must consent in Requests.'});});
 r.post('/requests/:id/consent',async(req,res)=>{await transaction(db,async c=>{
  const w=(await c.query("SELECT * FROM workflow_requests WHERE request_id=$1 AND customer_id=$2 AND kind='PERMISSION' AND status='SUBMITTED' FOR UPDATE",[id(req.params.id),req.customer.customer_id])).rows[0];if(!w)fail(404,'Permission request not found.');
  const d={...w.details,joint_consent:true};await c.query('UPDATE workflow_requests SET details=$1 WHERE request_id=$2',[JSON.stringify(d),w.request_id]);await audit(c,req.customer.user_id,'PERMISSION_CONSENT','REQUEST',w.request_id);});res.json({message:'Consent saved.'});});
 r.post('/requests/:id/resubmit',async(req,res)=>{const result=await transaction(db,async c=>{const w=(await c.query('SELECT * FROM workflow_requests WHERE request_id=$1 AND created_by=$2 FOR UPDATE',[id(req.params.id),req.customer.user_id])).rows[0];if(!w||w.status!=='CHANGES_REQUIRED')fail(409,'Only returned requests can be resubmitted.');if(['KYC','ADDRESS_CHANGE'].includes(w.kind))fail(400,'Submit a new request with replacement documents.');if(w.account_id)await checkAccount(c,w.account_id);await c.query("UPDATE workflow_requests SET status='SUBMITTED',reviewed_by=NULL,review_note=NULL,updated_at=now() WHERE request_id=$1",[w.request_id]);await audit(c,req.customer.user_id,'RESUBMIT','REQUEST',w.request_id);return w;});res.json({request:result,message:'Request resubmitted.'});});
 r.get('/beneficiaries',async(req,res)=>res.json({beneficiaries:(await db.query('SELECT b.beneficiary_id,b.nickname,a.account_number,br.branch_name,br.branch_code FROM beneficiaries b JOIN accounts a USING(account_id) JOIN branches br ON br.branch_id=a.branch_id WHERE b.customer_id=$1 ORDER BY b.beneficiary_id',[req.customer.customer_id])).rows}));
 r.post('/beneficiaries',async(req,res)=>{const a=(await db.query("SELECT account_id FROM accounts WHERE account_number=$1 AND status='ACTIVE' AND NOT system_account",[text(req.body.account_number,'Account number',1,30)])).rows[0];if(!a)fail(400,'Active destination account not found.');await db.query('INSERT INTO beneficiaries(customer_id,account_id,nickname) VALUES($1,$2,$3)',[req.customer.customer_id,a.account_id,text(req.body.nickname,'Nickname',1,100)]);res.status(201).json({message:'Beneficiary saved.'});});
 r.delete('/beneficiaries/:id',async(req,res)=>{const d=await db.query('DELETE FROM beneficiaries WHERE beneficiary_id=$1 AND customer_id=$2',[id(req.params.id),req.customer.customer_id]);if(!d.rowCount)fail(404,'Beneficiary not found.');res.json({message:'Beneficiary removed.'});});
 r.get('/statement/:id',async(req,res)=>{
  const account=id(req.params.id);if(!(await db.query('SELECT 1 FROM account_holders WHERE account_id=$1 AND customer_id=$2',[account,req.customer.customer_id])).rowCount)fail(404,'Account not found.');
  const {from,to}=dateRange(req.query);const rows=(await db.query(`SELECT t.created_at,t.transaction_id,e.entry_type,e.amount,t.description FROM transaction_entries e JOIN transactions t USING(transaction_id) WHERE e.account_id=$1 AND t.created_at >= $2::date AND t.created_at < $3::date+interval '1 day' ORDER BY t.created_at,t.transaction_id LIMIT 10001`,[account,from,to])).rows;
  if(rows.length>10000)fail(400,'Choose a shorter date range (maximum 10000 entries).');
  if(req.query.format==='csv'){const safe=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';res.type('text/csv').attachment('statement.csv').send(['Date,Reference,Type,Amount,Description',...rows.map(x=>Object.values(x).map(safe).join(','))].join('\r\n'));}else res.json({transactions:rows});
 });
 return r;
}
export function dateRange(q){const from=q.from||'2000-01-01',to=q.to||new Date().toISOString().slice(0,10);for(const d of [from,to])if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)fail(400,'Invalid date filter.');if(from>to)fail(400,'Start date must precede end date.');return {from,to};}
