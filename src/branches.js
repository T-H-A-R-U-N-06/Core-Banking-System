import { Router } from 'express';
import { fail,id,text } from './security.js';
import { transaction } from './config/database.js';
import { audit } from './workflows.js';
export async function activeBranch(db,value){const bid=id(value??'1');const r=await db.query("SELECT branch_id FROM branches WHERE branch_id=$1 AND status='ACTIVE' FOR SHARE",[bid]);if(!r.rowCount)fail(400,'Select an active branch.');return bid;}
export const customerScope=`(c.branch_id=$2 OR EXISTS(SELECT 1 FROM account_holders h JOIN accounts a USING(account_id) WHERE h.customer_id=c.customer_id AND a.branch_id=$2 AND NOT a.system_account))`;
export async function branchGuard(db,req){
 const branch=req.staff.branch_id;if(!branch)fail(403,'Staff branch assignment is required.');
 const match=req.path.match(/^\/(customers|accounts|documents|requests|tickets|loans|cards)\/(\d+)(?:\/|$)/);
 if(match){const [,type,entity]=match;let sql;
  const map={accounts:'SELECT 1 FROM accounts WHERE account_id=$1 AND branch_id=$2 AND NOT system_account',requests:'SELECT 1 FROM workflow_requests WHERE request_id=$1 AND branch_id=$2',tickets:'SELECT 1 FROM support_tickets t JOIN customers c USING(customer_id) WHERE ticket_id=$1 AND c.branch_id=$2',loans:'SELECT 1 FROM loans WHERE loan_id=$1 AND branch_id=$2',cards:'SELECT 1 FROM cards cd JOIN accounts a USING(account_id) WHERE card_id=$1 AND a.branch_id=$2'};
  if(type==='customers')sql='SELECT 1 FROM customers c WHERE customer_id=$1 AND '+customerScope;
  else if(type==='documents')sql='SELECT 1 FROM kyc_documents d JOIN customers c USING(customer_id) WHERE document_id=$1 AND '+(req.method==='GET'?customerScope:'c.branch_id=$2');
  else sql=map[type];
  if(!(await db.query(sql,[id(entity),branch])).rowCount)fail(404,'Record not found in your branch.');
 }
 if(req.path==='/cash')if(!(await db.query('SELECT 1 FROM accounts WHERE account_number=$1 AND branch_id=$2 AND NOT system_account',[req.body.account_number,branch])).rowCount)fail(404,'Account not found in your branch.');
 if(req.path==='/assign'){
  if(!(await db.query('SELECT 1 FROM employees WHERE user_id=$1 AND branch_id=$2',[id(req.body.employee_id),branch])).rowCount)fail(400,'Assign only employees from your branch.');
  const sql=req.body.type==='REQUEST'?'SELECT 1 FROM workflow_requests WHERE request_id=$1 AND branch_id=$2':'SELECT 1 FROM support_tickets t JOIN customers c USING(customer_id) WHERE ticket_id=$1 AND c.branch_id=$2';
  if(!(await db.query(sql,[id(req.body.id),branch])).rowCount)fail(404,'Work item not found in your branch.');
 }
}
export function branchAdmin(db){const r=Router();
 r.get('/branches',async(req,res)=>res.json({branches:(await db.query('SELECT * FROM branches ORDER BY branch_id')).rows}));
 r.post('/branches',async(req,res)=>{const code=text(req.body.branch_code,'Branch code',2,20).toUpperCase();if(!/^[A-Z0-9-]+$/.test(code))fail(400,'Branch code must use letters, numbers and hyphens.');await transaction(db,async c=>{const b=(await c.query('INSERT INTO branches(branch_code,branch_name,address) VALUES($1,$2,$3) RETURNING branch_id',[code,text(req.body.branch_name,'Branch name',2,120),text(req.body.address,'Branch address',5,1000)])).rows[0];await audit(c,req.staff.user_id,'CREATE_BRANCH','BRANCH',b.branch_id);});res.status(201).json({message:'Branch created.'});});
 r.patch('/branches/:id',async(req,res)=>{const bid=id(req.params.id),status=req.body.status;if(!['ACTIVE','INACTIVE'].includes(status))fail(400,'Invalid branch status.');await transaction(db,async c=>{if(!(await c.query('SELECT 1 FROM branches WHERE branch_id=$1 FOR UPDATE',[bid])).rowCount)fail(404,'Branch not found.');if(status==='INACTIVE'&&(await c.query("SELECT 1 FROM accounts WHERE branch_id=$1 AND NOT system_account AND status<>'CLOSED' UNION ALL SELECT 1 FROM employees WHERE branch_id=$1 UNION ALL SELECT 1 FROM customers WHERE branch_id=$1 LIMIT 1",[bid])).rowCount)fail(409,'An occupied branch cannot be deactivated. Keep it active for existing customers and staff.');await c.query('UPDATE branches SET branch_name=$1,address=$2,status=$3 WHERE branch_id=$4',[text(req.body.branch_name,'Branch name',2,120),text(req.body.address,'Address',5,1000),status,bid]);await audit(c,req.staff.user_id,'UPDATE_BRANCH','BRANCH',bid,text(req.body.reason,'Reason',10,500));});res.json({message:'Branch updated.'});});
 r.post('/users/:id/branch',async(req,res)=>{const uid=id(req.params.id);await transaction(db,async c=>{const branch=await activeBranch(c,req.body.branch_id);const u=(await c.query("SELECT r.role_name FROM users u JOIN roles r USING(role_id) WHERE user_id=$1 FOR UPDATE OF u",[uid])).rows[0];if(!u||!['EMPLOYEE','MANAGER'].includes(u.role_name))fail(400,'Choose an employee or manager.');await c.query('UPDATE employees SET branch_id=$1 WHERE user_id=$2',[branch,uid]);await c.query('UPDATE workflow_requests SET assigned_to=NULL WHERE assigned_to=$1 AND branch_id<>$2',[uid,branch]);await c.query('UPDATE support_tickets SET assigned_to=NULL WHERE assigned_to=$1',[uid]);await c.query('DELETE FROM sessions WHERE user_id=$1',[uid]);await audit(c,req.staff.user_id,'STAFF_BRANCH_CHANGE','USER',uid,`Assigned to branch ${branch}. ${text(req.body.reason,'Reason',10,500)}`);});res.json({message:'Staff branch updated. Existing sessions ended.'});});
 return r;
}
