import {conversationDate,handoverDateSchema} from '../handover-date.ts';
import {selectTemplate} from '../controlled-templates.ts';
import {templateEvidence} from './evidence.ts';
import {mentionsMeeting,type Annotation} from './document-intent.ts';

export type UserContext={title:string,turns:(string|{pick:string})[],annotations?:Annotation[]};

// Outline and prerequisites only. A plan never conveys approval or an export token.
export function documentPlan(context:UserContext,details:Record<string,string>,unresolved:boolean,confirmed:boolean) {
  const messages=context.turns.filter(t=>typeof t==='string');
  const input=messages.join('\n').normalize('NFC');
  const subject=(context.title+'\n'+messages[0]).normalize('NFC');
  const selected=selectTemplate(subject);
  const suggestions=context.annotations?.filter(a=>a.index<context.turns.length && a.plan);
  const proposal=suggestions?.at(-1)?.plan;
  const leave=/nghỉ phép|xin nghỉ|muốn nghỉ ngày/iu.test(subject);
  const dates=leave?[...input.matchAll(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/gu)]:[];
  const validDates=dates.filter(m=>handoverDateSchema.safeParse(conversationDate(m[0])).success);
  // Only an explicit single day resolves both endpoints, never a filing date or open range.
  const day=dates.length===1 && validDates.length===1 &&
    !/(?:không|chưa|hủy|đổi|hoặc)\s/iu.test(input) &&
    /(?:xin|muốn) nghỉ(?: phép)?(?: vào)? ngày $/iu.test(input.slice(0,dates[0].index)) &&
    /^(?:[.,;!\n]| vì | do | gửi |$)/iu.test(input.slice(dates[0].index+dates[0][0].length))
    ? dates[0][0] : undefined;
  const scheduled=mentionsMeeting(messages[0]??'') && /mời|thông báo/iu.test(subject) &&
    !/biên bản/iu.test(context.title) && !/(?:không|hủy|hoãn) (?:cuộc )?họp/iu.test(subject);
  const controlled=!!selected || !!suggestions?.some(a=>a.plan?.sourceRequired) ||
    /hợp đồng|bàn giao (?:thiết bị|tài sản)|nghĩa vụ|bồi thường|cam kết|căn cứ pháp lý|viện dẫn|điều khoản|nghị định/iu.test(context.title+'\n'+input);
  const outline=selected?selected.outline:proposal?proposal.outline:
    leave?['Người nhận','Đề nghị và thời gian nghỉ','Lời kết']:
    scheduled?['Chủ đề và người tham dự','Thời gian và địa điểm','Nội dung họp']:
    ['Tiêu đề','Người nhận nếu có','Nội dung chính','Lời kết nếu phù hợp'];
  const optional=selected && 'optional' in selected?selected.optional:proposal?proposal.optional:leave?['lý do','người nhận bàn giao']:['lời kết'];
  const missing:string[]=[];
  if(/^(?:(?:viết|soạn|lập)(?: giúp (?:tôi|mình))? )?(?:một )?(?:bản )?thông báo[.!?]*$/iu.test(input))
    missing.push('nội dung cần thông báo');
  // Topic words are not requirements. Only infer gaps locally without a model plan.
  if(leave && !validDates.length && (!proposal || dates.length))missing.push('thời gian nghỉ');
  if(!proposal && scheduled && !details.date)missing.push('ngày họp');
  if(!proposal && scheduled && !details.time)missing.push('giờ họp');
  if(selected && 'gaps' in selected)missing.push(...selected.gaps(details));
  if(proposal && !selected && !unresolved && !missing.length){
    const norm=(s:string)=>s.normalize('NFC').trim().toLowerCase();
    const known=new Set([...Object.keys(details),...optional].map(norm));
    if(details.date)known.add('ngày');
    if(details.time)known.add('giờ').add('giờ hẹn');
    if(details.time && details.date)known.add('thời gian');
    for(const field of proposal.missing){
      if(day && norm(field).split(' và ').every(part=>
        /^(?:ngày (?:bắt đầu|kết thúc)(?: nghỉ(?: phép)?)?|(?:ngày|thời gian) nghỉ(?: phép)?)$/u.test(part)))continue;
      if(!known.has(norm(field)))missing.push(field);
      known.add(norm(field));
    }
  }
  if(/\[[^\]]*\]|\{\{[^}]*\}\}|_{3,}/u.test(input))missing.push('chỗ trống trong yêu cầu gốc');
  const draftBlocks=[...missing];
  if(unresolved)draftBlocks.push('dữ kiện cần đối chiếu');
  if(controlled)draftBlocks.push('mẫu và nguồn chưa kiểm chứng');
  if(!confirmed)draftBlocks.push('chưa xác nhận thông tin');
  const source=selected && templateEvidence(selected,new Date().toISOString().slice(0,10));
  const preview=selected && source && 'fields' in selected && confirmed && !unresolved && !missing.length?
    Object.entries(selected.fields).flatMap(([key,f])=>details[key]?[f.label+': '+details[key]]:[]):[];
  const template=selected && source && {id:selected.id,version:selected.version,source,prompt:selected.prompt,preview};
  // Do not ask a stale question after filtering known or optional fields.
  const question=proposal?.question && !selected && !unresolved && missing.length>0 && missing.length<=2 &&
    suggestions?.at(-1)?.index===context.turns.length-1 &&
    JSON.stringify(missing)===JSON.stringify(proposal.missing) ? proposal.question : undefined;
  return {mode:controlled?'controlled':'flexible',origin:selected?'template':proposal?'model':'offline',
    ...(question?{question}:{}),
    ...(day?{leaveDay:day}:{}),
    sourceRequired:controlled,...(template?{template}:{}),
    outline,optional,missing,draftBlocks,exportBlocks:[...draftBlocks,'chưa duyệt phiên bản văn bản']};
}
