import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType,
  AlignmentType, HeadingLevel, Header, Footer, PageNumber, BorderStyle, TableLayoutType, VerticalAlign } from 'docx';
import { validateHandoverSnapshot } from './handover-snapshot.ts';
import { createInspectionReview } from './ai/review.ts';
import type { AiProvider } from './ai/provider.ts';
import type { DraftBlock } from './handover-draft.ts';
import { convertDocxToPdf } from './pdf-converter.ts';
const paragraph = (text:string, size=24, bold=false) => new Paragraph({
  spacing:{after:100,line:276}, keepLines:false, wordWrap:true,
  children:text.split(/\r\n|\r|\n/).map((line,index)=>new TextRun({text:line,break:index?1:0,font:'Times New Roman',size,bold,color:'000000'})),
});

export async function buildHandoverDocx(input:unknown) {
  const result = validateHandoverSnapshot(input);
  if (!result.success) return result;
  return renderDocx(result.draft);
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

async function renderDocx(draft: {
  title:string; notice:string; blocks:DraftBlock[]; generation_kind:string;
  template_version:string; facts_digest:string; draft_digest:string;
}) {
  const ai = draft.generation_kind === 'ai_inspection_preview';
  // A4 typography/table layout adapted from prototype src/render.ts at c4d79c1; demo only.
  const widths = [1450,2150,1550,850,950,2688];
  const rows = draft.blocks.map(block => {
    if (block.kind !== 'table') return block.kind === 'heading'
      ? new Paragraph({text:block.text,heading:HeadingLevel.HEADING_1,keepNext:true,spacing:{before:180,after:100}})
      : paragraph(block.text);
    return new Table({layout:TableLayoutType.FIXED,width:{size:9638,type:WidthType.DXA},columnWidths:widths,
      rows:[block.headers,...block.rows].map((cells,index)=>new TableRow({tableHeader:index===0,cantSplit:index===0,
        children:cells.map((text,column)=>new TableCell({width:{size:widths[column],type:WidthType.DXA},
          verticalAlign:VerticalAlign.CENTER,margins:{top:90,bottom:90,left:100,right:100},
          shading:index===0?{fill:'EDEDEB'}:undefined,
          borders:Object.fromEntries(['top','bottom','left','right'].map(edge=>[edge,{style:BorderStyle.SINGLE,size:4,color:'D9D9D9'}])),
          children:[paragraph(text,22,index===0)],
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
    sections:[{properties:{page:{size:{width:11906,height:16838},margin:{top:1134,bottom:1134,left:1134,right:1134}}},
      headers:{default:new Header({children:[paragraph(ai ? 'VANBANAI — BẢN THỬ NGHIỆM AI' : 'BẢN NHÁP DEMO CHƯA DUYỆT',18)]})},
      footers:{default:new Footer({children:[new Paragraph({alignment:AlignmentType.CENTER,children:[
        new TextRun({text:`VanBanAI · ${draft.template_version} · ${(ai ? draft.draft_digest : draft.facts_digest).slice(0,12)} · Trang `,size:18,color:'000000'}),
        new TextRun({children:[PageNumber.CURRENT],size:18}),
      ]})]})},
      children:[new Paragraph({text:draft.title,heading:HeadingLevel.TITLE,alignment:AlignmentType.CENTER,spacing:{after:200}}),
        paragraph(draft.notice,20),...rows],
    }],
  });
  return {success:true as const,buffer:await Packer.toBuffer(doc),facts_digest:draft.facts_digest,
    template_version:draft.template_version,draft_digest:draft.draft_digest};
}
