/* Shared Sales / Project PM deadline policy. Private calendar, no HR reads by name.
 * The date stored in a submitted report's audit takes precedence on later reads.
 */
const WD_VERSION='next-working-day-10am-v1';
const WD_LEGACY_VERSION='next-day-10am-20261104';
const WD_CALENDAR='Evening Work Calendar';
const WD_HEADERS=['Kind','Account ID','Effective Date','Mon','Tue','Wed','Thu','Fri','Sat','Sun','Day Status'];
function wdDay(value){
 if(value instanceof Date&&!isNaN(value.getTime()))return Utilities.formatDate(value,'Asia/Phnom_Penh','yyyy-MM-dd');
 const s=String(value||'').trim(),d=new Date(s+'T00:00:00Z');
 return /^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s?s:'';
}
function wdAdvance(date,n){
 const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);
}
function wdLegacy(date){return {mode:'calendar_day',due:wdAdvance(date,1)+'T10:00:00+07:00'}}
function wdCalendarFromRows(rows){
 const weekly=new Map(),exceptions=new Map();
 let starts='';
 const state=v=>String(v||'').trim().toUpperCase();
 const add=(map,key,value)=>{
  if(map.has(key))map.set(key,null); // conflicting rows must not choose an arbitrary shift
  else map.set(key,value);
 };
 let startsCount=0;
 for(const row of rows||[]){
  if(!Array.isArray(row)||!row[0])continue;
  const kind=state(row[0]),account=String(row[1]||'').trim(),date=wdDay(row[2]);
  if(!date)continue;
  if(kind==='START'&&account==='*'){starts=date;startsCount++;continue;}
  if(account!=='*'&&!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(account))continue;
  if(kind==='WEEK'){
   const days=Array.from({length:7},(_,j)=>state(row[3+j]));
   if(days.every(d=>['WORK','OFF','ROSTER'].includes(d))&&days.some(d=>d!=='OFF')){
    const key=account+'|'+date;
    add(weekly,key,{account,date,days});
   }
  }
  if(kind==='DAY'&&['WORK','OFF'].includes(state(row[10])))add(exceptions,account+'|'+date,state(row[10]));
 }
 return {starts:startsCount===1?starts:'',weekly,exceptions};
}
function wdLoadCalendar(ss){
 const sh=ss.getSheetByName(WD_CALENDAR);
 if(!sh)return wdCalendarFromRows([]);
 const rows=sh.getDataRange().getValues();
 if(!WD_HEADERS.every((h,i)=>String(rows[0]?.[i]||'').trim()===h))return wdCalendarFromRows([]);
 return wdCalendarFromRows(rows.slice(1));
}
function wdPolicyVersion(calendar){return calendar?.starts?WD_VERSION:WD_LEGACY_VERSION}
function wdResolve(calendar,account,reportDate){
 const legacy=wdLegacy(reportDate);
 if(!calendar?.starts||reportDate<calendar.starts)return legacy;
 const periods=(id,day)=>{
  const keys=[...calendar.weekly.keys()].filter(k=>k.startsWith(id+'|')&&k.slice(-10)<=day).sort();
  return keys.length?calendar.weekly.get(keys[keys.length-1]):undefined;
 };
 const person=String(account||'').trim();
 // Do not default to the manager's calendar or guess a Sunday rotation.
 let hasRoster=false;
 for(let n=1;n<=31;n++){
  const next=wdAdvance(reportDate,n);
  const exact=periods(person,next),common=periods('*',next);
  const d=calendar.exceptions.get(person+'|'+next),company=calendar.exceptions.get('*|'+next);
  if(exact===null||common===null||d===null||company===null)return {mode:'roster_pending',due:null};
  const schedule=exact??common;
  if(schedule)hasRoster=true;
  const weekday=(new Date(next+'T00:00:00Z').getUTCDay()+6)%7;
  const status=d??company??schedule?.days[weekday];
  if(n===1&&!schedule&&status==null)return {...legacy,mode:'schedule_unconfigured'};
  if(status==='WORK')return {mode:'working_day',due:next+'T10:00:00+07:00'};
  if(status!=='OFF')return {mode:'roster_pending',due:null};
 }
 return {mode:hasRoster?'roster_pending':'schedule_unconfigured',due:null};
}
function wdSnapshotIndex(rows,idCol,eventCol,afterCol,eventSet){
 const index=new Map();
 for(const r of rows||[]){
  if(!eventSet.includes(r[eventCol])||!r[idCol]||index.has(String(r[idCol])))continue;
  try{
   const after=JSON.parse(r[afterCol]||'{}');
   const rule=after.eveningDeadline;
   if(rule&&['working_day','calendar_day','schedule_unconfigured','roster_pending'].includes(rule.mode)&&
      ((rule.due===null&&['roster_pending','schedule_unconfigured'].includes(rule.mode))||
       (/^\d{4}-\d{2}-\d{2}T10:00:00\+07:00$/.test(String(rule.due||''))&&wdDay(rule.due.slice(0,10)))))
    index.set(String(r[idCol]),rule);
  }catch(_){}
 }
 return index;
}
function wdHasPassed(rule,nowMs){
 return !!rule?.due&&Number.isFinite(Date.parse(rule.due))&&nowMs>Date.parse(rule.due);
}
