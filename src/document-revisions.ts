import {randomBytes,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {editParagraph,flexibleDraft,type FlexibleDraft} from './ai/flexible-draft.ts';
import type {AiProvider} from './ai/provider.ts';
import {handoverTextSchema as text} from './handover-text.ts';
import {draftContentDigest} from './handover-draft.ts';

const positive=z.number().int().positive();
const ref=z.strictObject({caseId:z.uuid(),version:positive,stamp:z.uuid(),digest:z.string().length(64)});
const paragraph={ref,index:z.number().int().nonnegative(),context:z.unknown()};
const command=z.discriminatedUnion('action',[
  z.strictObject({...paragraph,action:z.literal('edit'),text}),
  z.strictObject({...paragraph,action:z.literal('rewrite'),instruction:text}),
  z.strictObject({ref,action:z.literal('restore'),version:positive}),
  z.strictObject({ref,action:z.literal('change')}),
  z.strictObject({ref,action:z.literal('regenerate'),context:z.unknown(),request_digest:z.string()}),
  z.strictObject({ref,action:z.literal('review')}),
  z.strictObject({ref,action:z.literal('check'),review_id:z.uuid()})
]);
type Entry={draft:FlexibleDraft;kind:string;reviewedAt?:Date;restoredFrom?:number};
type Session={access:string;stamp:string;entries:Entry[];expires:number;review?:string;changing?:boolean};
const conflict={status:'stale_version',code:409};
const rejected={status:'edit_rejected',code:422};

// The tab keeps the independent capability in memory, never in the case ID or URL.
export function documentRevisions(provider?:AiProvider,now=Date.now){
  const sessions=new Map<string,Session>();
  function prune(){
    for(const [id,s] of sessions)if(s.expires<=now())sessions.delete(id);
  }
  function view(caseId:string,s:Session){
    const draft=s.entries.at(-1)!.draft;
    const ref={caseId,version:s.entries.length,stamp:s.stamp,digest:draft.draft_digest};
    if(s.changing)return {status:'needs_confirmation',ref,code:200};
    const history=s.entries.map((e,i)=>({version:i+1,kind:e.kind,reviewed:!!e.reviewedAt,
      restorable:i+1<ref.version && e.draft.facts_digest===draft.facts_digest}));
    return {code:200,status:s.review?'self_acknowledged':'review_required',draft,ref,history,review_id:s.review};
  }
  function start(draft:FlexibleDraft){
    prune();
    if(sessions.size>=100)return {code:503,status:'session_capacity'};
    const caseId=randomUUID();
    const access=randomBytes(32).toString('hex');
    const s={access,stamp:randomUUID(),entries:[{draft,kind:'initial'}],expires:now()+3600000};
    sessions.set(caseId,s);
    return {...view(caseId,s),access};
  }
  async function run(value:unknown,key?:string){
    const parsed=command.safeParse(value);
    if(!parsed.success)return {code:400,status:'invalid_command'};
    const cmd=parsed.data;
    const {caseId,version,digest,stamp}=cmd.ref;
    prune();
    const s=sessions.get(caseId);
    if(!s || s.access!==key)return {code:403,status:'session_unavailable'};
    const current=s.entries.at(-1)!;
    if(stamp!==s.stamp || version!==s.entries.length || digest!==current.draft.draft_digest)return conflict;
    if(!!s.changing!==(cmd.action==='regenerate'))return conflict;
    if(cmd.action==='check')return cmd.review_id===s.review?{code:200,status:'self_acknowledged'}:conflict;
    if(cmd.action==='change'){
      s.changing=true;
      s.review=undefined;
    }else if(cmd.action==='review'){
      if(s.review)return conflict;
      s.review=randomUUID();
      current.reviewedAt=new Date(now());
    }else{
      if(version>=50)return {code:409,status:'history_full'};
      let draft:FlexibleDraft|undefined;
      if(cmd.action==='restore'){
        const old=s.entries[cmd.version-1]?.draft;
        if(!old || cmd.version>=version || old.facts_digest!==current.draft.facts_digest ||
          draftContentDigest(old)!==old.draft_digest)return rejected;
        draft=old;
      }else if(cmd.action==='regenerate'){
        const result=await flexibleDraft({context:cmd.context,request_digest:cmd.request_digest},provider);
        if(result.status!=='review_required'||result.draft.title!==current.draft.title)return rejected;
        draft=result.draft;
      }else{
        draft=await editParagraph(current.draft,cmd,provider);
      }
      if(!draft)return rejected;
      // Another review, correction or edit can finish while the model is running.
      if(s.stamp!==stamp || s.expires<=now())return conflict;
      s.entries.push({draft,kind:cmd.action,...(cmd.action==='restore'?{restoredFrom:cmd.version}:{})});
      s.review=undefined;
      s.changing=false;
    }
    s.stamp=randomUUID();
    return view(caseId,s);
  }
  return {start,run};
}
