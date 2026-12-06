import { randomBytes } from 'node:crypto';
import { pool } from './config/database.js';
import { createStaff } from './staffApi.js';
try{const [email,first_name='Bank',last_name='Admin']=process.argv.slice(2);if(!email)throw new Error('Usage: npm run admin:create -- admin@example.test First Last');if((await pool.query("SELECT 1 FROM users u JOIN roles r USING(role_id) WHERE role_name='ADMIN'")).rowCount)throw new Error('An admin already exists. Bootstrap is disabled.');const password='Admin-'+randomBytes(18).toString('base64url');await createStaff(pool,{role:'ADMIN',email,first_name,last_name,password});console.log('Admin:',email);console.log('Temporary password (save privately):',password);}catch(e){console.error(e.message);process.exitCode=1;}finally{await pool.end();}
