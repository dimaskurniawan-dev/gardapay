import {test} from 'node:test';
import assert from 'node:assert/strict';
import {externalConfig,parseExternalStatus} from '../providers/shopeepay-connection.mjs';
test('actual gateway config requires separate HTTPS origin and distinct credentials',()=>{
 const env={GARDAPAY_SHOPEEPAY_API_ORIGIN:'https://provider.example.com',GARDAPAY_SHOPEEPAY_API_KEY:'a'.repeat(64),GARDAPAY_SHOPEEPAY_ACCESS_ID:'test.access',GARDAPAY_SHOPEEPAY_ACCESS_SECRET:'b'.repeat(64)};
 assert.equal(externalConfig({}),null);
 assert.equal(externalConfig(env).origin,'https://provider.example.com');
 assert.throws(()=>externalConfig({...env,GARDAPAY_SHOPEEPAY_API_ORIGIN:'http://provider.example.com'}));
 assert.throws(()=>externalConfig({...env,GARDAPAY_SHOPEEPAY_API_ORIGIN:'https://provider.example.com/path'}));
 assert.throws(()=>externalConfig({...env,PUBLIC_ORIGIN:env.GARDAPAY_SHOPEEPAY_API_ORIGIN}));
 assert.throws(()=>externalConfig({...env,GARDAPAY_API_KEY:env.GARDAPAY_SHOPEEPAY_API_KEY}));
 assert.throws(()=>externalConfig({...env,GARDAPAY_SHOPEEPAY_ACCESS_SECRET:''}));
 assert.equal(parseExternalStatus({success:true},{success:true,data:{token_status:'valid'}}),'valid');
 assert.equal(parseExternalStatus({success:true},{success:false}),'not-valid');
 assert.throws(()=>parseExternalStatus({success:false},{success:true,data:{token_status:'valid'}}));
 assert.throws(()=>parseExternalStatus({success:true},{success:true,data:{token_status:'other'}}));
});
