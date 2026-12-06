import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { pool, transaction } from './config/database.js';
import { hashPassword } from './security.js';

export async function seedDemo(db, password) {
  if (!password || password.length<12) throw new Error('A demo password of at least 12 characters is required.');
  const hash=await hashPassword(password);
  return transaction(db,async c=>{
    const name=(await c.query('SELECT current_database() AS name')).rows[0].name;
    if (!name.endsWith('_demo') && !name.endsWith('_test')) throw new Error('Demo seed only runs in databases ending _demo or _test. Your normal database is untouched.');
    if ((await c.query('SELECT 1 FROM users LIMIT 1')).rowCount) throw new Error('Demo seed requires an empty database. It will not overwrite existing users.');
    const ids=[];
    for (const [i,first] of ['Arun','Priya','Dev'].entries()) {
      const u=await c.query("INSERT INTO users(role_id,email,phone,password_hash) SELECT role_id,$1,$2,$3 FROM roles WHERE role_name='CUSTOMER' RETURNING user_id",[`${first.toLowerCase()}@example.test`,`900000000${i}`,hash]);
      const customer=await c.query(`INSERT INTO customers(user_id,customer_number,first_name,last_name,date_of_birth,address,kyc_status)
        VALUES($1,$2,$3,'Demo','2000-01-01','Fictional demo address','VERIFIED') RETURNING customer_id`,[u.rows[0].user_id,`DEMO00${i+1}`,first]);
      ids.push(customer.rows[0].customer_id);
      const a=await c.query(`INSERT INTO accounts(account_number,account_type,status,current_balance,available_balance,opened_at)
        VALUES($1,'SAVINGS','ACTIVE',$2,$2,now()) RETURNING account_id`,[`DEMO100${i+1}`,i===0?'10000':'2000']);
      await c.query("INSERT INTO account_holders(account_id,customer_id,holder_type,can_transfer) VALUES($1,$2,'PRIMARY',TRUE)",[a.rows[0].account_id,ids[i]]);
    }
    // This fixture deliberately demonstrates a joint holder with view-only access.
    await c.query("INSERT INTO account_holders(account_id,customer_id,holder_type,can_transfer) SELECT account_id,$1,'JOINT',FALSE FROM accounts WHERE account_number='DEMO1001'",[ids[1]]);
    return {emails:['arun@example.test','priya@example.test','dev@example.test'],password};
  });
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const result=await seedDemo(pool,'Demo-'+randomBytes(12).toString('base64url'));
    console.log('FICTIONAL DEMO DATA ONLY. Starting balances are fixtures, not customer deposits.');
    console.log('Demo logins:',result.emails.join(', '));
    console.log('Generated demo password (save locally):',result.password);
  } catch(e) { console.error(e.message); process.exitCode=1; }
  finally { await pool.end(); }
}
