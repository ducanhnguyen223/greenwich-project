import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType,
  AlignmentType, HeadingLevel, Header, Footer, PageNumber, BorderStyle, TableLayoutType, VerticalAlign } from 'docx';
import { validateHandoverSnapshot } from './handover-snapshot.ts';
import { createInspectionReview } from './ai/review.ts';
import type { AiProvider } from './ai/provider.ts';
import { draftContentDigest, type DraftContent } from './handover-draft.ts';
import { convertDocxToPdf } from './pdf-converter.ts';
const paragraph = (text:string, size=24, bold=false, before=0) => new Paragraph({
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
    template_version:'blank-handover-v1',title:'BIÊN BẢN BÀN GIAO THIẾT BỊ',notice:'',
    formal:{national:'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',motto:'Độc lập - Tự do - Hạnh phúc',
      number:'Số: ……………………',signatures:['BÊN GIAO','BÊN NHẬN'].map(role=>[role,'(Ký, ghi rõ họ tên)',''])},
    blocks:[
      {kind:'paragraph',text:'Hôm nay, vào lúc …… giờ …… phút, ngày …… tháng …… năm …………, tại'},
      {kind:'paragraph',text:'………………………………………………………………………, chúng tôi gồm:'},
      ...['1. Bên giao','2. Bên nhận'].flatMap(text=>[
        {kind:'heading' as const,text},
        {kind:'paragraph' as const,text:'Họ và tên: …………………………………… Chức vụ: ………………………'},
        {kind:'paragraph' as const,text:'Đơn vị: ……………………………………………………………………………'}
      ]),
      {kind:'heading',text:'3. Nội dung bàn giao'},
      {kind:'table',headers:['Tên thiết bị','Mã tài sản','Số sê-ri','Đơn vị tính','Số lượng','Tình trạng'],
        rows:Array.from({length:3},()=>Array(6).fill(''))},
      {kind:'paragraph',text:'Mục đích sử dụng: ………………………………………………………………'},
      {kind:'paragraph',text:'Phụ kiện, tài liệu kèm theo (nếu có): ……………………………………………'},
      {kind:'heading',text:'4. Trách nhiệm của các bên'},
      {kind:'paragraph',text:'Bên giao: …………………………………………………………………………'},
      {kind:'paragraph',text:'Bên nhận: …………………………………………………………………………'},
      {kind:'paragraph',text:'Biên bản được lập thành …… bản, bên giao giữ …… bản, bên nhận giữ …… bản.'}
    ]
  };
  return (await renderDocx({...blank,draft_digest:draftContentDigest(blank)})).buffer;
}

export function createInspectionExport(provider: AiProvider, convert = convertDocxToPdf) {
  const review = createInspectionReview(provider);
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

function signatures(columns:string[][]) {
  const none = {style:BorderStyle.NONE,size:0,color:'FFFFFF'};
  return new Table({width:{size:9071,type:WidthType.DXA},columnWidths:[4535,4536],
    layout:TableLayoutType.FIXED,borders:{top:none,bottom:none,left:none,right:none,insideHorizontal:none,insideVertical:none},
    rows:[new TableRow({cantSplit:true,children:columns.map(([role,hint,name]) =>
      new TableCell({width:{size:4535,type:WidthType.DXA},children:[
        centered(role,26,true,200), centered(hint,24,false,40,0,true), centered(name,26,true,1120)
      ]}))})]});
}

async function renderDocx(draft: DraftContent & {draft_digest:string}) {
  const f = draft.formal;
  // A4 typography/table layout adapted from prototype src/render.ts at c4d79c1; demo only.
  const widths = f ? [1900,1400,1300,1290,1200,1981] : [1450,2150,1550,850,950,2688];
  const rows = draft.blocks.map((block,i) => {
    if (block.kind !== 'table') return block.kind === 'heading'
      ? new Paragraph({text:block.text,heading:HeadingLevel.HEADING_1,keepNext:true,spacing:{before:180,after:100}})
      : paragraph(block.text,f?26:24,false,f && draft.blocks[i-1]?.kind==='table'?180:0);
    return new Table({layout:TableLayoutType.FIXED,width:{size:f?9071:9638,type:WidthType.DXA},columnWidths:widths,
      rows:[block.headers,...block.rows].map((cells,index)=>new TableRow({tableHeader:index===0,cantSplit:index===0,
        children:cells.map((text,column)=>new TableCell({width:{size:widths[column],type:WidthType.DXA},
          verticalAlign:VerticalAlign.CENTER,margins:{top:90,bottom:90,left:100,right:100},
          shading:!f && index===0?{fill:'EDEDEB'}:undefined,
          borders:Object.fromEntries(['top','bottom','left','right'].map(edge=>[edge,{style:BorderStyle.SINGLE,size:4,color:f?'000000':'D9D9D9'}])),
          children:[f ? centered(text,24,index===0) : paragraph(text,22,index===0)],
        })),
      })),
    });
  });
  const doc = new Document({creator:'VanBanAI',title:draft.title,description:draft.notice,
    styles:{default:{document:{run:{font:'Times New Roman',size:24,color:'000000'},paragraph:{spacing:{line:276,after:100}}}},
      paragraphStyles:[
        {id:'Title',name:'Title',basedOn:'Normal',run:{font:'Times New Roman',size:30,bold:true,color:'000000'}},
        {id:'Heading1',name:'Heading 1',basedOn:'Normal',run:{font:'Times New Roman',size:26,bold:true,color:'000000'},paragraph:{keepNext:true}},
      ]},
    sections:[{properties:{titlePage:!!f,page:{size:{width:11906,height:16838},margin:{top:1134,bottom:1134,left:f?1701:1134,right:1134}}},
      headers:{default:new Header({children:[f ? new Paragraph({alignment:AlignmentType.CENTER,
        children:[new TextRun({children:[PageNumber.CURRENT],size:26})]}) : paragraph('BẢN NHÁP DEMO CHƯA DUYỆT',18)]})},
      footers:f ? {first:new Footer({children:[centered(draft.notice,19,false,0,0,true)]}),
        default:new Footer({children:[centered(draft.notice,19,false,0,0,true)]})} : {default:new Footer({children:[new Paragraph({alignment:AlignmentType.CENTER,children:[
        new TextRun({text:`VanBanAI · ${draft.template_version} · ${draft.facts_digest.slice(0,12)} · Trang `,size:18,color:'000000'}),
        new TextRun({children:[PageNumber.CURRENT],size:18}),
      ]})]})},
      children:f ? [centered(f.national,26,true),centered(f.motto,28,true,40),
        centered('──────────────',18), centered(draft.title,30,true,300,60),
        centered(f.number,26,false,0,280), ...rows, signatures(f.signatures)] :
        [new Paragraph({text:draft.title,heading:HeadingLevel.TITLE,alignment:AlignmentType.CENTER,spacing:{after:200}}),
        paragraph(draft.notice,20),...rows],
    }],
  });
  return {success:true as const,buffer:await Packer.toBuffer(doc),facts_digest:draft.facts_digest,
    template_version:draft.template_version,draft_digest:draft.draft_digest};
}
