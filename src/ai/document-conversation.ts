import {createHash,createHmac,randomBytes} from 'node:crypto';
import {z} from 'zod';
import {conversationDate,handoverDateSchema} from '../handover-date.ts';
import {conversationText, handoverTextSchema as text} from '../handover-text.ts';
import {annotation,interpretReply,introduction,localIntent,mentionsMeeting,softwareRequest} from './document-intent.ts';
import type {AiProvider} from './provider.ts';
import {documentPlan} from './document-plan.ts';
import {selectTemplate} from '../controlled-templates.ts';

const selection=z.strictObject({pick:text});
const contextSchema=z.strictObject({
  title:text.refine(v=>v.length<=120 && !/[\r\n<>]/u.test(v)),
  turns:z.array(z.union([conversationText,selection])).min(1).max(32),
  annotations:z.array(annotation).max(32).optional(),proof:z.string().length(64).optional()
});
const reply=z.union([
  z.strictObject({context:contextSchema,message:conversationText}),
  z.strictObject({context:contextSchema,pick:text}),
  z.strictObject({context:contextSchema,confirm:z.literal(true)})
]);
type Context=z.infer<typeof contextSchema>;
const invalid={status:'invalid_input' as const};
// Model annotations travel through the browser. Bind them to this local process
// and transcript; this proves neither approval nor the truth of a model claim.
const localKey=randomBytes(32);
const proof=({title,turns,annotations}:Context)=>createHmac('sha256',localKey)
  .update(JSON.stringify([title,turns,annotations])).digest('hex');

export function startConversation(title:string,prompt:string,analysis?:Omit<z.infer<typeof annotation>,'index'>){
  const context:Context={title,turns:[prompt]};
  if(analysis){
    context.annotations=[{index:0,...analysis}];
    context.proof=proof(context);
  }
  return conversation(context);
}

const labels={
  date:'ngày họp',time:'giờ họp',room:'phòng họp',
  duration:'thời hạn thuê',price:'giá thuê',deposit:'tiền cọc',period:'kỳ tính tiền thuê'
};
type Field=keyof typeof labels;
const validTime=/^(?:[01]?\d|2[0-3])(?:(?:\s*giờ|h)(?:\s*[0-5]?\d)?|:[0-5]\d)(?:\s+(?:sáng|trưa|chiều|tối|đêm))?$/iu;
const relativeDay=/(?:^|\s+)(hôm nay|ngày mai|mai|ngày kia|chủ nhật|thứ (?:hai|ba|tư|năm|sáu|bảy|[2-7]))$/iu;
const daypart=/\s+(?:sáng|trưa|chiều|tối|đêm)$/iu;

function explicitlyRejected(turn:string,quote:string){
  const [before,after,...more]=turn.split(quote.normalize('NFC').toLowerCase());
  return after!==undefined && !more.length && /(?:^|\s)không phải(?: là)?\s+$/u.test(before)
    && /^(?:$|[,;.!?\n]|\s+mà\s)/u.test(after);
}
const meeting={
  date:/(?<!\d)\d{1,2}\/\d{1,2}\/\d{4}(?!\d)/gu,
  time:/(?<!\d)\d{1,2}(?:\s*giờ(?:\s*\d{1,2})?|:\d{2}|h\d{0,2})(?:\s+(?:sáng|trưa|chiều|tối|đêm))?(?![\p{L}\d])/giu,
  room:/phòng\s+(?:họp\s+)?[A-Z0-9][\w-]*(?![\p{L}\d])/giu
};

// The model suggests an action. Only bind a clock when the same clause
// contains both spans, without an intervening clock or a choice of times.
function clockClause(turn:string,clock:string){
  const parts=turn.split(/[,;.!?\n]|\s+(?:và|rồi|sau đó)\s+/iu).filter(part=>{
    const clocks=part.match(meeting.time);
    return clocks?.length===1 && clocks[0]===clock;
  });
  if(parts.length===1)return parts[0].trim();
}
function clockEvent(turn:string,clock:string,event?:string){
  if(!event || /\?|(?:^|\s)(?:hay|hoặc|đổi sang|chuyển sang|sửa thành)\s/iu.test(turn))return;
  const part=clockClause(turn,clock)?.normalize('NFC').replace(/[:()]/gu,' ');
  if(!part)return;
  const phrase=event.normalize('NFC');
  const at=(' '+part+' ').toLowerCase().indexOf(' '+phrase.toLowerCase()+' ');
  if(at>=0)return part.slice(at,at+phrase.length);
}

