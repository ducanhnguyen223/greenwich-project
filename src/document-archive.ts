import type {Db} from 'mongodb';
import {z} from 'zod';
import {draftContentDigest} from './handover-draft.ts';
import type {Entry} from './document-revisions.ts';

const id=z.string().min(1).refine(s=>s===s.trim());
const scope=z.strictObject({workspaceId:id,ownerId:id});
type Owner=z.infer<typeof scope>;
type Snapshot=Owner & {_id:string;caseId:string;save:number;entries:Entry[];savedAt:Date};

// As in agreementCases, only trusted server code may bind a workspace and owner.
export function documentArchive(db:Db,identity:Owner){
  const owner=scope.parse(identity);
  const rows=db.collection<Snapshot>('document_history');
  async function open(caseId:string){
    const row=await rows.findOne({...owner,caseId:z.uuid().parse(caseId)},{sort:{save:-1}});
    if(!row)return null;
    if(row._id!==caseId+':'+row.save || !row.entries.length ||
      row.entries.some(({draft})=>draft.document_type!=='flexible'||draft.draft_digest!==draftContentDigest(draft)))
      throw new Error('invalid_snapshot');
    // Historical reviews never grant access to a new editing session.
    return {status:'confirm_facts' as const,save:row.save,entries:row.entries};
  }
  async function save(caseId:string,previous:number,entries:Entry[]){
    if(((await open(caseId))?.save??0)!==previous)throw new Error('stale_snapshot');
    const save=previous+1;
    const result=await rows.insertOne({...owner,_id:caseId+':'+save,caseId,save,entries,savedAt:new Date()});
    if(!result.acknowledged)throw new Error('save_unconfirmed');
    return save;
  }
  return {open,save};
}
