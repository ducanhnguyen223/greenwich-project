import {randomBytes,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {editParagraph,flexibleDraft,type FlexibleDraft,type ConfirmedDraft} from './ai/flexible-draft.ts';
import type {AiProvider} from './ai/provider.ts';
import {handoverTextSchema as text} from './handover-text.ts';
import {draftContentDigest} from './handover-draft.ts';
import type {documentArchive} from './document-archive.ts';

const positive=z.number().int().positive();
const ref=z.strictObject({caseId:z.uuid(),version:positive,stamp:z.uuid(),digest:z.string().length(64)});
const download=z.strictObject({ref,review_id:z.uuid()});
const paragraph={ref,index:z.number().int().nonnegative(),context:z.unknown()};
const command=z.discriminatedUnion('action',[
  z.strictObject({...paragraph,action:z.literal('edit'),text}),
  z.strictObject({...paragraph,action:z.literal('rewrite'),instruction:text}),
  z.strictObject({ref,action:z.literal('restore'),version:positive}),
  z.strictObject({ref,action:z.literal('change')}),
  z.strictObject({ref,action:z.literal('regenerate'),context:z.unknown(),request_digest:z.string()}),
  z.strictObject({ref,action:z.literal('review')}),
  z.strictObject({ref,action:z.literal('save')}),
  z.strictObject({ref,action:z.literal('check'),review_id:z.uuid()})
]);
export type Entry={draft:FlexibleDraft;details:Record<string,string>;kind:string;reviewedAt?:Date;restoredFrom?:number};
type Session={access:string;stamp:string;entries:Entry[];expires:number;review?:string;changing?:boolean;
  anchor:ConfirmedDraft['anchor'];save?:number;saving?:boolean;saved?:boolean};
const conflict={status:'stale_version',code:409};
const rejected={status:'edit_rejected',code:422};

// The tab keeps the independent capability in memory, never in the case ID or URL.
export function documentRevisions(provider?:AiProvider,archive?:ReturnType<typeof documentArchive>,now=Date.now){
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
    return {code:200,status:s.review?'self_acknowledged':'review_required',draft,ref,history,review_id:s.review,
      canExport:!!s.review && draft.generation_kind==='ai',canSave:!!archive,saved:!!s.saved};
  }
  function start({draft,details,anchor}:ConfirmedDraft){
    prune();
    if(sessions.size>=100)return {code:503,status:'session_capacity'};
    const caseId=randomUUID();
    const access=randomBytes(32).toString('hex');
    const s={access,anchor,stamp:randomUUID(),entries:[{draft,details,kind:'initial'}],expires:now()+3600000};
    sessions.set(caseId,s);
    return {...view(caseId,s),access};
  }
  function lookup(base:z.infer<typeof ref>,key?:string){
    prune();
    const s=sessions.get(base.caseId);
    if(!s || s.access!==key)return {code:403,status:'session_unavailable'};
    const current=s.entries.at(-1)!;
    if(base.stamp!==s.stamp || base.version!==s.entries.length || base.digest!==current.draft.draft_digest)
      return conflict;
    return {session:s,current};
  }
  function reviewed(value:unknown,key?:string){
    const parsed=download.safeParse(value);
    if(!parsed.success)return {code:400,status:'invalid_export_request'};
    const {ref,review_id}=parsed.data;
    const found=lookup(ref,key);
    if(!('session' in found))return found;
    const {session,current:{draft}}=found;
    const valid=()=>session.review===review_id && session.stamp===ref.stamp && now()<session.expires;
    if(!valid() || draft.generation_kind!=='ai' || draftContentDigest(draft)!==ref.digest)return conflict;
    return {draft,version:ref.version,valid};
  }
  async function run(value:unknown,key?:string){
    const parsed=command.safeParse(value);
    if(!parsed.success)return {code:400,status:'invalid_command'};
    const cmd=parsed.data;
    const {caseId,version,stamp}=cmd.ref;
    const found=lookup(cmd.ref,key);
    if(!('session' in found))return found;
    const {session:s,current}=found;
    if(!!s.changing!==(cmd.action==='regenerate'))return conflict;
    if(cmd.action==='check')return cmd.review_id===s.review?{code:200,status:'self_acknowledged'}:conflict;
    if(s.saving)return conflict;
    if(cmd.action==='save'){
      if(!archive || s.saved)return conflict;
      s.saving=true;
      try{
        s.save=await archive.save(caseId,s.save??0,structuredClone(s.entries));
        s.saved=true;
        return view(caseId,s);
      }catch{return {code:503,status:'save_unconfirmed'};}
      finally{s.saving=false;}
    }
    if(cmd.action==='change'){
      if(version>=50)return {code:409,status:'history_full'};
      s.changing=true;
      s.review=undefined;
    }else if(cmd.action==='review'){
      if(s.review)return conflict;
      s.review=randomUUID();
      current.reviewedAt=new Date(now());
    }else{
      if(version>=50)return {code:409,status:'history_full'};
      let draft:FlexibleDraft|undefined;
      let details=current.details;
      let anchor=s.anchor;
      if(cmd.action==='restore'){
        const old=s.entries[cmd.version-1]?.draft;
        if(!old || cmd.version>=version || old.facts_digest!==current.draft.facts_digest ||
          draftContentDigest(old)!==old.draft_digest)return rejected;
        draft=old;
      }else if(cmd.action==='regenerate'){
        const result=await flexibleDraft({context:cmd.context,request_digest:cmd.request_digest},provider,s.anchor);
        if(result.status==='semantic_mismatch'||result.status==='reconcile_changes')return {code:422,...result};
        if(result.status!=='review_required'||result.draft.title!==current.draft.title)return rejected;
        draft=result.draft;
        details=result.details;
        anchor=result.anchor;
      }else{
        draft=await editParagraph(current.draft,cmd,provider);
      }
      if(!draft)return rejected;
      // Another review, correction or edit can finish while the model is running.
      if(s.stamp!==stamp || s.saving || s.expires<=now())return conflict;
      s.anchor=anchor;
      s.entries.push({draft,details,kind:cmd.action,...(cmd.action==='restore'?{restoredFrom:cmd.version}:{})});
      s.review=undefined;
      s.changing=false;
    }
    s.stamp=randomUUID();
    s.saved=false;
    return view(caseId,s);
  }
  return {start,run,reviewed};
}