// Recover literal times, not inferred actions. Durations and retracted
// alternatives are not positive scheduling evidence.
function clockMentions(line:string){
  const clocks=[...line.matchAll(meeting.time)];
  const mentions:string[]=[];
  for(const [i,m] of clocks.entries()){
    const prefix=line.slice(0,m.index).split(/[,;.!?\n]/u).at(-1)!;
    if(!validTime.test(m[0]) || !/(?:^|\s)lúc\s+$/iu.test(prefix) ||
       /(?:^|\s)(?:không|hủy|hoãn|bỏ|chưa)\s/iu.test(prefix))continue;
    const next=clocks[i+1];
    if(next && validTime.test(next[0]) && /^\s+(?:hay|hoặc)\s+(?:lúc\s+)?$/iu.test(line.slice(m.index+m[0].length,next.index)))
      return {mentions,choice:{options:[m[0],next[0]],start:m.index,end:next.index+next[0].length}};
    mentions.push(m[0]);
  }
  return {mentions};
}

function roomEdit(turn:string,previous:string|undefined){
  const prefix=previous?.match(/^phòng (?:họp )?/iu)?.[0];
  const match=/^(?:đổi|chuyển|sửa)(?: địa điểm| phòng)? (?:sang|thành|qua) ([a-z\d][\w-]{0,12})(?![\p{L}\d])(?: nhé)?(?:, (?:giờ|ngày) (?:vẫn )?(?:như cũ|giữ nguyên))?[.!]?$/iu.exec(turn);
  if(prefix && match && /^(?:[A-Z]|[A-Z]*\d[\w-]*)$/u.test(match[1]))return prefix+match[1];
}

// Only the drafting copy changes. A manual choice can retain additional clauses;
// an implicit choice requires one complete clock and an explicit, standalone edit.
function applyEdit(lines:string[],options:string[],pick?:string){
  if(options.length!==2)return;
  const [old,proposed]=options;
  const last=lines.at(-1)??'';
  if(pick && lines.join('\n').match(meeting.time)?.length===2){
    const pair=clockMentions(last).choice;
    if(pair && options.every(t=>pair.options.includes(t)))
      return [...lines.slice(0,-1),last.slice(0,pair.start)+pick+last.slice(pair.end)];
  }
  const edit=roomEdit(last,old)??last.replace(/^(?:đổi|chuyển|sửa)(?: sang| thành| lại)?\s+/iu,'');
  if(!edit.startsWith(proposed))return;
  const original=lines.slice(0,-1).join('\n');
  const [before,after,...others]=original.split(old);
  if(after===undefined||others.length)return;
  const tail=edit.slice(proposed.length);
  const repeated=tail.split(/[.,;!\n]/u,1)[0];
  if(repeated && (!/^\s/u.test(repeated)||!after.startsWith(repeated)||
     !/^(?:$|[\s.,;!])/u.test(after.slice(repeated.length))))return;
  const extra=tail.slice(repeated.length).replace(/^[.,;!\s]+/u,'');
  if(pick===undefined){
    if(!/^(?:đổi|chuyển|sửa) (?:sang|thành) /iu.test(last) ||
       !validTime.test(old)||!validTime.test(proposed)||/[\p{L}\d]$/u.test(before) ||
       (daypart.test(old)&&!daypart.test(proposed)) ||
       (repeated && relativeDay.exec(repeated)?.index!==0) || !/^[.!]?$/u.test(tail.slice(repeated.length)))return;
    const clocks=original.match(meeting.time);
    if(clocks?.length!==1||clocks[0]!==old)return;
  }
  const updated=lines.slice(0,-1).map(line=>line.replace(old,()=>pick??proposed));
  if(extra)updated.push(extra);
  return updated;
}

