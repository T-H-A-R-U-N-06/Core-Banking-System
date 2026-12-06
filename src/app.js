import express from "express";
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';
import { pool } from './config/database.js';
import { customerApi } from './customerApi.js';
import { staffApi } from './staffApi.js';

export function createApp(db = pool) {
  const app = express();

  app.disable("x-powered-by");
  if(process.env.TRUST_PROXY_HOPS)app.set('trust proxy',Number(process.env.TRUST_PROXY_HOPS));
  app.use(helmet({contentSecurityPolicy:{directives:{'upgrade-insecure-requests':null}}}));
  app.use(express.json({limit:'3mb'}));

  app.get("/health", (request, response) => {
    response.status(200).json({
      status: "ok",
      service: "core-banking-api"
    });
  });

  app.get('/ready',async(req,res)=>{try{await db.query('SELECT 1 FROM branches LIMIT 1');res.json({status:'ready'});}catch{res.status(503).json({status:'unavailable'});}});
  for(const role of ['EMPLOYEE','MANAGER','ADMIN'])app.use('/api/'+role.toLowerCase(),staffApi(db,role));
  app.use('/api', customerApi(db));
  for(const role of ['customer','employee','manager','admin'])app.use('/'+role,express.static(fileURLToPath(new URL('../public/',import.meta.url)),{index:'index.html'}));
  app.use(express.static(fileURLToPath(new URL('../public/', import.meta.url))));
  app.use((request, response) => {
    response.status(404).json({
      error: "Route not found"
    });
  });

  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    let status = error.status || 500;
    let message = error.status ? error.message : 'Request failed. Please try again.';
    if (error.code === '23505') { status = 409; message = 'A duplicate record or open request already exists.'; }
    if (error.type === 'entity.parse.failed') { status = 400; message = 'Invalid JSON body.'; }
    if (status >= 500) console.error('Request error:',error.code || error.name);
    response.status(status).json({error:message});
  });
  return app;
}
