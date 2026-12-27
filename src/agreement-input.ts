import { z } from 'zod';
import { handoverDateSchema as date } from './handover-date.ts';
import { handoverTextSchema as text, partyIdentity } from './handover-text.ts';

// Parties and fixed VND fee adapted from prototype src/schema.ts at c4d79c1.
// Keep original spellings; normalize only when comparing identities.
const key = (s: string) => s.replace(/\p{Default_Ignorable_Code_Point}/gu,'')
  .normalize('NFC').trim().toLocaleUpperCase('vi-VN');
const company = z.strictObject({
  legal_name:partyIdentity, identifier:text, address:text, representative:partyIdentity, authority:text,
});
const amount = z.number().int().positive().max(1e12);
const agreement = z.strictObject({
  provider:company, customer:company,
  effective_date:date, end_date:date,
  scope:text, deliverables:text, acceptance_criteria:text,
  milestones:z.array(z.strictObject({id:text, title:text, due_date:date})).min(1).max(30),
  fee:z.strictObject({
    amount, currency:z.enum(['VND']), vat_treatment:z.enum(['included','excluded','not_applicable']),
  }),
  payment_method:text,
  payment_schedule:z.array(z.strictObject({
    amount, due_date:date, after_milestone:text.optional(),
  })).min(1).max(30),
});

const questions: Record<string,string> = {
  provider:'Đơn vị nào cung cấp dịch vụ? Bạn cho biết thông tin đơn vị và người đại diện nhé.',
  customer:'Đơn vị nào thuê dịch vụ? Bạn cho biết thông tin đơn vị và người đại diện nhé.',
  legal_name:'Tên pháp lý đầy đủ là gì?',
  identifier:'Mã định danh của đơn vị là gì?',
  address:'Địa chỉ của đơn vị là gì?',
  representative:'Ai là người đại diện?',
  authority:'Căn cứ đại diện là gì?',
  scope:'Công việc nào nằm trong phạm vi dịch vụ?',
  deliverables:'Các sản phẩm cần bàn giao là gì?',
  acceptance_criteria:'Hai bên sẽ nghiệm thu theo tiêu chí nào?',
  payment_method:'Hai bên chọn phương thức thanh toán nào?',
  id:'Mã mốc công việc là gì?',
  title:'Mốc này cần hoàn thành công việc gì?',
  after_milestone:'Đợt này phụ thuộc mốc nào? Nếu không phụ thuộc, hãy bỏ trường này.',
  fee:'Hai bên đã thống nhất phí, đơn vị tiền và cách xử lý thuế thế nào?',
  amount:'Số tiền là bao nhiêu? Nhập số nguyên dương, tối đa 1.000.000.000.000.',
  currency:'Đơn vị tiền là gì? Bản thử hiện chỉ hỗ trợ VND.',
  vat_treatment:'Phí đã gồm thuế, chưa gồm thuế hay hai bên ghi nhận không áp dụng?',
  effective_date:'Ngày bắt đầu có hiệu lực là ngày nào (YYYY-MM-DD)?',
  end_date:'Ngày kết thúc là ngày nào (YYYY-MM-DD)?',
  due_date:'Ngày đến hạn là ngày nào (YYYY-MM-DD)?',
  milestones:'Các mốc công việc gồm những gì? Cần từ 1 đến 30 mốc.',
  payment_schedule:'Lịch thanh toán thế nào? Cần từ 1 đến 30 đợt.',
};

function question(path: (string|number)[]) {
  const [group,row] = path;
  const prompt = questions[String(path.at(-1))] ?? 'Bạn kiểm tra lại cấu trúc dữ kiện nhé.';
  if (path.length > 1 && (group === 'customer' || group === 'provider'))
    return (group === 'customer' ? 'Với bên thuê: ' : 'Với bên cung cấp: ') + prompt;
  if (typeof row === 'number')
    return (group === 'milestones' ? 'Mốc công việc ' : 'Đợt thanh toán ') + (row+1) + ': ' + prompt;
  return prompt;
}

export function validateAgreementInput(input: unknown) {
  const result = agreement.safeParse(input);
  if (!result.success) {
    const errors = result.error.issues.map(issue => {
      const path = issue.path.map(p => typeof p === 'number' ? p : String(p));
      if (issue.code === 'unrecognized_keys')
        return {code:'unknown_field',path,message:'Có trường ngoài phạm vi hợp đồng mẫu.'};
      const value = path.reduce<unknown>((node,k) => node && typeof node === 'object' &&
        Object.hasOwn(node,k) ? Reflect.get(node,k) : undefined,input);
      const missing = value === undefined || (typeof value === 'string' && !value.trim());
      return {code:missing ? 'required' : 'invalid_value',path,message:question(path)};
    });
    return {success:false as const,errors};
  }
  const data = result.data;
  const errors: {code:string; path:(string|number)[]; message:string}[] = [];
  if (key(data.provider.identifier) === key(data.customer.identifier))
    errors.push({code:'same_party',path:['customer','identifier'],
      message:'Mã hai bên đang trùng nhau. Mã của bên thuê là gì?'});
  const ordered = data.end_date >= data.effective_date;
  if (!ordered)
    errors.push({code:'date_order',path:['end_date'],message:'Ngày kết thúc đang trước ngày hiệu lực. Bạn kiểm tra lại hai ngày nhé.'});

  const deadlines = new Map<string,string>();
  data.milestones.forEach((m,i) => {
    const id = key(m.id);
    if (deadlines.has(id))
      errors.push({code:'duplicate_milestone',path:['milestones',i,'id'],message:'Mã mốc bị trùng. Mốc này có mã nào khác?'});
    else deadlines.set(id,m.due_date);
    if (ordered && (m.due_date < data.effective_date || m.due_date > data.end_date))
      errors.push({code:'milestone_outside_term',path:['milestones',i,'due_date'],
        message:'Mốc công việc nằm ngoài thời gian hợp đồng. Ngày nào mới đúng?'});
  });

  // One currency and VAT basis for the entire schedule. 30 * 1e12 remains a safe integer.
  let total = 0;
  data.payment_schedule.forEach((p,i) => {
    total += p.amount;
    const path = ['payment_schedule',i];
    if (ordered && p.due_date < data.effective_date)
      errors.push({code:'payment_before_effective',path:[...path,'due_date'],
        message:'Hạn thanh toán đang trước ngày hiệu lực. Bạn kiểm tra lại nhé.'});
    if (!p.after_milestone) return; // An advance need not be tied to a deliverable.
    const due = deadlines.get(key(p.after_milestone));
    if (!due)
      errors.push({code:'unknown_milestone',path:[...path,'after_milestone'],
        message:'Đợt thanh toán này gắn với mốc nào trong danh sách công việc?'});
    else if (p.due_date < due)
      errors.push({code:'payment_before_milestone',path:[...path,'due_date'],
        message:'Hạn trả tiền sớm hơn mốc đã chọn. Cần sửa ngày hay liên kết mốc?'});
  });
  if (total !== data.fee.amount)
    errors.push({code:'payment_total',path:['payment_schedule'],
      message:'Tổng các đợt khác phí đã khai. Bạn kiểm tra lại phí và số tiền từng đợt nhé.'});
  return errors.length ? {success:false as const,errors} : {success:true as const,data};
}
