import {createHash} from 'node:crypto';
import {z} from 'zod';
import {conversationDate,handoverDateSchema} from '../handover-date.ts';
import {conversationText, handoverTextSchema as text} from '../handover-text.ts';
import {localIntent, softwareRequest} from './document-intent.ts';
import {documentPlan} from './document-plan.ts';
import {selectTemplate} from '../controlled-templates.ts';

const selection=z.strictObject({pick:text});
const contextSchema=z.strictObject({
  title:text.refine(v=>v.length<=120 && !/[\r\n<>]/u.test(v)),
  turns:z.array(z.union([conversationText,selection])).min(1).max(32)
});
const reply=z.union([
  z.strictObject({context:contextSchema,message:conversationText}),
  z.strictObject({context:contextSchema,pick:text}),
  z.strictObject({context:contextSchema,confirm:z.literal(true)})
]);
type Context=z.infer<typeof contextSchema>;
const invalid={status:'invalid_input' as const};

const labels={
  date:'ngày họp',time:'giờ họp',room:'phòng họp',
  duration:'thời hạn thuê',price:'giá thuê',deposit:'tiền cọc',period:'kỳ tính tiền thuê'
};
type Field=keyof typeof labels;
const meeting={
  date:/(?<!\d)\d{1,2}\/\d{1,2}\/\d{4}(?!\d)/gu,
  time:/(?<!\d)\d{1,2}(?:\s*giờ(?:\s*\d{1,2})?|:\d{2}|h\d{0,2})(?![\p{L}\d])/giu,
  room:/phòng\s+(?:họp\s+)?[A-Z0-9][\w-]*(?![\p{L}\d])/giu
};

export function roomEdit(turn:string,previous:string|undefined){
  const prefix=previous?.match(/^phòng (?:họp )?/iu)?.[0];
  const match=/^(?:đổi|chuyển|sửa)(?: địa điểm| phòng)? (?:sang|thành|qua) ([a-z\d][\w-]{0,12})(?![\p{L}\d])(?: nhé)?(?:, (?:giờ|ngày) (?:vẫn )?(?:như cũ|giữ nguyên))?[.!]?$/iu.exec(turn);
  if(prefix && match && /^(?:[A-Z]|[A-Z]*\d[\w-]*)$/u.test(match[1]))return prefix+match[1];
}

// Replay user evidence instead of trusting a client-supplied summary or approval.
export function conversation(context:Context,confirm=false) {
  const {title,turns}=context;
  if(typeof turns[0]!=='string'||turns.length>32||
     turns.reduce((n,t)=>n+(typeof t==='string'?t.length:t.pick.length),0)>8000) return invalid;
  const subject=title+'\n'+turns[0];
  const template=selectTemplate(subject);
  const cancellation=/(?:không|hủy|hoãn) (?:cuộc )?họp/iu.test(subject);
  const patterns:Partial<Record<Field,RegExp>>=template && 'fields' in template?
    Object.fromEntries(Object.entries(template.fields).map(([key,f])=>[key,f.pattern])):
    /họp/iu.test(subject)&&!cancellation?meeting:{};
  const values=new Map<Field,string[]>();
  const missing=new Set<Field>();
  const conflict=()=>[...values].find(([,items])=>items.length>1);
  for(const turn of turns){
    const pending=conflict();
    if(typeof turn!=='string'){
      if(!pending||!pending[1].includes(turn.pick))return invalid;
      values.set(pending[0],[turn.pick]);
      continue;
    }
    if(pending)return invalid;
    const rooms=values.get('room');
    const replacement=roomEdit(turn,rooms?.[0]);
    if(rooms && replacement && !rooms.includes(replacement))rooms.push(replacement);
    for(const key of Object.keys(patterns) as Field[]){
      for(const m of turn.matchAll(patterns[key]!)){
        const quote=m[1]??m[0];
        if(key==='date' && !handoverDateSchema.safeParse(conversationDate(quote)).success ||
           key==='time' && !/^(?:[01]?\d|2[0-3])(?:\s*giờ\s*|:|h)(?:[0-5]?\d)?$/iu.test(quote)){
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
  }
  const details=Object.fromEntries([...values].filter(([,v])=>v.length===1).map(([k,v])=>[k,v[0]]));
  const pending=conflict();
  const plan=documentPlan(context,details,!!pending||missing.size>0,confirm);
  const state={status:'recognized' as const,context,title,details,plan};
  if(confirm && (pending||missing.size||plan.missing.length))return invalid;
  if(pending)return {...state,next:'choose',options:pending[1],question:'Bạn muốn dùng '+labels[pending[0]]+' nào?'};
  if(plan.missing.includes('chỗ trống trong yêu cầu gốc'))
    return {...state,next:'clarify',question:'Bạn sửa chỗ trống trong yêu cầu gốc rồi gửi lại nhé.'};
  const gap=[...missing][0];
  if(gap)return {...state,next:'clarify',question:'Bạn muốn thay '+labels[gap]+' bằng thông tin nào?'};
  if(plan.missing.includes('kỳ tính tiền thuê'))
    return {...state,next:'clarify',question:'Giá '+details.price+' được tính theo tháng hay theo kỳ nào khác?'};
  if(plan.missing.length)return {...state,next:'clarify',question:'Bạn bổ sung giúp mình '+plan.missing.join(' và ')+' nhé?'};
  if(confirm && !plan.draftBlocks.length)
    return {...state,next:'confirmed',request_digest:createHash('sha256').update(JSON.stringify(context)).digest('hex')};
  return {...state,next:confirm?'confirmed':'confirm'};
}

export function continueConversation(body:unknown){
  const result=reply.safeParse(body);
  if(!result.success)return invalid;
  const {context}=result.data;
  if('message' in result.data){
    const message=result.data.message;
    const topic=localIntent(message);
    if((topic && topic.title!==localIntent(String(context.turns[0]))?.title) ||
       softwareRequest(message) || /bàn giao (?:thiết bị|\d+ chiếc)|(?:chuyển sang|thay vào đó|đổi ý)[,: ]+(?:viết|soạn|lập)/iu.test(message))
      return {status:'new_request' as const,request:message};
    context.turns.push(message);
  }else if('pick' in result.data)context.turns.push({pick:result.data.pick});
  else return conversation(context,true);
  return conversation(context);
}
