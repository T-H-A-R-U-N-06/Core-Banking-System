import test from 'node:test';
import assert from 'node:assert/strict';
import { loanSchedule,cents } from '../src/loanMath.js';

test('reducing-balance EMI: exact cents, principal conservation, final adjustment',()=>{
 const result=loanSchedule('100000','12',12,'2026-01-31');assert.equal(result.emi,'8884.88');assert.equal(result.schedule[0].due_date,'2026-02-28');assert.equal(result.schedule[1].due_date,'2026-03-31');assert.equal(result.schedule.at(-1).closing_principal,'0.00');assert.equal(result.schedule.reduce((n,r)=>n+cents(r.principal_component),0n),10000000n);assert.equal(result.schedule.reduce((n,r)=>n+cents(r.interest_component),0n),cents(result.total_interest));
 for(const rate of ['0','0.01','36'])for(const months of [1,12,360])for(const amount of ['1000','10000000']){if(amount==='1000'&&rate==='36'&&months===360){assert.throws(()=>loanSchedule(amount,rate,months,'2024-01-31'),/valid repayment/);continue;}const s=loanSchedule(amount,rate,months,'2024-01-31');assert.equal(s.schedule.length,months);assert.equal(s.schedule.at(-1).closing_principal,'0.00');assert.equal(s.schedule.reduce((sum,row)=>sum+cents(row.principal_component),0n),cents(amount));assert.ok(s.schedule.every(row=>cents(row.principal_component)>0n));}
 assert.equal(loanSchedule('1200','0',12,'2026-01-31').emi,'100.00');
 assert.throws(()=>loanSchedule('999','12',12,'2026-01-01'));
 assert.throws(()=>loanSchedule('1000','37',12,'2026-01-01'));
 assert.throws(()=>loanSchedule('1000','12',0,'2026-01-01'));
});