// Replay user evidence instead of trusting a client-supplied summary or approval.
function conversation(context:Context,confirm=false) {
  const {title,turns}=context;
  if(typeof turns[0]!=='string'||turns.length>32||
     turns.reduce((n,t)=>n+(typeof t==='string'?t.length:t.pick.length),0)>8000) return invalid;
  const subject=title+'\n'+turns[0];
  const template=selectTemplate(subject);
  const cancellation=/(?:không|hủy|hoãn) (?:cuộc )?họp/iu.test(subject);
  const patterns:Partial<Record<Field,RegExp>>=template && 'fields' in template?
    Object.fromEntries(Object.entries(template.fields).map(([key,f])=>[key,f.pattern])):
    mentionsMeeting(turns[0])&&!cancellation?meeting:{};
  function label(key:string){
    if(key==='time'&&!patterns.time)return 'giờ';
    if(key==='date'&&!patterns.date)return 'ngày';
    if(key==='room'&&!patterns.room)return 'địa điểm';
    return Object.hasOwn(labels,key)?labels[key as Field]:key;
  }
  const values=new Map<string,string[]>();
  const events=new Map<string,string>();
  const eventName=(name:string)=>[...events.keys()].find(key=>key.toLowerCase()===name.toLowerCase());
  const withdrawn=new Set<string>();
  const canGroup=!patterns.time && !template && context.annotations?.length
    && documentPlan(context,{},true,false).mode==='flexible';
  let pendingEdit:{clock:string;action?:string}|undefined;
  const missing=new Set<string>();
  function remember(key:string,quote:string){
    const items=values.get(key)??[];
    if(!items.includes(quote))items.push(quote);
    values.set(key,items);
    missing.delete(key);
  }
  let messages:string[]|undefined=[];
  function eventPlaces(){
    const rooms=values.get('room');
    if(!messages || !rooms || rooms.length<2 || rooms.length!==events.size)return;
    const source=messages.join('\n');
    const places=new Map<string,string>();
    for(const [action,slot] of events){
      const times=values.get(slot);
      if(times?.length!==1)return;
      const clause=clockClause(source,times[0]);
      if(!clause || !clockEvent(clause,times[0],action))return;
      const matches=rooms.filter(room=>clause.includes(room));
      if(matches.length!==1 || places.has(matches[0]))return;
      places.set(matches[0],action);
    }
    return places;
  }
  const conflict=()=>[...values].find(([key,items])=>items.length>1 && !(key==='room' && eventPlaces()));
  for(const [index,turn] of turns.entries()){
    const pending=conflict();
    if(typeof turn!=='string'){
      if(!pending||!pending[1].includes(turn.pick))return invalid;
      if(messages)messages=applyEdit(messages,pending[1],turn.pick);
      values.set(pending[0],[turn.pick]);
      continue;
    }
    if(pending)return invalid;
    const normalized=turn.normalize('NFC').toLowerCase();
    if(normalized.includes('không phải'))for(const clock of normalized.match(meeting.time)??[]){
      if(explicitlyRejected(normalized,clock))withdrawn.add(clock);
    }
    if(messages && events.size>1){
      const edit=/^(?:đổi|sửa|chuyển)(?: (?:giờ )?(.+?))? (?:sang|thành) (.+?)(?: nhé)?[.!]?$/u.exec(normalized);
      const answer=normalized.replace(/^giờ |[.!]$/gu,'');
      const clarified=pendingEdit?.action && !validTime.test(answer)?pendingEdit.clock+' '+answer:answer;
      const clock=edit?.[2]??(pendingEdit?.action?clarified:pendingEdit?.clock);
      const action=eventName(edit?edit[1]??'':pendingEdit?.action??answer);
      if(clock && validTime.test(clock) && (edit || action)){
        const slot=action && events.get(action);
        const old=slot && values.get(slot)?.[0];
        const clocks=messages.join('\n').match(meeting.time)??[];
        if(!slot || !old || (daypart.test(old)&&!daypart.test(clock))){
          pendingEdit={clock,action:old?action:undefined};
          continue;
        }
        // Never replace both occurrences of a shared clock in the drafting copy.
        messages=clocks.filter(t=>t===old).length===1?
          messages.map(s=>s.replace(meeting.time,t=>t===old?clock:t)):undefined;
        values.set(slot,[clock]);
        pendingEdit=undefined;
        continue;
      }
    }
    messages?.push(turn);
    // A retraction can arrive without a replacement or even a model annotation.
    if(normalized.includes('không phải'))for(const [key,items] of values){
      if(Object.hasOwn(patterns,key)||items.length!==1||!explicitlyRejected(normalized,items[0]))continue;
      values.set(key,[]);
      missing.add(key);
    }
    const rooms=values.get('room');
    const replacement=roomEdit(turn,rooms?.[0]);
    if(rooms && replacement && !rooms.includes(replacement))rooms.push(replacement);
    const parsed=new Set<string>();
    const spans:string[]=[];
    if(replacement)parsed.add('room');
    for(const key of Object.keys(patterns) as Field[]){
      for(const m of turn.matchAll(patterns[key]!)){
        parsed.add(key);
        spans.push(m[0]);
        const quote=m[1]??m[0];
        if(key==='date' && !handoverDateSchema.safeParse(conversationDate(quote)).success ||
           key==='time' && !validTime.test(quote)){
          missing.add(key);
          continue;
        }
        const items=values.get(key)??[];
        const before=turn.slice(0,m.index).split(/[.,;!\n]/u).at(-1)!;
        if(/(?:không|bỏ|hủy)(?: (?:phải|họp|ở|tại|lúc|ngày|còn|là))*\s*$/iu.test(before)){
          const kept=items.filter(v=>v.toLowerCase()!==quote.toLowerCase());
          values.set(key,kept);
          if(!kept.length)missing.add(key);
        }else{
          if(!items.some(v=>v.toLowerCase()===quote.toLowerCase()))items.push(quote);
          values.set(key,items);
          missing.delete(key);
        }
      }
    }
    const analysis=context.annotations?.find(a=>a.index===index);
    const previous=values.get('time')?.[0];
    if(canGroup && previous && !events.size && analysis?.previousEvent && messages){
      const prior=clockEvent(messages.slice(0,-1).join('\n'),previous,analysis.previousEvent);
      if(prior)events.set(prior,'time');
    }
    const appointments:{clock:string;action?:string}[]=[];
    for(const {key:raw,quote,event} of analysis?.facts??[]){
      const name=raw.normalize('NFC').toLowerCase();
      const key=(Object.keys(patterns) as Field[]).find(k=>k===name||labels[k]===name||
        (template && 'fields' in template && k in template.fields &&
          template.fields[k as keyof typeof template.fields].label.toLowerCase()===name))
        ?? [...values.keys()].find(k=>k.normalize('NFC').toLowerCase()===name) ?? raw;
      if(!turn.includes(quote))continue;
      const day=relativeDay.exec(quote);
      const time=day?quote.slice(0,day.index):quote.replace(/\s+cùng ngày$/iu,'');
      const clock=time.normalize('NFC').replace(/^(?:lúc|vào)\s+/iu,'');
      // A lone clock with a daypart is unambiguous even under a free-form label.
      const timeLabel=['time','giờ','giờ hẹn','thời gian','giờ họp'].includes(name) ||
        (!template && daypart.test(clock) && validTime.test(clock) && turn.match(meeting.time)?.length===1);
      if(parsed.has(key)&&!timeLabel)continue;
      if(!Object.hasOwn(patterns,key) && turn.split(quote).length===2 && spans.some(span=>span.includes(quote)))continue;
      if(explicitlyRejected(normalized,quote))continue;
      // A role clarification remains in messages, not a second name in the summary.
      const previous=values.get(key);
      if(index && previous?.length===1){
        const subject=/^([\p{L} -]+?) là người [\p{Ll} ]+[.!]?$/u.exec(quote.normalize('NFC'))?.[1].toLowerCase();
        const known=previous[0].normalize('NFC').toLowerCase();
        if(subject && (subject===known || messages?.slice(0,-1).some(line=>{
          const author=introduction(line);
          return author?.pronoun===subject && author.name===known;
        })))continue;
      }
      if(name==='date'||name==='ngày'){
        if(handoverDateSchema.safeParse(conversationDate(quote)).success||relativeDay.exec(quote)?.index===0)
          remember('date',quote);
        else if(name!=='date')remember(key,quote);
      }else if(timeLabel){
        // Keep the same spans whether the model quotes the day separately or with the clock.
        if(parsed.has('time')){
          if(day && !parsed.has('date') && values.get('time')?.includes(time))remember('date',day[1]);
          continue;
        }
        if(!validTime.test(clock)||(name==='thời gian'&&!day&&clock===time&&!daypart.test(time))){
          if(name!=='time')remember(key,quote);
          continue;
        }
        const clocks=turn.match(meeting.time);
        const full=clocks?.length===1 && clocks[0].replace(daypart,'')===clock ? clocks[0] : clock;
        const hint=event??/^(?:giờ|thời gian) (.+)$/u.exec(name)?.[1];
        const action=canGroup?clockEvent(turn,full,hint):undefined;
        appointments.push({clock:full,action});
        if(day)remember('date',day[1]);
      }else remember(key,quote);
    }
    // Keep a literal conjunction in free prose; never join guesses across turns or scalar slots.
    if(canGroup && analysis && !/(?:^|\s)(?:chọn|giữa|hoặc|hay|một trong|phân vân|thay vì|không phải)(?=\s)|\?/u.test(normalized)){
      for(const [key,items] of values){
        if(items.length!==2 || Object.hasOwn(labels,key) ||
           /^(?:giờ|ngày|thời gian|địa điểm|tên cuối văn bản)(?: |$)/iu.test(key))continue;
        const positions=items.map(s=>turn.indexOf(s));
        if(!items.every((s,i)=>!/\d/u.test(s) && positions[i]>=0 && positions[i]===turn.lastIndexOf(s) &&
           analysis.facts.some(f=>f.key===key && f.quote===s)))continue;
        const [a,b]=positions[0]<positions[1]?items:[items[1],items[0]];
        const phrase=turn.slice(turn.indexOf(a),turn.indexOf(b)+b.length);
        if(/^[ \t]+và[ \t]+$/iu.test(phrase.slice(a.length,-b.length)) && text.safeParse(phrase).success)
          values.set(key,[phrase]);
      }
    }
    for(const {clock,action:phrase} of appointments){
      const action=phrase && (eventName(phrase)??phrase);
      // Two annotations of one mention are not two competing appointments.
      if(!action && appointments.some(a=>a.clock===clock && a.action) &&
         turn.match(meeting.time)?.filter(t=>t===clock).length===1)continue;
      if(action && !events.has(action) && (!values.has('time') || events.size>0)){
        events.set(action,events.size?'Giờ '+action:'time');
      }
      remember((action && events.get(action)) || 'time',clock);
    }
    if(canGroup){
      const {choice,mentions}=clockMentions(turn);
      if(choice)for(const option of choice.options)remember('time',option);
      else if(!values.has('time') && mentions.length===1 && turn.match(meeting.time)?.length===1)
        remember('time',mentions[0]);
    }
    const change=conflict();
    if(index && messages && change?.[0]==='time' && !template){
      const updated=applyEdit(messages,change[1]);
      if(updated && documentPlan({...context,turns:turns.slice(0,index+1)}, {},true,false).mode==='flexible'){
        messages=updated;
        values.set(change[0],[change[1][1]]);
      }
    }
  }
  const known=[...values].filter(([,v])=>v.length===1);
  const pending=conflict();
  const plan=documentPlan(context,Object.fromEntries(known.map(([k,v])=>[k,v[0]])),
    !!pending||missing.size>0||!!pendingEdit,confirm);
  const firstEvent=events.keys().next().value;
  const details=Object.fromEntries(known.map(([k,v])=>[k==='time'&&events.size>1?'Giờ '+firstEvent:k,v[0]]));
  for(const [place,action] of eventPlaces()??[])details['Địa điểm '+action]=place;
  if(canGroup && messages && !pending && !pendingEdit){
    const shown=new Set(Object.values(details).flatMap(v=>v.match(meeting.time)??[]));
    const omitted=messages.flatMap(s=>clockMentions(s).mentions)
      .filter(t=>!shown.has(t)&&!withdrawn.has(t.normalize('NFC').toLowerCase()));
    if(omitted.length)details['Mốc giờ trong lời của bạn']=[...new Set(omitted)].join(', ');
  }
  if(plan.leaveDay && !Object.values(details).includes(plan.leaveDay))details['ngày nghỉ']??=plan.leaveDay;
  const state={status:'recognized' as const,context,title,details,plan};
  if(confirm && (pending||missing.size||plan.missing.length||pendingEdit))return invalid;
  if(pendingEdit)return {...state,next:'clarify',question:pendingEdit.action?
    'Bạn muốn '+pendingEdit.action+' lúc '+pendingEdit.clock+' buổi nào?':
    'Bạn muốn đổi giờ '+[...events.keys()].join(' hay ')+' sang '+pendingEdit.clock+'?'};
  if(pending)return {...state,next:'choose',options:pending[1],question:'Bạn muốn dùng '+label(pending[0])+' nào?'};
  if(plan.missing.includes('chỗ trống trong yêu cầu gốc'))
    return {...state,next:'clarify',question:'Bạn sửa chỗ trống trong yêu cầu gốc rồi gửi lại nhé.'};
  const gap=[...missing][0];
  if(gap)return {...state,plan:{...plan,missing:[...new Set([gap,...plan.missing])]},
    next:'clarify',question:'Bạn muốn thay '+label(gap)+' bằng thông tin nào?'};
  if(plan.missing.includes('kỳ tính tiền thuê'))
    return {...state,next:'clarify',question:'Giá '+details.price+' được tính theo tháng hay theo kỳ nào khác?'};
  if(plan.missing.length)return {...state,next:'clarify',question:plan.question??'Bạn bổ sung giúp mình '+plan.missing.slice(0,2).map(label).join(' và ')+' nhé?'};
  return {...state,next:confirm?'confirmed':'confirm',...(confirm && !plan.draftBlocks.length?
    {messages,request_digest:createHash('sha256').update(JSON.stringify(context)).digest('hex')}:{})};
}

