import { fail,money } from './security.js';
export function cents(value){const s=String(value);if(!/^\d+(\.\d{1,4})?$/.test(s))fail(400,'Invalid monetary value.');const [w,f='']=s.split('.');if(f.slice(2).replaceAll('0',''))fail(400,'Only two decimal places supported.');return BigInt(w)*100n+BigInt(f.padEnd(2,'0').slice(0,2));}
export const decimal=n=>`${n/100n}.${String(n%100n).padStart(2,'0')}`;
const round=(n,d)=>(n+d/2n)/d;
export function loanSchedule(principal,annualRate,months,startDate){
 const p=cents(money(String(principal))),m=Number(months);
 if(p<100000n||p>1000000000n)fail(400,'Loan amount must be INR 1,000–10,000,000.');
 if(!Number.isInteger(m)||m<1||m>360)fail(400,'Term must be 1–360 months.');
 if(typeof annualRate!=='string'||!/^\d{1,2}(\.\d{1,2})?$/.test(annualRate))fail(400,'Annual rate must be 0–36 with up to two decimal places.');const rate=cents(annualRate);if(rate>3600n)fail(400,'Annual interest rate cannot exceed 36%.');
 const den=120000n,up=(den+rate)**BigInt(m),down=den**BigInt(m);
 const emi=rate===0n?round(p,BigInt(m)):round(p*rate*up,den*(up-down));
 let balance=p,interestTotal=0n;const rows=[];
 const start=new Date(startDate+'T00:00:00Z');if(!Number.isFinite(start.getTime())||start.toISOString().slice(0,10)!==startDate)fail(400,'Invalid disbursement date.');
 for(let n=1;n<=m;n++){const interest=round(balance*rate,den);let payment=n===m?balance+interest:emi;if(payment>balance+interest)payment=balance+interest;const principalPart=payment-interest;if(principalPart<=0n)fail(400,'These terms cannot produce a valid repayment schedule at paise precision. Choose a shorter term or lower rate.');balance-=principalPart;interestTotal+=interest;
  const date=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+n,1));const last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();date.setUTCDate(Math.min(start.getUTCDate(),last));
  rows.push({installment_number:n,due_date:date.toISOString().slice(0,10),principal_component:decimal(principalPart),interest_component:decimal(interest),amount:decimal(payment),closing_principal:decimal(balance)});
 }
 return {emi:decimal(emi),total_interest:decimal(interestTotal),total_payable:decimal(p+interestTotal),schedule:rows};
}
