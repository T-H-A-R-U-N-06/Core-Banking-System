import test from 'node:test';
import assert from 'node:assert/strict';
import { money, hashPassword, verifyPassword } from '../src/security.js';
test('money is exact decimal text; invalid amounts are rejected',()=>{
  assert.equal(money('0.01'),'0.01');assert.equal(money('10'),'10.00');assert.equal(money('10.1'),'10.10');
  for(const value of [0,1,'0','-1','1e3','1.001','01','NaN','Infinity','10000000000'])assert.throws(()=>money(value));
});
test('password hashes are salted and preserve whitespace',async()=>{
  const password=' A long password! ';
  const a=await hashPassword(password),b=await hashPassword(password);
  assert.notEqual(a,b);assert.equal(await verifyPassword(password,a),true);assert.equal(await verifyPassword(password.trim(),a),false);
});
