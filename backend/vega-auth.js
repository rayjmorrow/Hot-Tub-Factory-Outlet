import {randomUUID} from 'node:crypto';
import jwt from 'jsonwebtoken';
import {q} from './service-db.js';
import {allowedRead,allowedAction,matchesSecret} from './vega-policy.js';

let schemaPromise;
function ensureSchema(){
  schemaPromise ??= q(`CREATE TABLE IF NOT EXISTS vega_api_audit(
    id bigserial PRIMARY KEY,
    request_id uuid NOT NULL,
    actor_user_id bigint,
    actor_username text,
    method text NOT NULL,
    path text NOT NULL,
    status integer,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS vega_api_audit_created_idx ON vega_api_audit(created_at DESC);
  CREATE INDEX IF NOT EXISTS vega_api_audit_actor_idx ON vega_api_audit(actor_username,created_at DESC);`)
    .catch(error=>{schemaPromise=undefined;throw error});
  return schemaPromise;
}

export default async function vegaAuth(req,res,next){
  const received=req.get('x-vega-service-token');
  if(!received)return next();
  const expected=String(process.env.VEGA_SERVICE_TOKEN||'');
  if(!matchesSecret(received,expected))return res.status(401).json({error:'Invalid VEGA service credential'});
  const isRead=req.method==='GET'&&allowedRead(req.path);
  const isConfirmedAction=allowedAction(req.method,req.path,req.get('x-vega-action-confirmed'));
  if(!isRead&&!isConfirmedAction)return res.status(403).json({error:'VEGA action is not enabled or confirmed'});
  const actor=String(req.get('x-vega-actor')||'').trim();
  if(!actor)return res.status(400).json({error:'VEGA actor is required'});
  try{
    await ensureSchema();
    const user=(await q(`SELECT id,username,display_name,role FROM service_users
      WHERE active=true AND lower(username)=lower($1) LIMIT 1`,[actor])).rows[0];
    if(!user)return res.status(403).json({error:'Active CRM employee account required'});
    const secret=String(process.env.SERVICE_JWT_SECRET||'');
    if(!secret)return res.status(503).json({error:'CRM authentication is unavailable'});
    const requestId=/^[0-9a-f-]{36}$/i.test(String(req.get('x-vega-request-id')||''))
      ?String(req.get('x-vega-request-id')):randomUUID();
    req.headers.authorization='Bearer '+jwt.sign({
      sub:user.id,username:user.username,name:user.display_name,role:user.role,
      source:'vega',request_id:requestId
    },secret,{expiresIn:'2m',issuer:'htfo-vega-gateway'});
    res.setHeader('x-vega-request-id',requestId);
    res.on('finish',()=>q(`INSERT INTO vega_api_audit(request_id,actor_user_id,actor_username,method,path,status)
      VALUES($1,$2,$3,$4,$5,$6)`,[requestId,user.id,user.username,req.method,req.path,res.statusCode])
      .catch(error=>console.error('VEGA audit write failed',error.message)));
    next();
  }catch(error){
    console.error('VEGA gateway error',error.message);
    res.status(503).json({error:'VEGA gateway is temporarily unavailable'});
  }
}

