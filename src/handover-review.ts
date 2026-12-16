import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {validateHandoverSnapshot} from './handover-snapshot.ts';

type Review={id:string;draft_digest:string;state:'self_acknowledged';expires_at:number};
const checkRequest=z.strictObject({review_id:z.string().uuid(),snapshot:z.unknown()});
const failure=(status:number,code:string,message:string)=>({success:false as const,status,errors:[{code,path:[],message}]});

export function createHandoverReviewStore({now=Date.now,ttlMs=900000,maxEntries=100}={}){
  if(!Number.isSafeInteger(ttlMs)||ttlMs<=0||!Number.isSafeInteger(maxEntries)||maxEntries<=0)throw new RangeError('Invalid review bounds');
  const records=new Map<string,Review>();
  const prune=(time:number)=>{for(const [id,record] of records)if(record.expires_at<=time)records.delete(id);};
  return {
    issue(input:unknown){
      const result=validateHandoverSnapshot(input);if(!result.success)return result;
      const time=now();prune(time);
      if(records.size>=maxEntries)return failure(503,'review_capacity','Bộ nhớ rà soát đang đầy. Hãy thử lại sau.');
      const review:Review={id:randomUUID(),draft_digest:result.draft.draft_digest,state:'self_acknowledged',expires_at:time+ttlMs};
      records.set(review.id,review);
      return {success:true as const,review:{...review}};
    },
    check(input:unknown){
      const parsed=checkRequest.safeParse(input);
      if(!parsed.success)return failure(400,'invalid_review_request','Yêu cầu kiểm tra rà soát không hợp lệ.');
      const result=validateHandoverSnapshot(parsed.data.snapshot);if(!result.success)return result;
      prune(now());const review=records.get(parsed.data.review_id);
      if(!review)return failure(410,'review_unavailable','Bản ghi rà soát không còn hiệu lực. Hãy rà soát lại.');
      if(review.draft_digest!==result.draft.draft_digest)return failure(409,'review_mismatch','Bản ghi rà soát không thuộc nội dung này.');
      return {success:true as const,review:{...review}};
    },
  };
}
