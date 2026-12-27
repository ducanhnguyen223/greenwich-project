// Only self-contained statements are useful offline. Never assign unparsed prose to the current field.
const details:Record<string,string>={
  'số biên bản':'document_number','ngày bàn giao':'handover_date','địa điểm':'place',
  'tổ chức giao':'delivering_party.organization','đơn vị giao':'delivering_party.organization',
  'tổ chức nhận':'receiving_party.organization','đơn vị nhận':'receiving_party.organization',
  'chức vụ người giao':'delivering_party.role','chức vụ người nhận':'receiving_party.role',
  'mục đích':'purpose',
  'mã tài sản':'asset_id','số sê-ri':'serial','sê-ri':'serial','serial':'serial','tình trạng':'condition'
};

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
