import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { randomBytes } from 'node:crypto';

// Default tests use an isolated, in-memory PostgreSQL engine. Transactions are
// queued: this exercises SQL and rollback, not real multi-connection locking.
// TEST_DATABASE_URL enables the same tests against your disposable *_test DB.
export async function testDatabase() {
  if (process.env.TEST_DATABASE_URL) {
    const admin=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
    const name=(await admin.query('SELECT current_database() AS name')).rows[0].name;
    if (!name.endsWith('_test')) { await admin.end(); throw new Error('TEST_DATABASE_URL must target a database ending _test.'); }
    const schema='bank_test_'+randomBytes(8).toString('hex');
    await admin.query(`CREATE SCHEMA ${schema}`);
    const db=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema},public`});
    return {db,close:async()=>{await db.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();}};
  }
  const engine=new PGlite({parsers:{20:String,1700:String}});
  await engine.waitReady;
  let tail=Promise.resolve();
  async function acquire(){const before=tail;let release;tail=new Promise(r=>release=r);await before;return release;}
  async function query(sql,params){
    if (!params && sql.split(';').filter(s=>s.trim()).length>1) {
      const results=await engine.exec(sql);return results.map(r=>({...r,rowCount:r.rowCount??r.affectedRows}));
    }
    const r=await engine.query(sql,params);return {...r,rowCount:r.rowCount??r.affectedRows};
  }
  const db={connect:async()=>{const release=await acquire();return {query,release};},
    query:async(sql,params)=>{const release=await acquire();try{return await query(sql,params);}finally{release();}}};
  return {db,close:()=>engine.close()};
}
