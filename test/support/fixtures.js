import { hashPassword } from '../../src/security.js';
export async function fixtures(db,password){
  const hash=await hashPassword(password),ids=[];
  for(const [i,first] of ['Arun','Priya','Dev'].entries()){
    const u=await db.query("INSERT INTO users(role_id,email,phone,password_hash) SELECT role_id,$1,$2,$3 FROM roles WHERE role_name='CUSTOMER' RETURNING user_id",[first.toLowerCase()+'@example.test','900000000'+i,hash]);
    const c=await db.query("INSERT INTO customers(user_id,customer_number,first_name,last_name,date_of_birth,address,kyc_status) VALUES($1,$2,$3,'Test','2000-01-01','Fictional test address','VERIFIED') RETURNING customer_id",[u.rows[0].user_id,'DEMO00'+(i+1),first]);ids.push(c.rows[0].customer_id);
    const a=await db.query("INSERT INTO accounts(account_number,account_type,status,current_balance,available_balance) VALUES($1,'SAVINGS','ACTIVE',$2,$2) RETURNING account_id",['DEMO100'+(i+1),i===0?'10000':'2000']);
    await db.query("INSERT INTO account_holders(account_id,customer_id,holder_type,can_transfer) VALUES($1,$2,'PRIMARY',TRUE)",[a.rows[0].account_id,ids[i]]);
  }
  await db.query("INSERT INTO account_holders(account_id,customer_id,holder_type) SELECT account_id,$1,'JOINT' FROM accounts WHERE account_number='DEMO1001'",[ids[1]]);
}
