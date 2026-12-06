import { fail } from './security.js';
export async function audit(c,actor,action,type,entity,reason='Recorded by application') {
 const map={ACCOUNT:'SELECT branch_id FROM accounts WHERE account_id=$1',CUSTOMER:'SELECT branch_id FROM customers WHERE customer_id=$1',REQUEST:'SELECT branch_id FROM workflow_requests WHERE request_id=$1',LOAN:'SELECT branch_id FROM loans WHERE loan_id=$1',BRANCH:'SELECT branch_id FROM branches WHERE branch_id=$1',USER:'SELECT branch_id FROM employees WHERE user_id=$1',DOCUMENT:'SELECT c.branch_id FROM kyc_documents d JOIN customers c USING(customer_id) WHERE document_id=$1',TICKET:'SELECT c.branch_id FROM support_tickets t JOIN customers c USING(customer_id) WHERE ticket_id=$1',TRANSACTION:'SELECT a.branch_id FROM transactions t JOIN accounts a ON a.account_id=t.source_account_id WHERE transaction_id=$1'};
 const branch=map[type]?(await c.query(map[type],[entity])).rows[0]?.branch_id:null;
 await c.query('INSERT INTO audit_events(actor_user_id,action,entity_type,entity_id,reason,branch_id) VALUES($1,$2,$3,$4,$5,$6)',[actor,action,type,String(entity),reason,branch||null]);
}
export async function notify(c,user,message){await c.query('INSERT INTO notifications(user_id,message) VALUES($1,$2)',[user,message]);}
export async function notifyAccount(c,account,message){await c.query('INSERT INTO notifications(user_id,message) SELECT c.user_id,$2 FROM account_holders h JOIN customers c USING(customer_id) WHERE h.account_id=$1',[account,message]);}
export async function request(c,{kind,customer=null,account=null,actor,amount=null,details={}}){
 const branch=account?(await c.query('SELECT branch_id FROM accounts WHERE account_id=$1',[account])).rows[0]?.branch_id:customer?(await c.query('SELECT branch_id FROM customers WHERE customer_id=$1',[customer])).rows[0]?.branch_id:null;
 if(!branch)fail(400,'Request must belong to a branch.');
 const r=await c.query('INSERT INTO workflow_requests(kind,customer_id,account_id,created_by,amount,details,branch_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[kind,customer,account,actor,amount,JSON.stringify(details),branch]);
 await audit(c,actor,'SUBMIT_'+kind,'REQUEST',r.rows[0].request_id);return r.rows[0];
}
export async function lockCustomer(c,id){const r=await c.query('SELECT * FROM customers WHERE customer_id=$1 FOR UPDATE',[id]);if(!r.rowCount)fail(404,'Customer not found.');return r.rows[0];}
export async function checkDocuments(c,customer,reviewed=false){
 const r=await c.query('SELECT kind,review_status FROM kyc_documents WHERE customer_id=$1 AND current_version',[customer]);
 if(r.rows.length!==2 || (reviewed && r.rows.some(x=>x.review_status!=='REVIEWED')))fail(409,reviewed?'Both current documents must be reviewed and valid.':'Upload identity and address proof first.');
}
export async function checkAccount(c,account){
 const r=await c.query('SELECT * FROM accounts WHERE account_id=$1 AND NOT system_account FOR UPDATE',[account]);if(!r.rowCount)fail(404,'Account not found.');return r.rows[0];
}
export async function checkHolders(c,account){
 const h=await c.query(`SELECT c.kyc_status,u.status,h.holder_type FROM account_holders h JOIN customers c USING(customer_id) JOIN users u USING(user_id) WHERE h.account_id=$1 FOR SHARE OF h,c,u`,[account]);
 if(!h.rows.some(x=>x.holder_type==='PRIMARY')||h.rows.some(x=>x.kyc_status!=='VERIFIED'||x.status!=='ACTIVE'))fail(409,'All holders must have verified KYC and active logins.');
 if((await c.query("SELECT 1 FROM joint_invitations WHERE account_id=$1 AND status='PENDING'",[account])).rowCount)fail(409,'Resolve pending joint invitations first.');
}
