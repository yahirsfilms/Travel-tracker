// Canonical-ledger adapter for explicitly activated V4 coordination.
// Stored plans contain no cash transactions: every projection derives them from
// the original ledger and the immutable V3 transition snapshot.
import {uid,dayNumber,dateInZone} from './core.js';
import {validateState,parseBackup,makeBackup,fundStats,fundValue,bookingStatus} from './accounting.js';
import {fixedProjection} from './fixed-budget.js';
import {createPlan,setFutureTarget,ENVELOPES} from './planning.js';
import {createMultiTrip,projectMultiTrip,moveMultiBudget,reverseMultiMove,materializeTrip} from './multi-trip-planning.js';
import {advanceClock,inspectClock,acknowledgeClock} from './planning-clock.js';
const sum=xs=>xs.reduce((n,x)=>n+x,0),need=(ok,m)=>{if(!ok)throw Error(m);};
const raw=s=>{const n={...s,schemaVersion:2};delete n.coordination;delete n.fixedBudget;return n;};
export function coordinatedContext(s,id=s.active){const t=s.coordination.book.trips.find(t=>t.id===id)||s.coordination.book.trips.find(t=>!t.plan.archived)||s.coordination.book.trips[0];return {tripId:t.id,plan:t.plan,baseline:s.coordination.baseline};}
export function activateCoordination(source,{instant=Date.now(),reason='Enable shared trip planning'}={}){
 validateState(source);need(source.schemaVersion===3&&!source.coordination,'Start from a verified V3 fixed notebook.');need(reason.trim(),'Enter a transition reason.');
 const date=dateInZone(source.fixedBudget.plan.zone,instant),x=fixedProjection(source,date,{instant});need(!x.clock?.review&&!x.uncovered&&!x.commitmentShortfall&&!x.dailyFundingShortfall,'Resolve clock review or funding shortages before enabling multiple trips.');
 need(source.trips.filter(t=>t.included).every(t=>t.currency===source.fund.currency&&t.fundRate===1),'Live planning currencies must match the shared fund. Source records remain unchanged.');
 const book=createMultiTrip({id:uid(),currency:source.fund.currency,cash:x.actual});
 for(const t of source.trips.filter(t=>t.included)){
  const primary=t.id===source.fixedBudget.tripId,day=dateInZone(t.zone,instant),activationDate=t.end<day?day:t.start>day?t.start:day,end=t.end<activationDate?activationDate:t.end;
  const opening=primary?{...x.balances,unassigned:0}:{},target=primary?(x.days.find(d=>d.date===activationDate)?.target||0):0;
  const p=createPlan({id:t.id,start:t.start,end,activationDate,zone:t.zone,currency:t.currency,target,opening});p.originalTarget=primary?source.fixedBudget.plan.originalTarget:t.originalTarget;
  p.openingDaySpent=primary&&day===activationDate?x.spentToday:0;p.fundingDates=primary?x.days.filter(d=>d.date>=activationDate).map(d=>({date:d.date,amount:d.entitlement})):[];
  if(primary)p.targets=[{date:activationDate,amount:target},...source.fixedBudget.plan.targets.filter(d=>d.date>activationDate)];
  p.clock={instant,date:day,zone:t.zone};p.audit=[{type:'coordination enabled',date:day,reason}];if(t.closed)p.archived={date:t.closedDate||day,reason:'Preserved archived trip'};
  book.trips.push({id:t.id,name:t.name,plan:p,preserved:{budgets:structuredClone(t.budgets),adjustments:structuredClone(t.adjustments),opening:structuredClone(p.opening),start:t.start,end:t.end,zone:t.zone},originalActivation:primary?source.fixedBudget.plan.activationDate:activationDate,priorEarnedSavings:primary?x.earnedSavings:0,historicalDays:primary?x.days.filter(d=>d.date<activationDate).map(d=>({date:d.date,entitlement:d.entitlement,spent:d.spent})):[]});
 }
 const next=structuredClone(source);next.schemaVersion=4;next.coordination={version:1,transition:{instant,tripId:source.fixedBudget.tripId,reason},baseline:makeBackup(source),book};validateCoordinatedState(next);return next;
}
function originDate(x,originals){if(x.refundOf)return originals.find(a=>a.id===x.refundOf)?.date||x.date;if(x.base<0&&x.bookingId)return originals.filter(a=>a.bookingId===x.bookingId&&a.base>0).map(a=>a.date).sort()[0]||x.date;return x.date;}
function classify(entry,x,originals){
 if(x.base<0&&!x.bookingId&&!x.refundOf)return {envelope:'unassigned'};
 const pool=x.fundingSource||x.pool;if(pool!=='daily')return {envelope:pool};const d=originDate(x,originals);
 // A booking refund does not identify which of several payment days it repays.
 // Keep ambiguous cash in Daily backing; never guess a past day's savings.
 if(x.base<0&&x.bookingId&&new Set(originals.filter(a=>a.bookingId===x.bookingId&&a.base>0).map(a=>a.date)).size>1)return {envelope:'daily',cashOnly:true,unsettledBookingRefund:true};
 if(d<entry.originalActivation)return {envelope:x.bookingId?'daily':'unassigned',cashOnly:!!x.bookingId};
 return d<entry.plan.activationDate?{envelope:'daily',historicalDay:d}:{envelope:'daily'};
}
export function deriveCoordinatedBook(s){
 const c=s.coordination,b=structuredClone(c.book),baseline=parseBackup(c.baseline);let sharedSpending=0;
 for(const entry of b.trips){const t=s.trips.find(t=>t.id===entry.id),old=baseline.trips.find(t=>t.id===entry.id),p=entry.plan,seen=new Set(),historical=new Map();p.transactions=[];p.priorPurchases=[];p.commitments=t.bookings.filter(x=>!x.estimated).map(x=>({id:x.id,envelope:x.pool,unpaid:bookingStatus(t,x).unpaid})).filter(x=>x.unpaid);
  const emit=(id,x,amount,envelope,date=x.date,referenceDate=date)=>{if(!amount)return;let refundOf;if(amount<0){refundOf='reference:'+id;p.priorPurchases.push({id:refundOf,date:referenceDate,amount:-amount,envelope});}p.transactions.push({id,date,amount,envelope,refundOf,category:x.category,note:x.note,kind:'canonical'});};
  const add=(id,x,amount,originals)=>{if(!amount)return;const source=classify(entry,x,originals);if(source.envelope==='unassigned'){sharedSpending+=amount;return;}if(source.historicalDay){historical.set(source.historicalDay,(historical.get(source.historicalDay)||0)+amount);return;}
   const date=source.unsettledBookingRefund?new Date((dayNumber(p.activationDate)-1)*86400000).toISOString().slice(0,10):source.cashOnly?originDate(x,originals):x.date,refDate=source.unsettledBookingRefund?date:source.envelope==='daily'?originDate(x,originals):date;emit(id,x,amount,source.envelope,date,refDate);
  };
  for(const x of t.transactions){seen.add(x.id);const before=old?.transactions.find(a=>a.id===x.id);
   if(before){if(before.base===x.base&&before.date===x.date&&(before.fundingSource||before.pool)===(x.fundingSource||x.pool)&&before.refundOf===x.refundOf&&before.bookingId===x.bookingId&&originDate(before,old.transactions)===originDate(x,t.transactions))continue;add(t.id+':reverse:'+x.id,before,-before.base,old.transactions);add(t.id+':replace:'+x.id,x,x.base,t.transactions);}
   else add(t.id+':cash:'+x.id,x,x.base,t.transactions);
  }
  for(const x of old?.transactions||[])if(!seen.has(x.id))add(t.id+':removed:'+x.id,x,-x.base,old.transactions);
  let earnedAdjustment=0;for(const [day,delta]of historical){const original=entry.historicalDays?.find(d=>d.date===day);need(original,'Missing preserved historical daily entitlement.');const beforeEarned=Math.max(0,original.entitlement-original.spent),afterEarned=Math.max(0,original.entitlement-Math.max(0,original.spent+delta)),savedSpend=beforeEarned-afterEarned;earnedAdjustment-=savedSpend;emit(t.id+':historical-saving:'+day,{category:'Earlier daily correction',note:''},savedSpend,'savings',p.activationDate);emit(t.id+':historical-cash:'+day,{category:'Earlier daily backing correction',note:''},delta-savedSpend,'daily',day);}
  entry.effectivePriorEarnedSavings=(entry.priorEarnedSavings||0)+earnedAdjustment;
 }
 // Opening cash already reflects pre-coordination purchases. Fold the removed
 // trip's opening spending into the shared offset once its plan is gone.
 const removedOpeningSpending=sum(baseline.trips
  .filter(t=>t.included&&!s.trips.some(current=>current.id===t.id))
  .map(t=>sum(t.transactions.map(x=>fundValue(t,x.base)))));
 const deposit=sum(s.fund.ledger.map(x=>x.amount))-sum(baseline.fund.ledger.map(x=>x.amount));
 const sharedDifference=deposit+removedOpeningSpending-sharedSpending;
 b.ledger=[];
 if(sharedDifference)b.ledger.push({id:'canonical-shared-difference',date:b.trips[0].plan.activationDate,amount:sharedDifference,note:'Derived canonical cash difference'});
 return b;
}
export function coordinatedProjection(s,{dates,instant}={}){
 const b=deriveCoordinatedBook(s),clocks={};dates={...dates};for(const t of b.trips){const clock=instant!==undefined?inspectClock(t.plan,instant):t.plan.clockReview?{review:true,date:t.plan.clock.date,...t.plan.clockReview}:null;clocks[t.id]=clock;dates[t.id]=clock?clock.date:dates[t.id]||t.plan.clock?.date||t.plan.activationDate;}
 const x=projectMultiTrip(b,dates,{actual:fundStats(raw(s)).actual});x.book=b;x.dates=dates;x.clocks=clocks;x.balances=Object.fromEntries(ENVELOPES.map(p=>[p,p==='unassigned'?x.sharedUnassigned:sum(Object.values(x.views).map(v=>v.balances[p]))]));return x;
}
export function coordinatedTripView(s,date,{instant,tripId=s.active}={}){
 const ctx=coordinatedContext(s,tripId),g=coordinatedProjection(s,{instant,dates:{[ctx.tripId]:date}}),v=g.views[ctx.tripId],entry=g.book.trips.find(t=>t.id===ctx.tripId);
 const transferable=Object.fromEntries(ENVELOPES.map(p=>[p,p==='unassigned'?g.availableToAllocate:Math.max(0,v.transferable[p]-(g.uncovered-v.uncovered)-(g.commitmentShortfall-v.commitmentShortfall))]));
 return {...v,actual:g.actual,savingsAvailable:transferable.savings,balances:{...v.balances,unassigned:g.sharedUnassigned},transferable,earnedSavings:v.earnedSavings+(entry.effectivePriorEarnedSavings??entry.priorEarnedSavings??0),clock:g.clocks[ctx.tripId],plan:materializeTrip(g.book,entry),global:g};
}
export function validateCoordinatedState(s){
 need(s.schemaVersion===4&&s.coordination?.version===1&&s.fixedBudget,'Unsupported coordinated notebook.');validateState(raw(s));const c=s.coordination;need(c.baseline?.version===3,'Keep the original V3 transition snapshot.');const base=parseBackup(c.baseline);
 need(Number.isFinite(c.transition?.instant)&&c.transition.tripId===base.fixedBudget.tripId,'Missing original coordination boundary.');
 need(JSON.stringify(s.fixedBudget)===JSON.stringify(base.fixedBudget),'Preserve the original fixed-budget recovery history.');
 const boundary=dateInZone(base.fixedBudget.plan.zone,c.transition.instant),initial=fixedProjection(base,boundary,{instant:c.transition.instant});
 need(c.book.openingCash===fundStats(base).actual&&c.book.currency===s.fund.currency,'Original shared cash or currency was changed.');need(c.book.ledger.length===0,'Canonical cash is derived, never duplicated.');
 const live=s.trips.filter(t=>t.included);need(live.length===c.book.trips.length&&live.length>0,'Every live trip must have exactly one plan.');
 for(const e of c.book.trips){const t=live.find(t=>t.id===e.id);need(t&&t.currency===s.fund.currency&&t.fundRate===1,'Trip currency differs from shared planning currency.');need(e.plan.transactions.length===0&&e.plan.transfers.length===0&&e.plan.commitments.length===0&&!(e.plan.priorPurchases?.length),'Canonical purchases, commitments and paired transfers are derived, never duplicated.');
  const primary=e.id===c.transition.tripId,expectedOpening=Object.fromEntries(ENVELOPES.map(p=>[p,primary&&p!=='unassigned'?initial.balances[p]:0]));
  need(JSON.stringify(e.plan.opening)===JSON.stringify(expectedOpening),'Opening budgets must match the verified transition snapshot.');
  if(primary){const original=base.trips.find(t=>t.id===e.id),activationDate=original.end<boundary?boundary:original.start>boundary?original.start:boundary;need(e.plan.activationDate===activationDate&&e.originalActivation===base.fixedBudget.plan.activationDate&&e.plan.start===original.start,'Keep the original daily savings boundary.');need(e.plan.openingDaySpent===(boundary===activationDate?initial.spentToday:0)&&e.plan.originalTarget===base.fixedBudget.plan.originalTarget,'Preserve the original daily limit and spending boundary.');need(e.priorEarnedSavings===initial.earnedSavings&&JSON.stringify(e.historicalDays)===JSON.stringify(initial.days.filter(d=>d.date<activationDate).map(d=>({date:d.date,entitlement:d.entitlement,spent:d.spent}))),'Preserve historical daily entitlements and earned savings.');need(JSON.stringify(t.budgets)===JSON.stringify(original.budgets)&&JSON.stringify(t.adjustments)===JSON.stringify(original.adjustments),'Keep original pre-transition allocation history.');}
  need(JSON.stringify(e.plan.opening)===JSON.stringify(e.preserved.opening)&&JSON.stringify(t.budgets)===JSON.stringify(e.preserved.budgets)&&JSON.stringify(t.adjustments)===JSON.stringify(e.preserved.adjustments),'Use coordinated moves rather than changing preserved allocations.');need(t.start===e.preserved.start&&t.end===e.preserved.end&&t.zone===e.plan.zone,'Use coordinated date controls.');need(!!t.closed===!!e.plan.archived,'Use audited archive/reopen controls.');need(['daily','hotels','transport','emergency'].every(p=>!(t.reserved?.[p]>0)),'Use linked bookings instead of loose holds.');for(const x of t.transactions){need(!x.fundingSource||ENVELOPES.includes(x.fundingSource),'Invalid funding source.');if(x.refundOf){const o=t.transactions.find(a=>a.id===x.refundOf);need(!x.fundingSource||x.fundingSource===(o.fundingSource||o.pool),'Refund must return to the original funding source.');}}}
 coordinatedProjection(s);return s;
}
export function refreshCoordinatedClock(s,instant){const next=structuredClone(s);for(const t of next.coordination.book.trips)t.plan=advanceClock(t.plan,instant).plan;validateCoordinatedState(next);return next;}
export function settleCoordinatedFunding(s,dates){const g=coordinatedProjection(s,{dates});for(const e of s.coordination.book.trips){if(e.plan.clockReview||e.plan.archived)continue;const v=g.views[e.id],date=g.dates[e.id],p=g.book.trips.find(t=>t.id===e.id).plan;let backing=Math.max(0,v.balances.daily+Math.min(v.spentToday,v.target)-sum(p.commitments.filter(c=>c.envelope==='daily').map(c=>c.unpaid)));const prior=e.plan.fundingDates||[];e.plan.fundingDates=v.days.map(d=>{if(d.date<date)return prior.find(x=>x.date===d.date)||{date:d.date,amount:d.entitlement};const amount=Math.min(d.target,backing);backing-=amount;return {date:d.date,amount};});}return s;}
function persistMoves(s,book){const next=structuredClone(s);next.coordination.book.moves=book.moves;validateCoordinatedState(next);return next;}
export function coordinatedMove(s,command,asOf){
 const current=coordinatedContext(s).plan,trusted=command.instant===undefined?current.clock.date:inspectClock(current,command.instant).date;need(asOf===trusted,'Review the current travel day before moving budgets.');
 validateCoordinatedState(s);const ctx=coordinatedContext(s),g=coordinatedProjection(s,{dates:{[ctx.tripId]:asOf},instant:command.instant});const dates=g.dates;
 const endpoint=(pool,id)=>pool==='unassigned'?{envelope:'unassigned'}:{tripId:id||ctx.tripId,envelope:pool};let book=g.book;
 const checkClock=ids=>{for(const id of ids.filter(Boolean))need(!g.clocks[id]?.review,'Review the travel clock for each affected trip before moving its budgets.');};
 if(command.type==='split')checkClock([ctx.tripId,...(command.allocations||[]).map(a=>a.tripId||ctx.tripId)]);
 else if(command.type==='reverse'){const original=book.moves.find(m=>m.id===command.originalId);checkClock([original?.from.tripId,original?.to.tripId]);}
 else checkClock([command.from==='unassigned'?null:command.fromTripId||ctx.tripId,command.to==='unassigned'?null:command.toTripId||ctx.tripId]);
 if(command.type==='split'){need(Array.isArray(command.allocations)&&command.allocations.some(a=>a.amount>0),'Choose at least one positive savings allocation.');for(let i=0;i<command.allocations.length;i++){const a=command.allocations[i];if(!a.amount)continue;book=moveMultiBudget(book,{id:command.id+':'+i,date:dates[ctx.tripId],from:{tripId:ctx.tripId,envelope:'savings'},to:endpoint(a.to,a.tripId),amount:a.amount,note:command.note},dates);}}
 else if(command.type==='reverse'){const original=book.moves.find(m=>m.id===command.originalId);need(original,'Choose a known budget move.');book=reverseMultiMove(book,command.originalId,{...command,date:dates[original.to.tripId||original.from.tripId||ctx.tripId],acknowledgeEmergency:command.acknowledgeEmergency},dates);}
 else{const from=endpoint(command.from,command.fromTripId),to=endpoint(command.to,command.toTripId);book=moveMultiBudget(book,{...command,date:dates[from.tripId||to.tripId||ctx.tripId],from,to},dates);}
 return persistMoves(s,book);
}
export function addCoordinatedTrip(s,{id=uid(),name,start,end,zone,target,opening,instant=Date.now()}){
 validateCoordinatedState(s);const date=dateInZone(zone,instant),activationDate=start>date?start:date;need(end>=activationDate,'Choose a current or future trip.');need(opening.daily>=(dayNumber(end)-dayNumber(activationDate)+1)*target,'Fund every fixed daily limit before creating this trip.');need(target>0&&name.trim(),'Enter a trip name and positive daily limit.');
 const next=structuredClone(s),plan=createPlan({id,start,end,activationDate,zone,currency:s.fund.currency,target,opening:{}});plan.clock={instant,date,zone};const budgets=Object.fromEntries(['daily','hotels','transport','emergency'].map(p=>[p,opening[p]||0]));const t={id,name,start,end,zone,currency:s.fund.currency,fundRate:1,included:true,fixedBudget:true,originalTarget:target,budgets,adjustments:[],transactions:[],bookings:[],changes:[],reserved:{},rates:{[s.fund.currency]:1},expenseCurrency:s.fund.currency,dateCertainty:'estimated'};next.trips.push(t);next.coordination.book.trips.push({id,name,plan,originalActivation:activationDate,priorEarnedSavings:0,preserved:{budgets:structuredClone(budgets),adjustments:[],opening:structuredClone(plan.opening),start,end,zone}});next.active=id;
 let book=deriveCoordinatedBook(next);const dates=Object.fromEntries(book.trips.map(e=>[e.id,dateInZone(e.plan.zone,instant)]));for(const pool of ENVELOPES.filter(p=>p!=='unassigned'))if(opening[pool])book=moveMultiBudget(book,{id:'allocate:'+id+':'+pool,date,from:{envelope:'unassigned'},to:{tripId:id,envelope:pool},amount:opening[pool],note:'Initial trip allocation'},dates);next.coordination.book.moves=book.moves;settleCoordinatedFunding(next,dates);validateCoordinatedState(next);return next;
}
export function coordinatedTarget(s,change,asOf){const next=structuredClone(s),ctx=coordinatedContext(next);need(!ctx.plan.archived,'Reopen the trip before changing its plan.');const p=setFutureTarget(ctx.plan,change,asOf);Object.assign(ctx.plan,{targets:p.targets,audit:p.audit});validateCoordinatedState(next);return next;}
export function coordinatedDates(s,{end,zone,reason},asOf,instant){const next=structuredClone(s),ctx=coordinatedContext(next),entry=next.coordination.book.trips.find(t=>t.id===ctx.tripId),t=next.trips.find(t=>t.id===ctx.tripId);need(!ctx.plan.archived&&reason.trim()&&end>=asOf&&end>=ctx.plan.activationDate,'Reopen the trip and retain at least the current travel day.');dayNumber(end);new Intl.DateTimeFormat('en',{timeZone:zone});need(!t.transactions.some(x=>x.date>end&&x.date>=ctx.plan.activationDate),'Review purchases after the proposed trip end first.');ctx.plan.audit=[...(ctx.plan.audit||[]),{type:'trip dates/clock',date:asOf,reason,before:{end:t.end,zone:t.zone},after:{end,zone}}];t.end=end;t.zone=zone;entry.preserved.end=end;entry.preserved.zone=zone;ctx.plan.end=end;ctx.plan.zone=zone;ctx.plan.targets=ctx.plan.targets.filter(x=>x.date<=end);ctx.plan.fundingDates=(ctx.plan.fundingDates||[]).filter(x=>x.date<=end);ctx.plan.pausedDates=(ctx.plan.pausedDates||[]).filter(x=>x<=end);entry.plan=advanceClock(ctx.plan,instant).plan;validateCoordinatedState(next);return next;}
export function coordinatedReviewClock(s,instant,reason){const next=structuredClone(s),ctx=coordinatedContext(next),entry=next.coordination.book.trips.find(t=>t.id===ctx.tripId);entry.plan=acknowledgeClock(ctx.plan,instant,reason);validateCoordinatedState(next);return next;}
export function coordinatedArchive(s,{date,reason},asOf,reopen=false){const next=structuredClone(s),ctx=coordinatedContext(next),t=next.trips.find(t=>t.id===ctx.tripId);dayNumber(date);need(reason?.trim(),'Enter a reason.');if(reopen){need(ctx.plan.archived&&date>=ctx.plan.archived.date,'Choose an archived trip and current travel day.');ctx.plan.audit=[...(ctx.plan.audit||[]),{type:'trip reopened',date,reason,before:structuredClone(ctx.plan.archived)}];delete ctx.plan.archived;t.closed=false;delete t.closedDate;}else{need(date===asOf&&date>t.end&&!ctx.plan.clockReview&&!ctx.plan.archived,'Wait until the final travel day and review the clock.');need(t.bookings.every(b=>{const x=bookingStatus(t,b);return !x.unpaid&&!x.pendingRefund;}),'Resolve unpaid bookings and pending refunds.');const g=coordinatedProjection(next,{dates:{[t.id]:date}});need(!g.uncovered&&!g.commitmentShortfall,'Resolve shared planning shortfalls before archiving.');ctx.plan.archived={date,reason};ctx.plan.audit=[...(ctx.plan.audit||[]),{type:'trip archived',date,reason}];t.closed=true;t.closedDate=date;}t.changes.push({id:uid(),date,type:reopen?'coordinated trip reopened':'coordinated trip archived',note:reason});validateCoordinatedState(next);return next;}