export async function continueConversation(body:unknown,provider?:AiProvider){
  const result=reply.safeParse(body);
  if(!result.success)return invalid;
  const {context}=result.data;
  if(context.annotations?context.proof!==proof(context):context.proof!==undefined)return invalid;
  if('message' in result.data){
    const message=result.data.message;
    const topic=localIntent(message);
    const different=topic && topic.title!==localIntent(String(context.turns[0]))?.title;
    // A genre mentioned in passing is not necessarily a request for another document.
    if((different && (!provider || selectTemplate(message) || /^(?:viết|soạn|lập)\s/iu.test(message))) ||
       softwareRequest(message) || /bàn giao (?:thiết bị|\d+ chiếc)|(?:chuyển sang|thay vào đó|đổi ý)[,: ]+(?:viết|soạn|lập)/iu.test(message))
      return {status:'new_request' as const,request:message};
    if(context.turns.length>=32||context.turns.reduce((n,t)=>n+(typeof t==='string'?t.length:t.pick.length),message.length)>8000)return invalid;
    if(provider){
      const current=conversation(context);
      if(current.status!=='recognized'||current.next==='choose')return invalid;
      const initial=!Object.keys(current.details).length && context.annotations?.[0]?.index===0 ?
        String(context.turns[0]):undefined;
      const previousClock=current.plan.mode==='flexible' && current.details.time && message.match(meeting.time) &&
        !context.annotations?.some(a=>a.facts.some(f=>f.event))?
        clockClause(context.turns.filter(t=>typeof t==='string').join('\n'),current.details.time):undefined;
      const update=different?
        await interpretReply(provider,context.title,{},message,[]):
        await interpretReply(provider,context.title,current.details,message,current.plan.missing,initial,previousClock);
      if(!update)return {status:'new_request' as const,request:message};
      (context.annotations??=[]).push({index:context.turns.length,facts:update.facts,...(update.plan?{plan:update.plan}:{}),
        ...(update.previousEvent?{previousEvent:update.previousEvent}:{})});
    }
    context.turns.push(message);
  }else if('pick' in result.data)context.turns.push({pick:result.data.pick});
  else return conversation(context,true);
  if(context.annotations)context.proof=proof(context);
  return conversation(context);
}
