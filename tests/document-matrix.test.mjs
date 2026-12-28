import test from 'node:test';
import assert from 'node:assert/strict';
import {intake} from '../src/ai/intake.ts';
import {flexibleDraft} from '../src/ai/flexible-draft.ts';

// Distinct, synthetic requests. These are behavior checks, not a model benchmark.
for(const [prompt,next,field] of [
  ['Viết đơn xin nghỉ phép ngày 03/05/2027.','confirm'],
  ['Tôi muốn nghỉ ngày 31/02/2027.','clarify','thời gian nghỉ'],
  ['Soạn đơn xin nghỉ phép vì việc nhà.','clarify','thời gian nghỉ'],
  ['Mời ban nhạc họp tại phòng M.','clarify','giờ họp'],
  ['Thông báo họp lớp lúc 10 giờ.','clarify','ngày họp'],
  ['Mời đội thi họp ngày 13/11/2027 lúc 10:30.','confirm'],
  ['Thông báo họp ngày 10/04/2027 lúc 9 giờ hoặc 14 giờ.','choose','14 giờ'],
  ['Mời họp tại phòng Z hoặc phòng Y ngày 10/04/2027 lúc 8 giờ.','choose','phòng Y'],
  ['Thông báo: Hủy cuộc họp của tổ Gỗ.','confirm'],
  ['Biên bản họp: Nhóm đã chọn mẫu bìa xanh.','confirm'],
  ['Soạn thông báo.','clarify','nội dung'],
  ['Thông báo: Thay phiên trực cho [tên người].','clarify','chỗ trống'],
  ['Bản tin tuần: Đội đua về đích.','confirm'],
  ['Lời chào mừng: Chào đón các thành viên mới.','confirm'],
  ['Bài phát biểu: Cảm ơn các đội thi.','confirm'],
  ['Tin nhắn nhắc lịch: Hẹn ở bến xe chiều nay.','confirm'],
  ['Soạn hợp đồng thuê nhà giá 8 triệu.','clarify','tính theo'],
  ['Hợp đồng thuê căn hộ giá 0 đồng.','clarify','lớn hơn'],
  ['Hợp đồng thuê nhà thời hạn 0 tháng.','clarify','lớn hơn'],
  ['Hợp đồng thuê chung cư một năm, giá sáu triệu mỗi tháng.','confirm']
]){
  test('offline: '+prompt,async()=>{
    const a=await intake({prompt});
    assert.equal(a.next,next);
    if(field)assert.ok([a.question,...a.options??[]].join(' ').includes(field));
    const b=await intake({context:a.context,confirm:true});
    if(next!=='confirm'||a.plan.sourceRequired)assert.equal(b.request_digest,undefined);
    else assert.ok(b.request_digest);
  });
}

for(const [title,subject,missing,answer] of [
  ['Lời dẫn chương trình','ngày hội đọc sách','Chủ đề','Truyện cổ'],
  ['Lời tựa','tập tản văn mùa đông','Tác giả','Bút Lam'],
  ['Tin tìm đồ','chiếc thẻ thư viện','Nơi mất','bến đò'],
  ['Hướng dẫn đường đi','đi bộ đến nhà văn hóa','Điểm xuất phát','chợ cũ'],
  ['Lời thuyết minh','hiện vật trong bảo tàng','Chất liệu','gốm men xanh'],
  ['Phiếu khảo sát','thực đơn căn tin','Nhóm khách','sinh viên'],
  ['Nội dung phát thanh','chương trình câu lạc bộ','Kênh','loa trường'],
  ['Lời tri ân','buổi họp mặt','Người nhận','thầy cô'],
  ['Thư xin lỗi','trễ lịch hẹn','Lý do','tàu hoãn chuyến'],
  ['Bản mô tả sản phẩm','bình giữ nhiệt','Dung tích','700 ml'],
  ['Tóm tắt nghiên cứu','rác tái chế','Phương pháp','phỏng vấn'],
  ['Chú thích ảnh','buổi bình minh','Địa điểm','đồi thông'],
  ['Kịch bản phỏng vấn','bảo tồn nghề thủ công','Khách mời','nghệ nhân Kim'],
  ['Thông tin tuyển thành viên','đội cờ vua','Hạn đăng ký','cuối tuần'],
  ['Lịch trình tham quan','chuyến đi thực tế','Điểm đến','nhà máy giấy']
]){
  test('stubbed plan and reply: '+title,async()=>{
    const plan={outline:['Mở đầu',missing],optional:['Chữ ký'],missing:[missing,'Chữ ký'],sourceRequired:false};
    const stub=value=>({generate:async()=>JSON.stringify({...value,plan})});
    const prompt='Giúp mình viết về '+subject+'.';
    const a=await intake({prompt},stub({type:'document',title,quotes:[subject],facts:[{key:'Chủ đề chính',quote:subject}]}));
    assert.equal(a.title,title);
    assert.deepEqual(a.plan.missing,[missing]);
    const b=await intake({context:a.context,message:answer},stub({type:'update',facts:[{key:missing,quote:answer}]}));
    assert.equal(b.next,'confirm');
    assert.equal(b.details[missing],answer);
    assert.equal(b.details['Chủ đề chính'],subject);
    assert.ok((await intake({context:b.context,confirm:true})).request_digest);
  });
}

for(const [source,changed] of [
  ['Đội Sen gửi sách cho đội Sim.','Đội Sim gửi sách cho đội Sen.'],
  ['Tổ Đào không chuyển nhà.','Tổ Đào chuyển nhà.'],
  ['Nhóm Lê chưa mở bán.','Nhóm Lê mở bán.'],
  ['Khách có thể tham dự.','Khách phải tham dự.'],
  ['Tổ A nhận bàn.','Tổ A nhận bàn và cam kết bảo quản.'],
  ['Nhóm B làm mất thẻ.','Nhóm B có nghĩa vụ trả thẻ.'],
  ['Đội C hủy buổi học.','Đội C hủy buổi học và bồi thường.'],
  ['Bắt đầu lúc 09:15.','Bắt đầu lúc 09:45.'],
  ['Hẹn ngày 12/09/2027.','Hẹn ngày 09/12/2027.'],
  ['Giá vé 30.000 đồng.','Giá vé 300.000 đồng.'],
  ['Chuyển 3 hộp đến phòng 9.','Chuyển 9 hộp đến phòng 3.'],
  ['Lớp D đi dã ngoại.','Lớp D đi dã ngoại theo Điều 8.'],
  ['Đã nhận hồ sơ.','Đã nhận hồ sơ. Đã nhận hồ sơ.'],
  ['Nhận tại sảnh.','Nhận tại sảnh [địa chỉ].'],
  ['Liên hệ quản lý.','Liên hệ <script>.']
]){
  test('hard guard even with an approving stub: '+source,async()=>{
    const context={title:'Thông báo',turns:['Thông báo: '+source]};
    const {request_digest}=await intake({context,confirm:true});
    assert.ok(request_digest);
    const provider={generate:async({input})=>JSON.stringify(JSON.parse(input).paragraphs?
      {equivalent:true,issues:[],evidence:[[0]]}:{paragraphs:[changed]})};
    await assert.rejects(flexibleDraft({context,request_digest},provider),{code:'invalid_response'});
  });
}
