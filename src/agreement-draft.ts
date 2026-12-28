import { createHash } from 'node:crypto';
import { validateAgreementInput } from './agreement-input.ts';
import { controlledTemplates } from './controlled-templates.ts';
import { draftContentDigest, type DraftBlock, type DraftContent } from './handover-draft.ts';

const date = (s:string) => s.split('-').reverse().join('/');
const amount = (n:number) => new Intl.NumberFormat('vi-VN').format(n);
const vat = {included:'Đã bao gồm thuế',excluded:'Chưa bao gồm thuế',not_applicable:'Không áp dụng thuế'};
const heading = (text:string):DraftBlock => ({kind:'heading',text});
const paragraph = (text:string):DraftBlock => ({kind:'paragraph',text});

// The template only restates user facts. No handover evidence or legal defaults.
export function previewAgreement(input:unknown, confirmedDigest:string) {
  const result = validateAgreementInput(input);
  if (!result.success) return {status:'needs_input' as const,errors:result.errors};
  const f = result.data;
  const facts_digest = createHash('sha256').update(JSON.stringify(f)).digest('hex');
  if (confirmedDigest !== facts_digest) return {status:'needs_confirmation' as const};
  const parties = [['Bên cung cấp dịch vụ',f.provider],['Bên thuê dịch vụ',f.customer]] as const;
  const blocks: DraftBlock[] = [
    ...parties.flatMap(([role,p])=>[
      heading(role+': '+p.legal_name),
      paragraph('Mã định danh: '+p.identifier+'; địa chỉ: '+p.address),
      paragraph('Người đại diện: '+p.representative+'; căn cứ đại diện: '+p.authority),
    ]),
    heading('Điều 1. Phạm vi dịch vụ và nghiệm thu'),
    paragraph('Thời hạn hợp đồng: từ ngày '+date(f.effective_date)+' đến ngày '+date(f.end_date)+'.'),
    paragraph('Phạm vi công việc: '+f.scope),
    paragraph('Sản phẩm bàn giao: '+f.deliverables),
    paragraph('Tiêu chí nghiệm thu: '+f.acceptance_criteria),
    heading('Điều 2. Tiến độ thực hiện'),
    {kind:'table',headers:['Mã mốc','Công việc','Hạn hoàn thành'],
      rows:f.milestones.map(m=>[m.id,m.title,date(m.due_date)])},
    heading('Điều 3. Phí dịch vụ và thanh toán'),
    paragraph('Phí dịch vụ: '+amount(f.fee.amount)+' '+f.fee.currency+'. '+vat[f.fee.vat_treatment]+'.'),
    paragraph('Phương thức thanh toán: '+f.payment_method),
    {kind:'table',headers:['Đợt','Số tiền (VND)','Hạn thanh toán','Mốc liên quan'],
      rows:f.payment_schedule.map((p,i)=>[String(i+1),amount(p.amount),date(p.due_date),
        p.after_milestone?'Sau mốc '+p.after_milestone:'—'])},
  ];
  const template=controlledTemplates.software_services_agreement;
  const content: DraftContent = {
    document_type:'software_services_agreement',mode:'demo',generation_kind:'deterministic',
    template_version:template.version,facts_digest,blocks,
    title:template.title.toLocaleUpperCase('vi-VN'),
    notice:'Bản mẫu dùng dữ liệu giả định, không dùng để ký kết.',
    signers:parties.map(([role,p])=>[role.toLocaleUpperCase('vi-VN'),p.representative]),
  };
  return {status:'review_required' as const,draft:{...content,draft_digest:draftContentDigest(content)}};
}
