// Only self-contained statements are useful offline. Never assign unparsed prose to the current field.
const details:Record<string,string>={
  'số biên bản':'document_number','ngày bàn giao':'handover_date','địa điểm':'place',
  'tổ chức giao':'delivering_party.organization','đơn vị giao':'delivering_party.organization',
  'tổ chức nhận':'receiving_party.organization','đơn vị nhận':'receiving_party.organization',
  'chức vụ người giao':'delivering_party.role','chức vụ người nhận':'receiving_party.role',
  'mục đích':'purpose',
  'mã tài sản':'asset_id','số sê-ri':'serial','sê-ri':'serial','serial':'serial','tình trạng':'condition'
};

// Keep row references local. Only send the provider the clauses the user just wrote.
export function deviceClauses(message:string, previous:Record<string,string|undefined>, rows:number, field:string) {
  const clauses=new Map<string,string>();
  const ordinals=['nhất','hai','ba','tư','năm','sáu','bảy','tám','chín','mười'];
  const focused=field.startsWith('items.') ? field.slice(0,field.lastIndexOf('.')+1) : undefined;
  const prefixes=Array.from({length:rows},(_,i)=>'items.'+i+'.');
  let row=focused ?? (rows===1 ? 'items.0.' : undefined);
  for (const part of message.split(/\s*[,;\n]\s*|\.(?:\s+|$)|\s+và\s+/iu)) {
    if (!part) continue;
    const attr=/(?:^|\s)(?:mã(?: tài sản)?|số sê-ri|serial|sê-ri|s\/n|tình trạng|phụ kiện|ngoại quan)(?=[:\s])/iu.exec(part);
    const head=part.slice(0,attr?.index).trim().replace(/:$/u,'').toLowerCase();
    const suffix=attr ? part.slice(attr.index).toLowerCase() : '';
    const refs=new Set<string>();
    for (const prefix of prefixes) {
      for (const k of ['name','asset_id']) {
        const v=previous[prefix+k]?.toLowerCase();
        if (v && (' '+head+' ').includes(' '+v+' ')) refs.add(prefix);
        if (v && suffix.includes(' của '+v)) refs.add(prefix);
      }
    }
    const ordinal=/(?:^|\s)(?:máy|thiết bị|dòng)\s+(?:(?:thứ|số)\s+)?(\d+|nhất|hai|ba|tư|năm|sáu|bảy|tám|chín|mười)(?=[:\s]|$)/giu;
    for (const m of part.toLowerCase().matchAll(ordinal)) {
      const index=/^\d+$/u.test(m[1]) ? Number(m[1])-1 : ordinals.indexOf(m[1]);
      if (!prefixes[index]) return;
      refs.add(prefixes[index]);
    }
    if (refs.size>1 || ((refs.size || attr) && /(?:^|\s)(?:hoặc|hay|không phải|chưa rõ)(?:\s|$)/iu.test(part))) return;
    if (refs.size) row=[...refs][0];
    else if (/(?:^|\s)(?:máy|thiết bị|dòng) (?:thứ |khác|cuối|đầu|số )/iu.test(head)
      || (rows>1 && attr && head && !/^(?:sửa|đổi|cập nhật)$/iu.test(head))) return;
    if (row) clauses.set(row,[clauses.get(row),part].filter(Boolean).join(', '));
  }
  return clauses;
}

export function messageFacts(message:string, field:string|undefined, row:string|undefined) {
  const found:Record<string,string>={};
  const ambiguous=new Set<string>();
  function add(key:string,value:string) {
    if (found[key] && found[key]!==value) ambiguous.add(key);
    found[key]=value;
  }
  if (field==='handover_date' && /^(?:\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}\/\d{4})$/u.test(message))
    add(field,message);
  for (const sentence of message.normalize('NFC').split(/[;\n]+|\.(?=\s|$)/u)) {
    const line=sentence.trim();
    if (!line || /\?|(?:^|\s)(?:hoặc|hay|nếu|không phải|chưa rõ)(?:\s|$)/iu.test(line)) continue;
    const header=/^(?:soạn |lập )?biên bản bàn giao(?: thiết bị)? số\s+(\S+)\s+tại\s+([^,]+?)\s+ngày\s+(\d{4}-\d\d-\d\d|\d{1,2}\/\d{1,2}\/\d{4})$/iu.exec(line);
    if (header) {
      add('document_number',header[1]);
      add('place',header[2]);
      add('handover_date',header[3]);
      continue;
    }
    if (/^trách nhiệm\s*:/iu.test(line)) {
      // Do not silently truncate a multi-sentence agreement into a single obligation.
      const terms=message.normalize('NFC').split(/trách nhiệm\s*:/iu);
      if (terms.length===2 && terms[1].trim().replace(/\.$/u,'')===line.slice(line.indexOf(':')+1).trim())
        add('responsibilities',terms[1].trim().replace(/\.$/u,''));
      continue;
    }
    const parts=line.split(/\s*,\s*|\s+và\s+(?=(?:địa điểm|ngày bàn giao|người giao|người nhận) thành )/iu)
      .map(part=>part.replace(/^(?:(?:sửa|đổi) )?(địa điểm|ngày bàn giao|người giao|người nhận) thành /iu,'$1: '));
    let party='';
    for (const [i,part] of parts.entries()) {
      const person=/^người (giao|nhận)(?:\s*:\s*|\s+(?:là )?)(.+)$/iu.exec(part);
      if (person) {
        party=person[1].toLowerCase()==='giao'?'delivering_party.':'receiving_party.';
        if (/^thuộc /iu.test(person[2])) add(party+'organization',person[2].slice(6));
        else if (/^\p{Lu}[\p{L}'-]*(?: \p{Lu}[\p{L}'-]*){0,7}$/u.test(person[2])) add(party+'name',person[2]);
        continue;
      }
      if (party && /^thuộc /iu.test(part)) add(party+'organization',part.slice(6));
      else if (party && /^chức vụ /iu.test(part)) add(party+'role',part.replace(/^chức vụ (?:là )?/iu,''));
      else if (party && /^(?:trưởng phòng|giám đốc|nhân viên|kế toán)$/iu.test(part)) add(party+'role',part);
      else if (i===0 && field==='delivering_party.organization' && /^(?:công ty|trường|đơn vị) /iu.test(part)
        && /^người giao /iu.test(parts[1]??'')) add(field,part);
      else {
        const label=Object.keys(details).find(k=>part.toLowerCase().startsWith(k+' ') || part.toLowerCase().startsWith(k+':'));
        if (!label) continue;
        const key=details[label];
        const value=part.slice(label.length).replace(/^\s*:?\s*(?:là )?/iu,'');
        if (!value || /^(?:chưa|không rõ|có thể)(?: |$)/iu.test(value)) continue;
        if (['asset_id','serial','condition'].includes(key)) {
          if (row && (key==='condition'||!/\s/u.test(value))) add(row+key,value);
        } else add(key,value);
      }
    }
  }
  for (const key of ambiguous) delete found[key];
  return found;
}
