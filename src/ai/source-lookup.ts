import {z} from 'zod';
import {controlledTemplates} from '../controlled-templates.ts';

// Read-only bridge to a trusted server-side retriever. Field names follow the
// local prototype release contract (c4d79c1); no corpus files in this repo.
export type SourceLookup=(query:{title:string;domains:string[];asOf:string})=>Promise<unknown>;
const label=z.string().trim().min(1).max(512);
const chunk=z.object({
  id:label,revision_id:label,title:label,locator:label,text_sha256:z.string().regex(/^[a-f0-9]{64}$/),
  jurisdiction:label,party_types:z.array(label),domains:z.array(label),review_status:label,
  valid_from:z.iso.date().nullable(),valid_to:z.iso.date().nullable(),next_review_at:z.iso.datetime({offset:true})
});
const snapshot=z.object({release_id:label,chunks:z.array(chunk).max(50)});

export async function lookupSources(id:keyof typeof controlledTemplates|undefined,lookup?:SourceLookup){
  if(!id)return {status:'unscoped'};
  if(!lookup)return {status:'unavailable'};
  const {title,domains}=controlledTemplates[id];
  const now=new Date();
  const asOf=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(now);
  try{
    const raw=await lookup({title,domains:[...domains],asOf});
    if(raw===null)return {status:'no_release',asOf};
    const {release_id,chunks}=snapshot.parse(raw);
    if(new Set(chunks.map(c=>c.id)).size!==chunks.length)return {status:'unavailable'};
    // Ranking is not authorization. No party-specific rules without a confirmed party scope.
    const citations=chunks.filter(c=>c.review_status==='verified' && c.jurisdiction==='VN' &&
      !c.party_types.length && domains.some(d=>c.domains.includes(d)) &&
      c.valid_from && c.valid_from<=asOf && (!c.valid_to||asOf<c.valid_to) &&
      Date.parse(c.next_review_at)>Date.now()).slice(0,3)
      .map(({id,revision_id,title,locator,text_sha256})=>({id,revision_id,title,locator,text_sha256}));
    return citations.length?{status:'candidates',asOf,release_id,citations}:{status:'no_match',asOf};
  }catch{return {status:'unavailable'};}
}
