import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType,
  AlignmentType, HeadingLevel, Header, Footer, PageNumber, BorderStyle, TableLayoutType, VerticalAlign, LineRuleType } from 'docx';
import { validateHandoverSnapshot } from './handover-snapshot.ts';
import { createDraftReview, createInspectionReview } from './ai/review.ts';
import { previewAgreement } from './agreement-draft.ts';
import type { AiProvider } from './ai/provider.ts';
import { draftContentDigest, equipmentColumns, handoverLayout, type DraftContent } from './handover-draft.ts';
import { convertDocxToPdf } from './pdf-converter.ts';
const paragraph = (text:string, size=24, bold=false, before=0, right=false) => new Paragraph({
  alignment:right ? AlignmentType.RIGHT : undefined,
  spacing:{before,after:100,line:276}, keepLines:false, wordWrap:true,
  children:text.split(/\r\n|\r|\n/).map((line,index)=>new TextRun({text:line,break:index?1:0,font:'Times New Roman',size,bold,color:'000000'})),
});

export async function buildHandoverDocx(input:unknown) {
  const result = validateHandoverSnapshot(input);
  if (!result.success) return result;
  return renderDocx(result.draft);
}

// No arguments: a stationery download cannot render unreviewed user input.
export async function blankHandoverForm() {
  const blank: DraftContent = {
    document_type:'device_handover',mode:'blank',generation_kind:'blank',facts_digest:'',
    template_version:'blank-handover-v2',title:'BIÊN BẢN',notice:'',
    formal:handoverLayout('…………………………','……/BB-………','',''),
    blocks:[
      {kind:'paragraph',text:'Hôm nay, vào lúc …… giờ …… phút, ngày …… tháng …… năm …………,'},
      {kind:'paragraph',text:'tại ………………………………………………………………, chúng tôi gồm:'},
      ...['I. BÊN GIAO','II. BÊN NHẬN'].flatMap(text=>[
        {kind:'heading' as const,text},
        {kind:'paragraph' as const,text:'Họ và tên: …………………………………… Chức vụ: ………………………'},
        {kind:'paragraph' as const,text:'Đơn vị: ……………………………………………………………………………'}
      ]),
      {kind:'heading',text:'III. NỘI DUNG BÀN GIAO'},
      {kind:'table',headers:[...equipmentColumns],
        rows:Array.from({length:3},(_,i)=>[String(i+1),...Array(equipmentColumns.length-1).fill('')])},
      {kind:'paragraph',text:'Mục đích sử dụng: ………………………………………………………………'},
      {kind:'paragraph',text:'Phụ kiện, tài liệu kèm theo (nếu có): ……………………………………………'},
      {kind:'heading',text:'IV. TRÁCH NHIỆM CỦA CÁC BÊN'},
      {kind:'paragraph',text:'Bên giao: …………………………………………………………………………'},
      {kind:'paragraph',text:'Bên nhận: …………………………………………………………………………'},
      {kind:'paragraph',text:'Biên bản được lập thành …… bản, bên giao giữ …… bản, bên nhận giữ …… bản.'}
    ]
  };
  return (await renderDocx({...blank,draft_digest:draftContentDigest(blank)})).buffer;
}

export function createInspectionExport(provider: AiProvider, convert = convertDocxToPdf) {
  return reviewedExport(createInspectionReview(provider),convert);
}

export function createAgreementExport(convert = convertDocxToPdf) {
  return reviewedExport(createDraftReview(previewAgreement),convert);
}

function reviewedExport(review: ReturnType<typeof createDraftReview>, convert: typeof convertDocxToPdf) {
  const blocked = { success: false, code: 'review_required' } as const;
  return {
    ...review,
    async exportFiles(displayed: unknown) {
      const snapshot = review.reviewedPreview(displayed);
      if (!snapshot) return blocked;
      const docx = await renderDocx(snapshot.draft);
      if (!review.isAcknowledged(snapshot)) return blocked;
      const pdf = await convert(docx.buffer);
      if (!review.isAcknowledged(snapshot)) return blocked;
      return { ...docx, pdf };
    }
  };
}

function centered(text:string, size:number, bold=false, before=0, after=0, italics=false) {
  return new Paragraph({alignment:AlignmentType.CENTER,spacing:{before,after,line:260},
    children:[new TextRun({text,size,bold,italics,font:'Times New Roman'})]});
}

function pair(left:number, columns:Paragraph[][]) {
  const none = {style:BorderStyle.NONE,size:0,color:'FFFFFF'};
  const widths = [left,9355-left];
  return new Table({width:{size:9355,type:WidthType.DXA},columnWidths:widths,
    layout:TableLayoutType.FIXED,borders:{top:none,bottom:none,left:none,right:none,insideHorizontal:none,insideVertical:none},
    rows:[new TableRow({cantSplit:true,children:columns.map((children,i) =>
      new TableCell({width:{size:widths[i],type:WidthType.DXA},margins:{left:0,right:0},children}))})]});
}

function rule(inset:number,after=100) {
  return new Paragraph({spacing:{before:0,after,line:20,lineRule:LineRuleType.EXACT},keepNext:true,
    indent:{left:inset,right:inset},border:{bottom:{style:BorderStyle.SINGLE,size:6,space:1,color:'000000'}},
    children:[new TextRun({text:'',size:2})]});
}

