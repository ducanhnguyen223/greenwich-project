import {documentTypes} from './document-types.ts';

// Template identity is separate from renderer availability. Fixture passages
// describe demo behaviour, not a legal rule or a production source.
const fixture=(id:string,quote:string)=>({kind:'fixture' as const,id,revision:1,quote});

// Offline fallback: preserve a quantity verbatim; never convert words to money.
const numeral=/(?:\d+(?:[.,]\d+)*|(?:một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)(?:\s+(?:mươi|mốt|một|hai|ba|bốn|lăm|sáu|bảy|tám|chín)){0,2})/u;
function quantity(label:RegExp,unit:RegExp,includeLabel=false){
  const span=numeral.source+'\\s*'+unit.source+'(?!\\p{L})';
  return new RegExp(label.source+'\\s+'+(includeLabel?span:'('+span+')'),'giu');
}

export const controlledTemplates={
  device_handover:{
    domains:['ban_giao_tai_san'],
    id:'device_handover',title:documentTypes.device_handover,version:'handover-demo-v1',
    match:/bàn giao thiết bị/iu,
    prompt:'Chỉ dùng thông tin giao nhận và trách nhiệm do hai bên cung cấp.',
    outline:['Các bên bàn giao','Thiết bị bàn giao','Mục đích','Trách nhiệm'],
    source:fixture('device-input','Giữ riêng từng dòng thiết bị và mã của từng dòng.')
  },
  software_services_agreement:{
    domains:['hop_dong','dan_su'],
    id:'software_services_agreement',title:documentTypes.software_services_agreement,version:'software-services-demo-v1',
    match:/hợp đồng dịch vụ phần mềm/iu,
    prompt:'Giữ đúng bên cung cấp, bên thuê, các mốc, tiền tệ và thuế đã khai.',
    outline:['Các bên','Phạm vi dịch vụ và nghiệm thu','Tiến độ thực hiện','Phí dịch vụ và thanh toán'],
    source:fixture('software-input','Không coi tiền ứng trước là tổng giá trị dịch vụ.')
  },
  housing_lease:{
    domains:['hop_dong','dan_su'],
    id:'housing_lease',title:'Hợp đồng thuê nhà',version:'housing-lease-outline-v1',
    match:/thuê (?:nhà|căn hộ|chung cư)/iu,
    prompt:'Chỉ phác thảo theo dữ kiện đã xác nhận; không tự tính tiền cọc hoặc thêm điều khoản.',
    outline:['Các bên và nhà cho thuê','Thời hạn thuê','Giá thuê và kỳ tính','Đặt cọc nếu có','Nội dung cần đối chiếu'],
    source:fixture('lease-input','Đơn vị thời hạn, giá và kỳ tính tiền phải được giữ riêng.'),
    optional:['đặt cọc'],
    gaps(details:Record<string,string>){
      const zero=/^0+(?:[.,]0+)?\s/u;
      const gaps:string[]=[];
      if(zero.test(details.duration??''))gaps.push('thời hạn thuê lớn hơn 0');
      if(zero.test(details.price??''))gaps.push('giá thuê lớn hơn 0');
      else if(details.price && !details.period)gaps.push('kỳ tính tiền thuê');
      return gaps;
    },
    fields:{
      duration:{label:'Thời hạn thuê',pattern:quantity(/(?:thuê(?: nhà| căn hộ| chung cư)?|thời hạn(?: thuê)?)(?: là| trong|:)?/,/(?:tháng|năm|ngày)/)},
      price:{label:'Giá thuê',pattern:quantity(/(?:tiền thuê|giá(?: thuê)?)(?: là|:)?/,/(?:triệu|nghìn|đồng|VND)(?: đồng)?/)},
      deposit:{label:'Đặt cọc',pattern:quantity(/(?:đặt )?cọc(?: là| bằng|:)?/,/(?:tháng|triệu|đồng|VND)/,true)},
      period:{label:'Kỳ tính',pattern:/(?:^|triệu|nghìn|đồng|VND|tính(?: cho)?|tiền thuê|giá thuê)\s*((?:mỗi |từng |hàng |hằng |một |\/\s*|theo )(?:tháng|năm|tuần|quý|ngày))/giu}
    }
  }
} as const;

export function selectTemplate(subject:string){
  const matches=Object.values(controlledTemplates).filter(t=>t.match.test(subject.normalize('NFC')));
  return matches.length===1?matches[0]:undefined;
}
