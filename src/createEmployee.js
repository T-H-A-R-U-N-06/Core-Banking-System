import { randomBytes } from 'node:crypto';
import { pool } from './config/database.js';
import { createStaff } from './staffApi.js';
export const createEmployee=(db,options)=>createStaff(db,{...options,role:'EMPLOYEE'});
const [email,first_name,last_name]=process.argv.slice(2);
if(email){try{const password='Staff-'+randomBytes(18).toString('base64url');await createEmployee(pool,{email,first_name,last_name,password});console.log('Employee:',email,'Temporary password:',password);}catch(e){console.error(e.message);process.exitCode=1;}finally{await pool.end();}}
