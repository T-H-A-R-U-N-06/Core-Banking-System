import 'dotenv/config';
import { readFileSync } from 'node:fs';
import pg from 'pg';
export function createPool(){
 const config=process.env.DATABASE_URL?{connectionString:process.env.DATABASE_URL}:{host:process.env.DB_HOST||'localhost',port:Number(process.env.DB_PORT||5432),database:process.env.DB_NAME,user:process.env.DB_USER,password:process.env.DB_PASSWORD};
 if(process.env.DB_SSL==='true')config.ssl={rejectUnauthorized:true,...(process.env.DB_SSL_CA_FILE?{ca:readFileSync(process.env.DB_SSL_CA_FILE,'utf8')}:{})};
 const pool=new pg.Pool({...config,max:10,connectionTimeoutMillis:5000,idleTimeoutMillis:30000});pool.on('error',e=>console.error('Database connection error:',e.code||'UNKNOWN'));return pool;
}
export const pool=createPool();
export async function transaction(db,work){const client=await db.connect();try{await client.query('BEGIN');const value=await work(client);await client.query('COMMIT');return value;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}}
