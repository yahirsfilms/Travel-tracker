import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {reserveProgress,reserveCard} from '../../iphone-test/reserve-card.js';
import {compactDate,transactionTone,fundingLabel,transactionIcon} from '../../iphone-test/transaction-presentation.js';
test('reserve bars represent net spent over assigned, not remaining or unpaid obligations',()=>{
 for(const [spent,assigned,expected] of [[0,50000,0],[5000,40000,12.5],[50000,50000,100],[60000,50000,100],[-1000,50000,0],[0,0,0],[1000,0,100],[1000,-100,100]]){const p=reserveProgress(spent,assigned);assert.equal(p.percent,expected);assert.ok(p.percent>=0&&p.percent<=100);}
 assert.equal(reserveProgress(undefined,5000),null);assert.equal(reserveProgress(Infinity,1),null);
 const html=reserveCard({pool:'hotels',label:'Hotels',amountText:'$300.00',spentText:'$200.00',assignedText:'$500.00',spent:20000,assigned:50000,unpaidText:'$100.00'});
 assert.match(html,/width:40%/);assert.match(html,/40% of assigned budget spent/);assert.match(html,/\$100.00 unpaid/);assert.equal((html.match(/<button/g)||[]).length,1);
});
test('deductions, received refunds and zero amounts have distinct semantic transaction colors',()=>{
 assert.equal(transactionTone(20000),'expense-amount');assert.equal(transactionTone(-20000),'refund-amount');assert.equal(transactionTone(0),'neutral-amount');assert.equal(transactionTone(-0),'neutral-amount');
});
test('compact dates preserve the calendar day across zones and show a different year',()=>{
 assert.equal(compactDate('2026-11-16',2026),'Nov 16');assert.equal(compactDate('2025-11-16',2026),'Nov 16, 2025');assert.equal(compactDate('unknown',2026),'unknown');
});
test('compact funding labels and category icons do not alter original category/notes',()=>{
 const record={category:'Food & drink',note:'Full original description',base:20000,pool:'daily'},before=structuredClone(record);
 assert.equal(fundingLabel(record.pool),'Daily');assert.equal(fundingLabel('transport'),'Transport');assert.equal(fundingLabel('custom','Custom budget'),'Custom budget');assert.match(transactionIcon(record.category,record.pool),/<svg/);assert.deepEqual(record,before);
 assert.notEqual(transactionIcon('Food & drink','daily'),transactionIcon('Accommodation','hotels'));assert.notEqual(transactionIcon('Local transport','transport'),transactionIcon('Clothes','shopping'));
 assert.doesNotMatch(transactionIcon('<script>','daily'),/<script>/);
});
const css=readFileSync(new URL('../../iphone-test/style.css',import.meta.url),'utf8');
function tokens(dark){const map={};for(const m of css.matchAll(/:root(\[data-dark=true\])?\{([^}]+)\}/g)){if(m[1]&&!dark)continue;for(const [,k,v] of m[2].matchAll(/(--[\w-]+):([^;{}]+)/g))map[k]=v.trim();}return k=>{let v=map[k];for(let i=0;i<8&&v?.startsWith('var(');i++)v=map[v.slice(4,-1)];return v;};}
function lum(hex){let h=hex.slice(1);if(h.length===3)h=[...h].map(x=>x+x).join('');const a=h.match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*a[0]+.7152*a[1]+.0722*a[2];}
function contrast(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
for(const dark of [false,true])test(`${dark?'Dark':'Light'} body text and financial colors meet normal-text contrast`,()=>{
 const t=tokens(dark);for(const bg of ['--bg','--surface'])for(const fg of ['--ink','--muted','--positive','--negative','--pending','--transport','--allocation'])assert.ok(contrast(t(fg),t(bg))>=4.5,`${fg} on ${bg}: ${contrast(t(fg),t(bg))}`);
 assert.ok(contrast(t('--action-ink'),t('--action-bg'))>=4.5);assert.ok(contrast(t('--hero-text'),t('--hero-bg'))>=4.5);assert.ok(contrast(t('--hero-negative'),t('--hero-bg'))>=4.5);
});
test('compact reserve money removes only whole-unit trailing zeros, never fractional value',async()=>{const {compactReserveMoney}=await import('../../iphone-test/reserve-card.js');assert.equal(compactReserveMoney('$500.00'),'$500');assert.equal(compactReserveMoney('$500.05'),'$500.05');assert.equal(compactReserveMoney('MX$1,234.50'),'MX$1,234.50');assert.equal(compactReserveMoney('¥700.00'),'¥700');});
