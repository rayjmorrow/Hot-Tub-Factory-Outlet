import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUBBLES_STEPS, dueAt, renderBubblesStep } from './crm-bubbles-templates.js';
import { settings, enrollmentAllowed, shouldStop } from './crm-bubbles-policy.js';
const env={CRM_BUBBLES_MODE:'enabled',CRM_BUBBLES_FROM_EMAIL:'steve@example.com',CRM_BUBBLES_POSTAL_ADDRESS:'Test mailing address',CRM_BUBBLES_GHL_DISABLED:'true',CRM_BUBBLES_CUTOVER_AT:'2026-12-19T15:00:00Z'};
const lead={email:'prospect@example.com',tags:['website-lead'],received_at:'2026-12-19T15:00:01Z'};
test('ten messages retain the original five days and complete the fifteen-day campaign',()=>{
 assert.equal(BUBBLES_STEPS.length,10);
 assert.deepEqual(BUBBLES_STEPS.map(x=>x.day),[0,1,2,3,4,6,8,10,12,14]);
 assert.deepEqual(BUBBLES_STEPS.slice(0,5).map(x=>x.title),['Welcome','What Matters Most','Jet Count','Your Backyard','Buy Local']);
 assert.equal(dueAt('2026-12-19T15:00:00Z',10).toISOString(),'2027-01-02T15:00:00.000Z');
});
test('every message personalizes greeting, supplies Bubbles signature, has a subject',()=>{
 for(let i=1;i<=10;i++){
  const m=renderBubblesStep(i,'Test');
  assert.ok(m.body.startsWith('Hi Test,'));
  assert.ok(m.body.includes('Bubbles\nHot Tub Factory Outlet'));
  assert.ok(m.subject.trim());assert.ok(!m.body.includes('{FirstName}'));
 }
 assert.equal(renderBubblesStep(1,'').subject,'I got your hot tub request, there!');
 assert.ok(!renderBubblesStep(1,'Test',{duckBucksEligible:false}).body.includes("You've earned them"));
});
test('default mode is paused; live requires verified cutover, postal address, sender',()=>{
 assert.equal(settings({}).mode,'paused');
 assert.equal(settings(env).mode,'enabled');
 for(const change of [{CRM_BUBBLES_GHL_DISABLED:'false'},{CRM_BUBBLES_CUTOVER_AT:''},{CRM_BUBBLES_POSTAL_ADDRESS:''},{CRM_BUBBLES_FROM_EMAIL:''}])assert.equal(settings({...env,...change}).mode,'paused');
});
test('enrollment blocks old leads, manual/imported tags, invalid recipient, paused mode',()=>{
 const cfg=settings(env);
 assert.equal(enrollmentAllowed(lead,cfg),true);
 assert.equal(enrollmentAllowed({...lead,received_at:'2026-12-19T14:59:59Z'},cfg),false);
 assert.equal(enrollmentAllowed({...lead,tags:[]},cfg),false);
 assert.equal(enrollmentAllowed({...lead,email:''},cfg),false);
 assert.equal(enrollmentAllowed(lead,settings({})),false);
});
test('test mode strictly limits recipients',()=>{
 const cfg=settings({...env,CRM_BUBBLES_MODE:'test',CRM_BUBBLES_TEST_EMAILS:'prospect@example.com'});
 assert.equal(cfg.mode,'test');assert.equal(enrollmentAllowed(lead,cfg),true);
 assert.equal(enrollmentAllowed({...lead,email:'other@example.com'},cfg),false);
 assert.equal(settings({...env,CRM_BUBBLES_MODE:'test',CRM_BUBBLES_TEST_EMAILS:''}).mode,'paused');
});
test('contact stages halt sequence',()=>{
 for(const pipeline_stage of ['Two Way Conversation','Appointment Set','Showroom Visit','Quoted','Won','Lost','Sold'])assert.equal(shouldStop({pipeline_stage}),true);
 assert.equal(shouldStop({pipeline_stage:'New Lead'}),false);
 assert.equal(shouldStop({pipeline_stage:'Attempted Contact'}),false);
 assert.equal(shouldStop({deleted_at:'2026-12-19'}),true);
});
