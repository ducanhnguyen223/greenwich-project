import {z} from 'zod';
import {handoverTextSchema as text} from '../handover-text.ts';
import {checkMembers} from './candidate.ts';
import {selectTemplate} from '../controlled-templates.ts';

// Recognition carries no template ID, confirmed facts or export authority.
const suggestion=z.strictObject({
  type:z.literal('document'),
  title:text.refine(s=>s.length<=120 && !/[\r\n<>]/u.test(s)),
  quotes:z.array(text).max(32)
});

export function modelIntent(raw:string,value:unknown,request:string) {
  const {title,quotes}=suggestion.parse(value);
  checkMembers(raw,3);
  if(!quotes.every(q=>request.includes(q))) throw new Error();
  return {type:'document' as const,title:explicitTitle(request)??title,quotes:[...new Set(quotes)]};
}

function explicitTitle(input:string) {
  const label=/^(?:(?:viết|soạn|lập)(?: giúp (?:tôi|mình))? )?(thông báo|(?:thư|lời|bài|bản tin|tin nhắn) [\p{L} -]{1,50})\s*:/iu
    .exec(input.normalize('NFC').replace(/\s+/gu,' '))?.[1].trim();
  if(label)return label[0].toLocaleUpperCase('vi-VN')+label.slice(1);
}

export const clarify = (question='Bạn cần viết giấy tờ để giải quyết việc gì?') =>
  ({status:'unknown' as const,question});

export function softwareRequest(input:string) {
  const s=input.normalize('NFC');
  if (/(?:biên bản|mời|thông báo)[^.;\n]*họp[^.;\n]*hợp đồng/iu.test(s)) return;
  const agreement=/hợp đồng/iu.test(s);
  if (!agreement || !(/dịch vụ phần mềm/iu.test(s) ||
    (/(?:thiết kế|lập trình|phát triển|xây dựng)/iu.test(s) && /website|phần mềm|ứng dụng/iu.test(s)))) return;
  if (/không (?:phải|cần|muốn)|biên bản bàn giao|hợp đồng thuê|thuê (?:nhà|kho|đất)/iu.test(s))
    return 'ambiguous';
  return 'software';
}

// Limited offline vocabulary, not a list of allowed document types.
// Preserve original clauses as evidence; never infer a term, date or fee from them.
export function localIntent(request:string) {
  const s=request.normalize('NFC').replace(/\s+/gu,' ');
  if (/không (?:cần|muốn|soạn|viết)|không phải (?!thiết bị|phòng |ngày |lúc )/iu.test(s)) return;
  const meeting=/(?:cuộc |buổi )?họp/iu.test(s);
  const template=selectTemplate(s);
  const named=explicitTitle(s);
  if(named)return {type:'document' as const,title:named,quotes:[request.slice(request.indexOf(':')+1).trim()].filter(Boolean)};
  const titles=[
    template && 'fields' in template && /hợp đồng/iu.test(s) && template.title,
    /(?:muốn|xin) nghỉ(?: phép| ngày| từ| việc riêng)(?=$|[^\p{L}])/iu.test(s) && 'Xin nghỉ phép',
    /bàn giao (?:lại )?công việc/iu.test(s) && 'Biên bản bàn giao công việc',
    meeting && /biên bản/iu.test(s) && 'Biên bản họp',
    meeting && /mời/iu.test(s) && 'Thư mời họp',
    /thông báo/iu.test(s) && (meeting?'Thông báo họp':'Thông báo')
  ].filter((v):v is string=>!!v);
  if (titles.length!==1) return;
  const quotes=request.split(/[,;\n]+/u).map(s=>s.trim()).filter(Boolean).slice(0,32);
  return {type:'document' as const,title:titles[0],quotes};
}
