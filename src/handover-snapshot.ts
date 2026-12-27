import {z} from 'zod';
import {randomUUID} from 'node:crypto';
import {buildHandoverDraft,draftContentDigest,formalHandover,formalTemplate} from './handover-draft.ts';
import {validateHandoverInput} from './handover-input.ts';
import {handoverIntentLabels} from './handover-intent.ts';
import {checkedInspection,previewInspection} from './ai/review.ts';
import type {AiProvider} from './ai/provider.ts';

const edit=z.strictObject({id:z.string().uuid(),style:z.enum(['polite','short']).optional(),
  inspection:z.string().min(1).max(400).optional()});
const request=z.strictObject({facts:z.unknown(),facts_digest:z.string().regex(/^[a-f0-9]{64}$/),
  template_version:z.string().min(1),draft_digest:z.string().regex(/^[a-f0-9]{64}$/),edit:edit.optional()});
const failure=(status:number,code:string,message:string)=>({success:false as const,status,errors:[{code,path:[],message}]});

function revised(input:unknown,digest:string,changes:z.infer<typeof edit>){
  const valid=validateHandoverInput(input);
  if(!valid.success)return {...valid,status:422};
  const facts=valid.data;
  const base=buildHandoverDraft(facts,true);
  if(!base.success)return {...base,status:422};
  const notes=['Hình thức bàn giao: '+handoverIntentLabels[facts.handover_intent]+'.'];
  const check=changes.inspection && checkedInspection(facts,digest,changes.inspection);
  if(check && check.status!=='review_required')return failure(422,'blocked','Không thể xác nhận nội dung theo nguồn mẫu.');
  if(check)notes.push(check.inspectionNote);
  const evidence=check ? check.evidence : undefined;
  const content={...base.draft,...formalHandover(facts,notes,changes.style),
    revision_id:changes.id,source_digest:evidence?.sha256,
    generation_kind:check?'controlled_inspection':'deterministic'};
  const draft={...content,draft_digest:draftContentDigest(content)};
  return {success:true as const,draft,evidence};
}

export function validateHandoverSnapshot(input:unknown){
  const parsed=request.safeParse(input);
  if(!parsed.success)return failure(400,'invalid_export_request','Yêu cầu tải Word không hợp lệ.');
  const result=parsed.data.edit ? revised(parsed.data.facts,parsed.data.facts_digest,parsed.data.edit)
    : buildHandoverDraft(parsed.data.facts,parsed.data.template_version===formalTemplate);
  if(!result.success)return {...result,status:422};
  const draft=result.draft;
  if(draft.facts_digest!==parsed.data.facts_digest || draft.template_version!==parsed.data.template_version
    || draft.draft_digest!==parsed.data.draft_digest){
    return failure(409,'draft_mismatch','Dữ kiện hoặc mẫu đã đổi. Hãy kiểm tra và tạo lại bản nháp.');
  }
  return {success:true as const,draft};
}

const revision=z.strictObject({snapshot:request,message:z.string().trim().min(1).max(500)});
export async function reviseHandover(input:unknown,provider?:AiProvider){
  const parsed=revision.safeParse(input);
  if(!parsed.success)return failure(400,'invalid_revision','Yêu cầu chỉnh sửa không hợp lệ.');
  const {snapshot,message}=parsed.data;
  const current=validateHandoverSnapshot(snapshot);
  if(!current.success)return current;
  if(!current.draft.formal)return failure(422,'unsupported_layout','Chỉ sửa bản trình bày hành chính.');
  const changes={...snapshot.edit,id:randomUUID()};
  const command=message.normalize('NFC').toLowerCase().replace(/[.!]$/u,'').trim();
  if(/^(?:hãy |giúp tôi )?(?:viết lại|chỉnh|sửa)(?: (?:phần|đoạn|lời) mở đầu)? (?:cho )?(?:lịch sự|trang trọng) hơn$/u.test(command))
    changes.style='polite';
  else if(/^(?:hãy )?(?:rút gọn|viết ngắn lại) (?:phần|đoạn|lời) mở đầu$/u.test(command)) changes.style='short';
  else if(/^(?:thêm|bổ sung) (?:ghi nhận|phần kiểm tra) tình trạng thiết bị$/u.test(command)){
    if(changes.inspection)return failure(422,'duplicate','Đã có ghi nhận tình trạng trong bản này.');
    if(!provider)return failure(503,'provider_required','Cần chế độ AI để soạn theo nguồn mẫu.');
    const result=await previewInspection(snapshot.facts,snapshot.facts_digest,provider);
    if(result.status!=='review_required')return failure(422,result.status,
      result.status==='no_evidence'||result.status==='unsupported_scope'
        ? 'Nguồn mẫu chỉ áp dụng cho một thiết bị sử dụng nội bộ.'
        : 'Đề xuất chưa đạt kiểm tra nội dung. Bản cũ vẫn được giữ.');
    changes.inspection=result.wording;
  }else return failure(422,'unsupported_edit','Chỉ hỗ trợ đổi văn phong phần mở đầu hoặc bổ sung ghi nhận tình trạng thiết bị.');
  if(changes.style===snapshot.edit?.style && changes.inspection===snapshot.edit?.inspection)
    return failure(422,'unchanged','Bản hiện tại đã dùng cách diễn đạt này.');
  const result=revised(snapshot.facts,snapshot.facts_digest,changes);
  if(!result.success)return result;
  const {template_version,draft_digest}=result.draft;
  return {...result,snapshot:{...snapshot,template_version,draft_digest,edit:changes}};
}
