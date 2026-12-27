import {z} from 'zod';
import {buildHandoverDraft,formalTemplate} from './handover-draft.ts';

const request=z.strictObject({facts:z.unknown(),facts_digest:z.string().regex(/^[a-f0-9]{64}$/),
  template_version:z.string().min(1),draft_digest:z.string().regex(/^[a-f0-9]{64}$/)});
const failure=(status:number,code:string,message:string)=>({success:false as const,status,errors:[{code,path:[],message}]});

export function validateHandoverSnapshot(input:unknown){
  const parsed=request.safeParse(input);
  if(!parsed.success)return failure(400,'invalid_export_request','Yêu cầu tải Word không hợp lệ.');
  const result=buildHandoverDraft(parsed.data.facts,parsed.data.template_version===formalTemplate);
  if(!result.success)return {...result,status:422};
  const draft=result.draft;
  if(draft.facts_digest!==parsed.data.facts_digest || draft.template_version!==parsed.data.template_version
    || draft.draft_digest!==parsed.data.draft_digest){
    return failure(409,'draft_mismatch','Dữ kiện hoặc mẫu đã đổi. Hãy kiểm tra và tạo lại bản nháp.');
  }
  return {success:true as const,draft};
}
