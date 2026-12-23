import express from 'express';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import {q} from './service-db.js';

const router=express.Router();
const secret=()=>{const value=String(process.env.VEGA_SSO_SECRET||'');if(value.length<32)throw new Error('Single sign-on is not configured');return Buffer.from(value)};
const pack=payload=>{const body=Buffer.from(JSON.stringify(payload)).toString('base64url');const sig=crypto.createHmac('sha256',secret()).update(body).digest('base64url');return body+'.'+sig};
function unpack(token,audience){
  try{const [body,sig,extra]=String(token||'').split('.');if(!body||!sig||extra)throw new Error();const expected=crypto.createHmac('sha256',secret()).update(body).digest();const got=Buffer.from(sig,'base64url');if(got.length!==expected.length||!crypto.timingSafeEqual(got,expected))throw new Error();const p=JSON.parse(Buffer.from(body,'base64url').toString());const now=Math.floor(Date.now()/1000);if(p.iss!=='htfo-sso'||p.aud!==audience||!p.sub||!p.jti||!Number.isInteger(p.exp)||p.exp<=now||p.exp>now+90)throw new Error();return p}catch{throw new Error('Sign-in handoff expired or invalid.')}
}
async function ensure(){await q(`CREATE TABLE IF NOT EXISTS service_sso_used(jti text PRIMARY KEY,expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now());`)}
function auth(req,res,next){try{const raw=String(req.get('authorization')||'').replace(/^Bearer\\s+/i,'');if(!raw)return res.status(401).json({error:'Login required'});req.user=jwt.verify(raw,process.env.SERVICE_JWT_SECRET);next()}catch{return res.status(401).json({error:'Session expired or invalid'})}}
router.post('/auth/vega-sso/issue',auth,(req,res)=>{try{const target=String(process.env.VEGA_APP_URL||'').replace(/\\/$/,'');if(!target.startsWith('https://'))return res.status(503).json({error:'VEGA sign-in is not configured'});const token=pack({iss:'htfo-sso',aud:'vega',sub:String(req.user.username),role:String(req.user.role||'staff'),jti:crypto.randomBytes(24).toString('base64url'),iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+60});res.json({url:target+'/#sso='+encodeURIComponent(token)})}catch(e){res.status(503).json({error:e.message})}});
router.post('/auth/vega-sso/exchange',async(req,res)=>{try{await ensure();const p=unpack(req.body?.token,'crm');const u=(await q('SELECT id,username,display_name,role,active FROM service_users WHERE lower(username)=lower($1) LIMIT 1',[p.sub])).rows[0];if(!u?.active)return res.status(403).json({error:'Active Operations employee account required'});const used=await q('INSERT INTO service_sso_used(jti,expires_at) VALUES($1,to_timestamp($2)) ON CONFLICT DO NOTHING RETURNING jti',[p.jti,p.exp]);if(!used.rowCount)return res.status(401).json({error:'Sign-in handoff was already used'});const token=jwt.sign({sub:u.id,username:u.username,name:u.display_name,role:u.role},process.env.SERVICE_JWT_SECRET,{expiresIn:'12h'});res.json({token,user:{id:u.id,username:u.username,name:u.display_name,role:u.role}})}catch(e){res.status(e.message==='Sign-in handoff expired or invalid.'?401:503).json({error:e.message||'Operations sign-in failed'})}});
export default router;
