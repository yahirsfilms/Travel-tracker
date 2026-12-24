import test from 'node:test';
import assert from 'node:assert/strict';
import {moneyActionCopy,moneyEntryLabel} from '../../iphone-test/money-action-copy.js';
import {migrateState,initializeFund,fundStats} from '../../iphone-test/accounting.js';
import {previewFundChange} from '../../iphone-test/fund-preview.js';
const date='2027-06-01';
const make=()=>{const s=migrateState({revision:0,active:'fictional',trips:[{id:'fictional',name:'Fictional',currency:'USD',zone:'UTC',start:date,end:'2027-06-10',budgets:{daily:100000,hotels:50000,transport:20000,emergency:10000},transactions:[],adjustments:[],reserved:{}}]});initializeFund(s,400000,'USD',{},date);return s;};
test('all three money actions pair unambiguous labels with the existing ledger operation',()=>{
 const s=make(),before=structuredClone(s);
 for(const [mode,title,value,after] of [['deposit','Add money',10000,410000],['withdrawal','Remove money',10000,390000],['reconciliation','Check balance',401000,401000]]){
  const copy=moneyActionCopy(mode),r=previewFundChange(s,{mode,value,date});
  assert.equal(copy.title,title);assert.match(copy.review,/^Review /);assert.equal(copy.confirm,copy.review.replace('Review','Confirm'));
  assert.equal(r.after.actual,after);assert.deepEqual(r.candidate.trips,s.trips);assert.equal(r.candidate.fund.ledger.at(-1).type,mode);
 }
 assert.deepEqual(s,before);assert.equal(fundStats(s).actual,400000);
});
test('counted total and money leaving have distinct instructions; unknown actions fail closed',()=>{
 assert.match(moneyActionCopy('reconciliation').help,/not the difference/);
 assert.match(moneyActionCopy('withdrawal').help,/Add expense/);
 assert.match(moneyActionCopy('deposit').help,/new money/);
 assert.throws(()=>moneyActionCopy('transfer'));assert.throws(()=>moneyActionCopy('__proto__'));
 assert.ok(Object.isFrozen(moneyActionCopy('deposit')));
});
test('history labels translate ledger types without changing stored audit types',()=>{
 assert.equal(moneyEntryLabel('deposit'),'Money added');assert.equal(moneyEntryLabel('withdrawal'),'Money removed');assert.equal(moneyEntryLabel('reconciliation'),'Balance correction');assert.equal(moneyEntryLabel('opening'),'Starting balance');assert.equal(moneyEntryLabel('future-audit-type'),'future-audit-type');
});