export async function renderDocx(draft: DraftContent & {draft_digest:string}) {
  const f = draft.formal;
  const flexible=draft.document_type==='flexible';
  const agreement = draft.document_type === 'software_services_agreement';
  // A4 typography/table layout adapted from prototype src/render.ts at c4d79c1; demo only.
  const equipmentWidths = f ? [660,2260,1440,1440,820,730,2005] : [1450,2150,1550,850,950,2688];
  const rows = draft.blocks.flatMap<Paragraph|Table>((block,i) => {
    if (f && block.kind !== 'table') {
      const heading = block.kind === 'heading';
      const lines = block.text.split(/\r\n?|\n/);
      return lines.map((text,index)=>new Paragraph({
        alignment: heading ? AlignmentType.LEFT : AlignmentType.JUSTIFIED,
        indent:{firstLine:567}, widowControl:true,
        spacing:{before:!index && draft.blocks[i-1]?.kind==='table'?140:0,after:120,line:260},
        keepNext:heading || (i===draft.blocks.length-1 && index===lines.length-1) || draft.blocks[i+1]?.kind==='table',
        children:[new TextRun({text,font:'Times New Roman',size:26,bold:heading})]
      }));
    }
    if (block.kind !== 'table') return block.kind === 'heading'
      ? new Paragraph({text:block.text,heading:HeadingLevel.HEADING_1,keepNext:true,spacing:{before:180,after:100}})
      : paragraph(block.text);
    const widths = !agreement ? equipmentWidths : block.headers.length===3
      ? [1500,5588,2550] : [950,2600,2900,3188];
    return new Table({layout:TableLayoutType.FIXED,width:{size:f?9355:9638,type:WidthType.DXA},columnWidths:widths,
      rows:[block.headers,...block.rows].map((cells,index)=>new TableRow({tableHeader:index===0,cantSplit:index===0,
        children:cells.map((text,column)=>new TableCell({width:{size:widths[column],type:WidthType.DXA},
          verticalAlign:VerticalAlign.CENTER,margins:{top:90,bottom:90,left:f?60:100,right:f?60:100},
          shading:!f && index===0?{fill:'EDEDEB'}:undefined,
          borders:Object.fromEntries(['top','bottom','left','right'].map(edge=>[edge,{style:BorderStyle.SINGLE,size:4,color:f?'000000':'D9D9D9'}])),
          children:[f ? centered(text,24,index===0) : paragraph(text,22,index===0,0,
            agreement && block.headers[column]==='Số tiền (VND)')],
        })),
      })),
    });
  });
  const doc = new Document({creator:'VanBanAI',title:draft.title,description:flexible?undefined:draft.notice,
    styles:{default:{document:{run:{font:'Times New Roman',size:24,color:'000000'},paragraph:{spacing:{line:276,after:100}}}},
      paragraphStyles:[
        {id:'Title',name:'Title',basedOn:'Normal',run:{font:'Times New Roman',size:30,bold:true,color:'000000'}},
        {id:'Heading1',name:'Heading 1',basedOn:'Normal',run:{font:'Times New Roman',size:26,bold:true,color:'000000'},paragraph:{keepNext:true}},
      ]},
    sections:[{properties:{titlePage:!!f,page:{size:{width:11906,height:16838},margin:{top:1134,bottom:1134,left:f?1701:1134,right:f?850:1134}}},
      headers:flexible?undefined:{default:new Header({children:[f ? new Paragraph({alignment:AlignmentType.CENTER,
        children:[new TextRun({children:[PageNumber.CURRENT],size:26})]}) : paragraph(agreement?'DỰ THẢO HỢP ĐỒNG':'BẢN NHÁP DEMO CHƯA DUYỆT',18)]})},
      footers:flexible?{default:new Footer({children:[new Paragraph({alignment:AlignmentType.CENTER,
        children:[new TextRun({children:[PageNumber.CURRENT],size:20})]})]})}:
        f ? {first:new Footer({children:[centered(draft.notice,19,false,0,0,true)]}),
        default:new Footer({children:[centered(draft.notice,19,false,0,0,true)]})} : {default:new Footer({children:[new Paragraph({alignment:AlignmentType.CENTER,children:[
        new TextRun({text:`VanBanAI · ${draft.template_version} · ${draft.facts_digest.slice(0,12)} · Trang `,size:18,color:'000000'}),
        new TextRun({children:[PageNumber.CURRENT],size:18}),
      ]})]})},
      children:f ? [pair(3500,[
        [centered(f.unit,24,true),rule(1180),centered(f.number,26,false,120)],
        [centered(f.national,24,true),centered(f.motto,26,true,40),rule(1320)]
      ]), centered(draft.title,28,true,250), centered(f.subject,28,true,40),rule(4230,240),
        ...rows, pair(4677,f.signatures.map(([role,hint,name])=>[
          centered(role,26,true,140),centered(hint,24,false,30,0,true),centered(name,26,true,1100)
        ]))] : flexible ? [
          new Paragraph({text:draft.title,heading:HeadingLevel.TITLE,alignment:AlignmentType.CENTER,
            keepNext:true,spacing:{after:300}}),...rows
        ] :
        [new Paragraph({text:draft.title,heading:HeadingLevel.TITLE,alignment:AlignmentType.CENTER,spacing:{after:200}}),
        agreement ? centered(draft.notice,20,false,0,120,true) : paragraph(draft.notice,20),...rows,
        ...(draft.signers ? [new Paragraph({keepNext:true,spacing:{line:180,after:0}}),
          pair(4677,draft.signers.map(([role,name])=>[
          centered(role,24,true,120),centered('(Ký, ghi rõ họ tên)',22,false,30,0,true),
          centered(name,24,true,950)
        ]))] : [])],
    }],
  });
  return {success:true as const,buffer:await Packer.toBuffer(doc),facts_digest:draft.facts_digest,
    template_version:draft.template_version,draft_digest:draft.draft_digest};
}
