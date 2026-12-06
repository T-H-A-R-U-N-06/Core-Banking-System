import { activeBranch } from './branches.js';
import { customerServices } from './servicesApi.js';
import { customerLoans } from './loansApi.js';
import { customerExtras } from './customerExtras.js';
import { sharedApi } from './sharedApi.js';
import { request, audit, notifyAccount } from './workflows.js';
import { Router } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { transaction } from './config/database.js';
import { digest, hashPassword, verifyPassword, fail, text, passwordValue, money, id } from './security.js';

const profileSQL = `SELECT c.user_id,c.customer_id,c.branch_id,c.customer_number,c.first_name,c.last_name,
  to_char(c.date_of_birth,'YYYY-MM-DD') AS date_of_birth,c.address,c.kyc_status,u.email,u.phone
  FROM customers c JOIN users u ON u.user_id=c.user_id WHERE c.user_id=$1`;
const cookieOptions = () => ({ httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/' });
function tokenFrom(req) { return (req.headers.cookie || '').split(';').map(s=>s.trim()).find(s=>s.startsWith('bank_session='))?.slice(13) || ''; }
function emailValue(value) { const email = text(value,'Email',3,255).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400,'Enter a valid email.'); return email; }
function phoneValue(value) { const p=text(value,'Phone',7,20); if (!/^\+?[0-9 -]+$/.test(p)) fail(400,'Enter a valid phone number.'); return p; }

export function customerApi(db) {
  const router = Router();
  router.use((req,res,next) => {
    res.set('Cache-Control','no-store');
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      // Same-origin browser calls must explicitly opt in. No CORS middleware is enabled.
      const origin = process.env.APP_ORIGIN || 'http://localhost:3000';
      if (req.get('Origin') && req.get('Origin') !== origin) return res.status(403).json({error:'Untrusted request origin.'});
      if (req.get('X-Requested-With') !== 'bank-client') return res.status(403).json({error:'Missing request protection header.'});
      if (!req.is('application/json')) return res.status(415).json({error:'Use application/json.'});
    }
    next();
  });
  router.use(rateLimit({windowMs:60000,limit:240,standardHeaders:true,legacyHeaders:false,message:{error:'Too many requests. Try again shortly.'}}));
  router.use('/auth',rateLimit({windowMs:15*60000,limit:50,standardHeaders:true,legacyHeaders:false,message:{error:'Too many sign-in attempts. Wait 15 minutes.'}}));

  router.get('/branches',async(req,res)=>res.json({branches:(await db.query("SELECT branch_id,branch_code,branch_name,address FROM branches WHERE status='ACTIVE' ORDER BY branch_id")).rows}));
  router.post('/auth/register', async (req,res) => {
    const b=req.body || {};
    const email=emailValue(b.email), phone=phoneValue(b.phone), password=passwordValue(b.password);
    const first=text(b.first_name,'First name',1,100), last=text(b.last_name,'Last name',1,100), address=text(b.address,'Address',5,1000);
    const dob=text(b.date_of_birth,'Date of birth',10,10);
    const date=new Date(`${dob}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==dob || date >= new Date() || dob < '1900-01-01') fail(400,'Enter a valid past date of birth.');
    const hash=await hashPassword(password);
    const result=await transaction(db,async c=>{
      const branch=await activeBranch(c,b.branch_id);
      const role=await c.query("SELECT role_id FROM roles WHERE role_name='CUSTOMER'");
      if (!role.rowCount) fail(503,'Run database migrations first.');
      const user=await c.query('INSERT INTO users(role_id,email,phone,password_hash) VALUES($1,$2,$3,$4) RETURNING user_id',[role.rows[0].role_id,email,phone,hash]);
      const customer=await c.query(`INSERT INTO customers(user_id,customer_number,first_name,last_name,date_of_birth,address,branch_id)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING customer_number`,[user.rows[0].user_id,'C'+randomBytes(8).toString('hex').toUpperCase(),first,last,dob,address,branch]);
      return customer.rows[0];
    });
    res.status(201).json({...result,message:'Registered. Sign in to request an account. KYC and account approval remain pending.'});
  });
  router.post('/auth/login',async(req,res)=>{
    const email=emailValue(req.body?.email), password=req.body?.password;
    if (typeof password!=='string' || password.length<1 || password.length>128) fail(400,'Enter a password of at most 128 characters.');
    const result=await db.query(`SELECT u.*,r.role_name FROM users u JOIN roles r ON r.role_id=u.role_id WHERE lower(email)=$1`,[email]);
    const user=result.rows[0];
    // Do equivalent expensive work even for an unknown address.
    const valid=await verifyPassword(password,user?.password_hash || 'scrypt$00000000000000000000000000000000$'+ '00'.repeat(64));
    if (!user || !valid || user.status!=='ACTIVE' || user.role_name!=='CUSTOMER') fail(401,'Invalid credentials or customer access unavailable.');
    const token=randomBytes(32).toString('hex');
    await transaction(db,async c=>{
      await c.query('DELETE FROM sessions WHERE expires_at < now() OR token_hash=$1',[digest(tokenFrom(req))]);
      await c.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",[digest(token),user.user_id]);
      await c.query('UPDATE users SET last_login_at=now() WHERE user_id=$1',[user.user_id]);
    });
    res.cookie('bank_session',token,{...cookieOptions(),maxAge:8*3600000});
    res.json({message:'Signed in.'});
  });
  router.use(async(req,res,next)=>{
    const token=tokenFrom(req);
    if (!/^[a-f0-9]{64}$/.test(token)) fail(401,'Please sign in.');
    const result=await db.query(`SELECT u.user_id,c.customer_id,c.kyc_status,c.branch_id FROM sessions s
      JOIN users u ON u.user_id=s.user_id JOIN roles r ON r.role_id=u.role_id JOIN customers c ON c.user_id=u.user_id
      WHERE s.token_hash=$1 AND s.expires_at>now() AND u.status='ACTIVE' AND r.role_name='CUSTOMER'`,[digest(token)]);
    if (!result.rowCount) fail(401,'Session expired. Please sign in.');
    req.customer=result.rows[0]; next();
  });
  router.use(customerExtras(db));
  router.use(customerServices(db));
  router.use(customerLoans(db));
  router.use(sharedApi(db,'CUSTOMER'));
  router.post('/auth/logout',async(req,res)=>{
    await db.query('DELETE FROM sessions WHERE token_hash=$1',[digest(tokenFrom(req))]);
    res.clearCookie('bank_session',cookieOptions()); res.json({message:'Signed out.'});
  });
  router.get('/me',async(req,res)=>res.json((await db.query(profileSQL,[req.customer.user_id])).rows[0]));
  router.patch('/me',async(req,res)=>{
    const phone=phoneValue(req.body?.phone);
    await transaction(db,async c=>{
      const current=(await c.query('SELECT address FROM customers WHERE customer_id=$1 FOR UPDATE',[req.customer.customer_id])).rows[0];
      if(req.body.address!==undefined&&req.body.address!==current.address)fail(400,'Submit address changes through Service requests with new address proof.');
      await c.query('UPDATE users SET phone=$1,updated_at=now() WHERE user_id=$2',[phone,req.customer.user_id]);
      await audit(c,req.customer.user_id,'PROFILE_UPDATE','CUSTOMER',req.customer.customer_id);
    });res.json({message:'Phone updated. Use Service requests to change your address.'});
  });
  router.get('/accounts',async(req,res)=>{
    const result=await db.query(`SELECT a.*,br.branch_name,br.branch_code,h.holder_type,h.can_transfer,
      (SELECT count(*)::int FROM account_holders ah WHERE ah.account_id=a.account_id) AS holder_count
      FROM accounts a JOIN branches br ON br.branch_id=a.branch_id JOIN account_holders h ON h.account_id=a.account_id
      WHERE h.customer_id=$1 ORDER BY a.account_id`,[req.customer.customer_id]);
    res.json({accounts:result.rows});
  });
  router.post('/accounts',async(req,res)=>{
    const type=req.body?.account_type;
    if (!['SAVINGS','CURRENT'].includes(type)) fail(400,'Choose SAVINGS or CURRENT.');
    const account=await transaction(db,async c=>{
      const branch=await activeBranch(c,req.body.branch_id??req.customer.branch_id);
      const result=await c.query(`INSERT INTO accounts(account_number,account_type,branch_id) VALUES($1,$2,$3) RETURNING *`,['AC'+randomBytes(10).toString('hex').toUpperCase(),type,branch]);
      await c.query("INSERT INTO account_holders(account_id,customer_id,holder_type) VALUES($1,$2,'PRIMARY')",[result.rows[0].account_id,req.customer.customer_id]);
      await request(c,{kind:'ACCOUNT',customer:req.customer.customer_id,account:result.rows[0].account_id,actor:req.customer.user_id});
      return result.rows[0];
    });
    res.status(201).json({account,message:'Account requested. Staff approval is required before transactions.'});
  });
  router.post('/accounts/:id/invitations',async(req,res)=>{
    const accountId=id(req.params.id), customerNumber=text(req.body?.customer_number,'Customer number',1,20);
    await transaction(db,async c=>{
      const a=await c.query(`SELECT a.status FROM accounts a JOIN account_holders h ON h.account_id=a.account_id
        WHERE a.account_id=$1 AND h.customer_id=$2 AND h.holder_type='PRIMARY' FOR UPDATE OF a`,[accountId,req.customer.customer_id]);
      if (!a.rowCount) fail(404,'Account not found.');
      if (!['PENDING','ACTIVE'].includes(a.rows[0].status)) fail(409,'Account must be pending or active.');
      if((await c.query("SELECT 1 FROM loans WHERE account_id=$1 AND status IN ('APPLIED','APPROVED','ACCEPTED','ACTIVE')",[accountId])).rowCount)fail(409,'An account linked to an open loan must remain an individual account.');
      const target=await c.query(`SELECT c.customer_id FROM customers c JOIN users u ON u.user_id=c.user_id WHERE c.customer_number=$1 AND u.status='ACTIVE'`,[customerNumber]);
      if (!target.rowCount || target.rows[0].customer_id===req.customer.customer_id) fail(400,'Enter another registered customer’s exact customer number.');
      await c.query('INSERT INTO joint_invitations(account_id,invited_by,invited_customer_id) VALUES($1,$2,$3)',[accountId,req.customer.customer_id,target.rows[0].customer_id]);
    });
    res.status(201).json({message:'Invitation sent. The other customer must accept. Transfer permission is not granted.'});
  });
  router.get('/invitations',async(req,res)=>{
    const result=await db.query(`SELECT i.*,a.account_number,c.first_name AS sender_name,d.customer_number AS recipient_number
      FROM joint_invitations i JOIN accounts a ON a.account_id=i.account_id JOIN customers c ON c.customer_id=i.invited_by
      JOIN customers d ON d.customer_id=i.invited_customer_id
      WHERE i.invited_customer_id=$1 OR i.invited_by=$1 ORDER BY i.invitation_id DESC`,[req.customer.customer_id]);
    res.json({invitations:result.rows});
  });
  router.post('/invitations/:id/respond',async(req,res)=>{
    const decision=req.body?.decision;
    if (!['ACCEPTED','DECLINED'].includes(decision)) fail(400,'Choose ACCEPTED or DECLINED.');
    await transaction(db,async c=>{
      const r=await c.query(`SELECT i.*,a.status AS account_status FROM joint_invitations i JOIN accounts a ON a.account_id=i.account_id
        WHERE invitation_id=$1 AND invited_customer_id=$2 FOR UPDATE OF a,i`,[id(req.params.id),req.customer.customer_id]);
      const invite=r.rows[0];
      if (!invite) fail(404,'Invitation not found.');
      if (invite.status!=='PENDING' || !['PENDING','ACTIVE'].includes(invite.account_status)) fail(409,'Invitation cannot be changed now.');
      if (decision==='ACCEPTED' && invite.account_status==='PENDING') await c.query("INSERT INTO account_holders(account_id,customer_id,holder_type) VALUES($1,$2,'JOINT')",[invite.account_id,req.customer.customer_id]);
      if(decision==='ACCEPTED' && invite.account_status==='ACTIVE')await request(c,{kind:'JOINT',customer:req.customer.customer_id,account:invite.account_id,actor:req.customer.user_id});
      await c.query('UPDATE joint_invitations SET status=$1,responded_at=now() WHERE invitation_id=$2',[decision,invite.invitation_id]);
    });
    res.json({message:decision==='ACCEPTED'?'Accepted. Account and transfer authorization still require staff approval.':'Invitation declined.'});
  });
  router.get('/accounts/:id/transactions',async(req,res)=>{
    const accountId=id(req.params.id);
    if (!(await db.query('SELECT 1 FROM account_holders WHERE account_id=$1 AND customer_id=$2',[accountId,req.customer.customer_id])).rowCount) fail(404,'Account not found.');
    const offset=Number(req.query.offset || 0);
    if (!Number.isSafeInteger(offset) || offset<0 || offset>1000000) fail(400,'Invalid offset.');
    const result=await db.query(`SELECT t.transaction_id,t.created_at,t.description,t.currency_code,e.entry_type,e.amount
      FROM transaction_entries e JOIN transactions t ON t.transaction_id=e.transaction_id
      WHERE e.account_id=$1 ORDER BY t.created_at DESC,t.transaction_id LIMIT 51 OFFSET $2`,[accountId,offset]);
    res.json({transactions:result.rows.slice(0,50),has_more:result.rows.length>50,offset});
  });
  router.post('/transfers',async(req,res)=>{
    const b=req.body || {},source=id(b.source_account_id),destination=text(b.destination_account_number,'Destination account',1,30);
    const amount=money(b.amount),description=text(b.description ?? '','Description',0,200),key=req.get('Idempotency-Key')?.toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key || '')) fail(400,'A UUID v4 Idempotency-Key is required.');
    const result=await transaction(db,async c=>{
      // Serialize retries for this user/key before looking for the committed result.
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[req.customer.user_id+':'+key]);
      const old=await c.query(`SELECT t.*,a.account_number AS destination FROM transactions t JOIN accounts a ON a.account_id=t.destination_account_id
        WHERE initiated_by_user_id=$1 AND idempotency_key=$2`,[req.customer.user_id,key]);
      if (old.rowCount) {
        const previous=old.rows[0];
        if (previous.source_account_id!==source || previous.destination!==destination || previous.amount!==amount+'00' || previous.description!==description) fail(409,'This request key was already used with different transfer details.');
        return {transaction_id:previous.transaction_id,replayed:true};
      }
      // Consistent account lock order prevents opposing transfers from deadlocking.
      const locked=await c.query('SELECT * FROM accounts WHERE account_id=$1 OR account_number=$2 ORDER BY account_id FOR UPDATE',[source,destination]);
      const from=locked.rows.find(a=>a.account_id===source),to=locked.rows.find(a=>a.account_number===destination);
      if (!from || !to) fail(400,'Source or destination account is unavailable.');
      if(from.system_account||to.system_account)fail(403,'System accounts cannot receive customer transfers.');
      if (from.account_id===to.account_id) fail(400,'Choose a different destination account.');
      const holder=await c.query('SELECT can_transfer FROM account_holders WHERE account_id=$1 AND customer_id=$2 FOR SHARE',[source,req.customer.customer_id]);
      if (!holder.rows[0]?.can_transfer) fail(403,'You are not authorized to transfer from this account.');
      const customer=await c.query('SELECT kyc_status FROM customers WHERE customer_id=$1 FOR SHARE',[req.customer.customer_id]);
      if (customer.rows[0].kyc_status!=='VERIFIED') fail(403,'Verified KYC is required.');
      if (from.status!=='ACTIVE' || to.status!=='ACTIVE' || from.currency_code!=='INR' || to.currency_code!=='INR') fail(409,'Both accounts must be active INR accounts.');
      if(!(await c.query("SELECT 1 FROM app_settings WHERE key='transfer_limit' AND value >= $1::numeric",[amount])).rowCount)fail(409,'Transfer exceeds the configured per-transfer limit.');
      const debit=await c.query(`UPDATE accounts SET current_balance=current_balance-$1::numeric,available_balance=available_balance-$1::numeric,updated_at=now()
        WHERE account_id=$2 AND current_balance >= $1::numeric AND available_balance >= $1::numeric RETURNING account_id`,[amount,source]);
      if (!debit.rowCount) fail(409,'Insufficient available balance.');
      await c.query('UPDATE accounts SET current_balance=current_balance+$1::numeric,available_balance=available_balance+$1::numeric,updated_at=now() WHERE account_id=$2',[amount,to.account_id]);
      const reference=randomUUID();
      await c.query(`INSERT INTO transactions(transaction_id,initiated_by_user_id,idempotency_key,source_account_id,destination_account_id,amount,currency_code,description)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[reference,req.customer.user_id,key,source,to.account_id,amount,from.currency_code,description]);
      await c.query(`INSERT INTO transaction_entries(transaction_id,account_id,entry_type,amount) VALUES($1,$2,'DEBIT',$4),($1,$3,'CREDIT',$4)`,[reference,source,to.account_id,amount]);
      await audit(c,req.customer.user_id,'TRANSFER','TRANSACTION',reference);
      await notifyAccount(c,source,`Transfer sent: INR ${amount}. Reference ${reference}`);
      await notifyAccount(c,to.account_id,`Transfer received: INR ${amount}. Reference ${reference}`);
      return {transaction_id:reference,replayed:false};
    });
    res.status(result.replayed?200:201).json({...result,message:'Transfer completed.'});
  });
  return router;
}
