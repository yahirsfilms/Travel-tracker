import test from 'node:test';import assert from 'node:assert/strict';import {dailyHero} from '../../iphone-test/daily-presentation.js';
test('overspending is primary instead of clamping the hero to zero',()=>{const s={spent:29500,allowance:24000,safeToday:0,status:'In progress'},copy=structuredClone(s);assert.deepEqual(dailyHero(s),{kind:'over',label:"Over today's allowance",amount:5500,suffix:' over'});assert.deepEqual(s,copy);});
test('zero funded capacity does not invent overspending; closed and upcoming trips stay distinct',()=>{assert.equal(dailyHero({spent:0,allowance:10000,safeToday:0,status:'In progress'}).amount,0);assert.equal(dailyHero({spent:50000,allowance:0,safeToday:0,status:'Closed'}).kind,'complete');assert.equal(dailyHero({spent:0,allowance:10000,safeToday:0,status:'Upcoming'}).kind,'upcoming');});
import {dailyProgress} from '../../iphone-test/daily-presentation.js';
import {readFileSync} from 'node:fs';
test('daily progress has accessible zero, partial, approaching, full and over states',()=>{
 for(const [spent,percent,tone,text] of [[0,0,'safe','0% of daily allowance used'],[5000,25,'safe','25% of daily allowance used'],[16000,80,'near','80% of daily allowance used'],[19999,99.995,'near','99% of daily allowance used'],[20000,100,'over','Daily allowance fully used'],[25500,100,'over','Daily allowance exceeded']]){
  const s={spent,allowance:20000};const before=structuredClone(s);const p=dailyProgress(s);assert.ok(Math.abs(p.percent-percent)<.00001);assert.equal(p.tone,tone);assert.equal(p.text,text);assert.deepEqual(s,before);
 }
});
test('zero/negative allowance, refunds, and extreme amounts never produce invalid widths',()=>{
 for(const s of [{spent:0,allowance:0},{spent:100,allowance:0},{spent:100,allowance:-10},{spent:-100,allowance:200},{spent:Number.MAX_SAFE_INTEGER,allowance:1},{spent:NaN,allowance:Infinity}]){
 const p=dailyProgress(s);assert.ok(Number.isFinite(p.percent)&&p.percent>=0&&p.percent<=100);assert.ok(p.text.length);
 }
 assert.equal(dailyProgress({spent:100,allowance:0}).percent,100);
 assert.equal(dailyProgress({spent:-100,allowance:200}).percent,0);
});
test('corrections/refunds recompute presentation from the current canonical summary',()=>{
 assert.equal(dailyProgress({spent:25500,allowance:20000}).tone,'over');
 assert.equal(dailyProgress({spent:18000,allowance:20000}).tone,'near');
 assert.equal(dailyProgress({spent:5000,allowance:20000}).tone,'safe');
});
test('planned fixed limits do not substitute for funded safe spending capacity',()=>{
 const s={spent:0,allowance:20000,safeToday:0,shortfall:20000,fixed:{},status:'In progress'};
 assert.equal(dailyHero(s).amount,0);assert.equal(dailyProgress(s).percent,0);
});
test('progress works on equivalent Rolling and Fixed canonical fields without changing modes',()=>{
 const s={spent:18000,allowance:20000};assert.deepEqual(dailyProgress({...s,fixed:{}}),dailyProgress({...s,fixed:null}));
});
test('daily markup retains accessible state, funded warning and read-only preview',()=>{
 const source=readFileSync(new URL('../../iphone-test/app.js',import.meta.url),'utf8');
 assert.ok(source.includes('aria-valuetext="${esc(progress.text)}"'));
 assert.ok(source.includes("s.shortfall?'projection-unfunded':'projection-funded'"));
 assert.ok(source.includes('Future daily limits need funding'));
 assert.ok(source.includes('What if I spend more?'));
 assert.ok(source.includes('I checked the file in Files'));
});
import {migrateState,initializeFund,saveExpense,fundStats,makeBackup,parseBackup,restoreBackup} from '../../iphone-test/accounting.js';
import {activateFixedBudget,fixedMove} from '../../iphone-test/fixed-budget.js';
import {dailyOutlook} from '../../iphone-test/daily-clarity.js';
for(const mode of ['Rolling','Fixed'])test(`${mode} visual state follows canonical purchase, correction, refund and allocation without duplicate cash`,()=>{
 const date='2027-06-01',instant=Date.parse(date+'T12:00Z');let s=migrateState({revision:0,active:'fictional-visual',trips:[{id:'fictional-visual',name:'Fictional visual',currency:'USD',zone:'UTC',start:date,end:'2027-06-10',budgets:{daily:200000,hotels:70000,transport:20000,emergency:10000},transactions:[],adjustments:[],reserved:{}}]});initializeFund(s,500000,'USD',{},date);
 if(mode==='Fixed')s=activateFixedBudget(s,{tripId:s.active,start:date,target:20000,asOf:date,instant});
 const record=amount=>({id:'purchase',date,amount,base:amount,currency:'USD',rate:1,pool:'daily',...(mode==='Fixed'?{fundingSource:'daily'}:{}),category:'Food & drink',note:'Fictional visual lifecycle'});
 saveExpense(s.trips[0],record(25500),undefined,date);assert.equal(dailyProgress(dailyOutlook(s,s.active,date,{instant})).tone,'over');assert.equal(fundStats(s).actual,474500);
 saveExpense(s.trips[0],record(18000),'purchase',date);assert.equal(dailyProgress(dailyOutlook(s,s.active,date,{instant})).tone,'near');assert.equal(fundStats(s).actual,482000);
 saveExpense(s.trips[0],{...record(-13000),id:'refund',refundOf:'purchase'},undefined,date);assert.equal(dailyProgress(dailyOutlook(s,s.active,date,{instant})).tone,'safe');assert.equal(fundStats(s).actual,495000);
 if(mode==='Fixed'){const cash=fundStats(s).actual;s=fixedMove(s,{id:'move',date,from:'unassigned',to:'hotels',amount:1000,note:'Fictional allocation'},date);assert.equal(fundStats(s).actual,cash);}
 const backup=parseBackup(makeBackup(s));assert.deepEqual(backup.trips,s.trips);const empty=migrateState({revision:0,trips:[],active:null});const recovered=restoreBackup(empty,makeBackup(s),'full');assert.equal(fundStats(recovered).actual,495000);assert.deepEqual(recovered.trips,s.trips);
});
