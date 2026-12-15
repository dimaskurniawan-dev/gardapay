import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createSecurity} from '../security.mjs';
test('session scope, revocation, origin, bounded login rate, redacted audit',()=>{
 const db=new DatabaseSync(':memory:');const sec=createSecurity(db,new URL('https://pay.example.com'));
 const response=()=>({value:'',setHeader(k,v){this.value=v;}});
 const a=response(),b=response();sec.issue(a);sec.issue(b);
 assert.match(a.value,/HttpOnly/);assert.match(a.value,/Secure/);assert.match(a.value,/SameSite=Strict/);
 const req=r=>({headers:{cookie:r.value.split(';')[0]}});
 assert.equal(sec.authenticated(req(a)),true);assert.equal(sec.authenticated(req(b)),true);
 assert.equal(sec.sameOrigin({headers:{origin:'https://evil.example','x-gardapay-admin':'1'}}),false);
 assert.equal(sec.sameOrigin({headers:{origin:'https://pay.example.com','x-gardapay-admin':'1'}}),true);
 sec.revokeOthers(req(a));assert.equal(sec.authenticated(req(b)),false);assert.equal(sec.authenticated(req(a)),true);
 sec.revoke(req(a),response());assert.equal(sec.authenticated(req(a)),false);
 for(let i=0;i<10;i++)assert.equal(sec.allow('login'),true);assert.equal(sec.allow('login'),false);
 sec.audit('admin.login');assert.equal(sec.overview()[0].action,'admin.login');assert.equal(sec.overview()[0].target,null);db.close();
});
