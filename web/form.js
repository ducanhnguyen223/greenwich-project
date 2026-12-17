const form = document.querySelector('form');
const result = document.querySelector('#result');
const errorList = document.querySelector('#error-list');
const addButton = document.querySelector('#add-item');
const submitButton = form.querySelector('[type=submit]');
const review = document.querySelector('#review');
const reviewContent = document.querySelector('#review-content');
const confirmButton = document.querySelector('#confirm-facts');
const draftButton = document.querySelector('#generate-draft');
const draftPanel = document.querySelector('#draft-panel');
const draftContent = document.querySelector('#draft-content');
const draftStatus = document.querySelector('#draft-status');
const downloadButton = document.querySelector('#download-docx');
const pdfButton = document.querySelector('#download-pdf');
const exportStatus = document.querySelector('#export-status');
const acknowledgeButton = document.querySelector('#acknowledge-draft');
const contentReviewStatus = document.querySelector('#content-review-status');
const general = [
  ['document_number', 'Số biên bản'], ['handover_date', 'Ngày bàn giao', 'date'],
  ['place', 'Địa điểm', 'text', true], ['handover_intent', 'Mục đích bàn giao', 'select', true],
  ['purpose', 'Nội dung / mục đích sử dụng', 'textarea', true],
  ['responsibilities', 'Trách nhiệm do hai bên cung cấp', 'textarea', true],
];
const partyFields = [['name', 'Họ và tên'], ['role', 'Vai trò / chức vụ'], ['organization', 'Tổ chức']];
const itemFields = [['asset_id', 'Mã tài sản'], ['name', 'Tên thiết bị'], ['serial', 'Số serial'],
  ['quantity', 'Số lượng', 'number'], ['unit', 'Đơn vị tính'], ['condition', 'Tình trạng']];
// Display labels follow handover-intent.ts; the API remains the validation authority.
const intents = [
  ['', 'Chọn mục đích bàn giao'],
  ['internal_use', 'Giao để quản lý/sử dụng; không thể hiện chuyển quyền sở hữu'],
  ['temporary_loan', 'Giao tạm thời; có thỏa thuận về thời hạn hoặc việc hoàn trả'],
  ['ownership_transfer', 'Giao kèm thỏa thuận về chuyển quyền sở hữu'],
];
const intentNames = ['', 'Quản lý / sử dụng', 'Bàn giao tạm thời', 'Thỏa thuận chuyển sở hữu'];
let revision = 0;
let itemCount = 1;
let reviewedRevision = -1;
let reviewedFacts = null;
let confirmedFacts = null;
let draftRequest = 0;
let currentDraft = null;
let reviewReceipt = null;
let reviewRequest = 0;
let reviewAbort = null;
let exportRequest = 0;
let exportAbort = null;

function clearDraft() {
  draftRequest++;
  exportRequest++;
  exportAbort?.abort(); exportAbort = null;
  currentDraft = null;
  reviewRequest++;
  reviewAbort?.abort(); reviewAbort = null;
  reviewReceipt = null;
  acknowledgeButton.disabled = true;
  contentReviewStatus.textContent = '';
  draftPanel.removeAttribute('data-content-review-state');
  draftPanel.removeAttribute('data-reviewed-draft-digest');
  downloadButton.disabled = true;
  pdfButton.disabled = true;
  exportStatus.textContent = '';
  draftPanel.hidden = true;
  draftPanel.removeAttribute('data-status'); draftPanel.removeAttribute('data-facts-digest');
  draftPanel.removeAttribute('data-draft-digest');
  draftContent.replaceChildren();
  draftStatus.textContent = '';
  draftButton.disabled = true;
}
function showDraft(draft) {
  document.querySelector('#draft-title').textContent = draft.title;
  document.querySelector('#draft-notice').textContent = draft.notice;
  document.querySelector('#draft-meta').textContent = 'Chưa duyệt · Mẫu ' + draft.template_version
    + ' · Nội dung ' + draft.draft_digest.slice(0, 12) + ' · Dữ kiện ' + draft.facts_digest.slice(0, 12);
  for (const block of draft.blocks) {
    if (block.kind !== 'table') {
      const text = document.createElement(block.kind === 'heading' ? 'h4' : 'p');
      text.textContent = block.text; draftContent.append(text); continue;
    }
    const wrapper = document.createElement('div'); wrapper.className = 'draft-table'; wrapper.tabIndex = 0;
    wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', 'Bảng thiết bị, cuộn ngang để xem đủ cột');
    const table = document.createElement('table');
    const caption = document.createElement('caption'); caption.textContent = 'Danh sách thiết bị — cuộn bảng để xem đủ cột';
    const head = document.createElement('thead'); const body = document.createElement('tbody');
    for (const [index, cells] of [block.headers, ...block.rows].entries()) {
      const row = document.createElement('tr');
      for (const value of cells) {
        const cell = document.createElement(index === 0 ? 'th' : 'td');
        if (index === 0) cell.scope = 'col';
        cell.textContent = value; row.append(cell);
      }
      (index === 0 ? head : body).append(row);
    }
    table.append(caption, head, body); wrapper.append(table); draftContent.append(wrapper);
  }
  draftPanel.dataset.status = draft.status; draftPanel.dataset.factsDigest = draft.facts_digest;
  draftPanel.dataset.draftDigest = draft.draft_digest;
  currentDraft = {facts_digest:draft.facts_digest,template_version:draft.template_version,draft_digest:draft.draft_digest};
  draftPanel.dataset.contentReviewState = 'required';
  acknowledgeButton.disabled = false;
  downloadButton.disabled = pdfButton.disabled = true;
  draftPanel.hidden = false; document.querySelector('#draft-title').focus();
  status('Đã tạo bản nháp demo từ dữ kiện đã xác nhận. Chưa duyệt nội dung.', 'success');
}
acknowledgeButton.addEventListener('click', async () => {
  if (!currentDraft || !confirmedFacts || reviewedRevision !== revision || draftPanel.hidden
    || acknowledgeButton.disabled || reviewReceipt?.draft_digest === currentDraft.draft_digest) return;
  const snapshot = {facts:confirmedFacts,...currentDraft}, request = ++reviewRequest;
  const controller = new AbortController(); reviewAbort = controller;
  acknowledgeButton.disabled = true;
  draftPanel.dataset.contentReviewState = 'pending';
  contentReviewStatus.textContent = 'Đang gửi yêu cầu ghi nhận rà soát tới server…';
  try {
    const response = await fetch('/api/handovers/reviews', {method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(snapshot),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
    if (request !== reviewRequest || currentDraft?.draft_digest !== snapshot.draft_digest) return;
    if (response.status === 409) {
      clearReview(); status('Nội dung đã đổi. Hãy kiểm tra và tạo lại bản nháp trước khi rà soát.', 'error');
      result.focus(); return;
    }
    const body = await response.json();
    if (request !== reviewRequest || currentDraft?.draft_digest !== snapshot.draft_digest) return;
    const receipt = body.review;
    if (!response.ok || body.success !== true || receipt?.state !== 'self_acknowledged'
      || receipt.draft_digest !== snapshot.draft_digest || typeof receipt.id !== 'string'
      || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(receipt.id)
      || !Number.isSafeInteger(receipt.expires_at) || receipt.expires_at <= Date.now()
      || !Number.isFinite(new Date(receipt.expires_at).getTime())) {
      throw new Error('Review request failed');
    }
    reviewReceipt = receipt;
    exportStatus.textContent = '';
    downloadButton.disabled = pdfButton.disabled = false;
    draftPanel.dataset.contentReviewState = 'self_acknowledged';
    draftPanel.dataset.reviewedDraftDigest = receipt.draft_digest;
    contentReviewStatus.textContent = 'Server đã ghi nhận tạm lời tự khai rà soát nội dung '
      + receipt.draft_digest.slice(0, 12) + '; hết hạn lúc ' + new Date(receipt.expires_at).toLocaleTimeString('vi-VN')
      + '. Không phải phê duyệt hoặc chứng nhận pháp lý.';
    status('Đã ghi nhận rà soát. Có thể tải Word hoặc PDF demo.', 'success');
    contentReviewStatus.focus();
  } catch {
    if (request === reviewRequest) {
      draftPanel.dataset.contentReviewState = 'required';
      contentReviewStatus.textContent = 'Không ghi nhận được rà soát trên server. Bản nháp vẫn được giữ; hãy thử lại.';
    }
  } finally { if (request === reviewRequest) {reviewAbort = null; acknowledgeButton.disabled = !!reviewReceipt;} }
});
draftButton.addEventListener('click', async () => {
  if (!confirmedFacts || reviewedRevision !== revision || review.dataset.state !== 'confirmed' || draftButton.disabled) return;
  const snapshot = confirmedFacts;
  clearDraft();
  const request = draftRequest;
  draftStatus.textContent = 'Đang dựng bản nháp demo…';
  status(draftStatus.textContent);
  try {
    const response = await fetch('/api/handovers/drafts', {method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(snapshot),signal:AbortSignal.timeout(10000)});
    const body = await response.json();
    if (request !== draftRequest) return;
    if (!response.ok || body.success !== true) throw new Error('Draft request failed');
    showDraft(body.draft); draftStatus.textContent = 'Đã tạo bản nháp demo. Cần rà soát nội dung; chưa được duyệt.';
  } catch {
    if (request === draftRequest) {
      draftStatus.textContent = 'Không tạo được bản nháp. Dữ kiện đã xác nhận vẫn được giữ; hãy thử lại.';
      status(draftStatus.textContent, 'error');
    }
  } finally { if (request === draftRequest) draftButton.disabled = !confirmedFacts; }
});

async function downloadDocument(format) {
  const button = format === 'pdf' ? pdfButton : downloadButton;
  const label = format === 'pdf' ? 'PDF' : 'Word';
  if (!currentDraft || !reviewReceipt || !confirmedFacts || reviewedRevision !== revision || button.disabled) return;
  const request = ++exportRequest;
  const snapshot = {facts:confirmedFacts,...currentDraft};
  const controller = new AbortController(); exportAbort = controller;
  downloadButton.disabled = pdfButton.disabled = true;
  exportStatus.textContent = 'Đang tạo file ' + label + ' demo…';
  status(exportStatus.textContent);
  try {
    const response = await fetch('/api/handovers/' + format, {method:'POST',headers:{'Content-Type':'application/json','X-Review-Id':reviewReceipt.id},
      body:JSON.stringify(snapshot),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(format === 'pdf' ? 35000 : 10000)])});
    if (request !== exportRequest) return;
    if (response.status === 410) {
      reviewReceipt = null;
      delete draftPanel.dataset.reviewedDraftDigest;
      draftPanel.dataset.contentReviewState = 'required';
      acknowledgeButton.disabled = false;
      exportStatus.textContent = '';
      contentReviewStatus.textContent = 'Bản ghi không còn hiệu lực. Hãy rà soát lại trước khi tải.';
      status(contentReviewStatus.textContent, 'error');
      acknowledgeButton.focus();
      return;
    }
    if (response.status === 409) {
      clearReview();
      status('Dữ kiện hoặc mẫu đã đổi. Hãy kiểm tra và tạo lại bản nháp trước khi tải ' + label + '.', 'error');
      result.focus(); return;
    }
    if (!response.ok) throw new Error('Export request failed');
    const blob = await response.blob();
    if (request !== exportRequest) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'VanBanAI-Handover-Demo.' + format;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    exportStatus.textContent = 'Đã gửi file ' + label + ' demo tới trình duyệt để tải. Nội dung vẫn chưa được duyệt.';
    status(exportStatus.textContent, 'success');
  } catch {
    if (request === exportRequest) {
      exportStatus.textContent = format === 'pdf'
        ? 'Không tải được PDF. Bản nháp vẫn được giữ; kiểm tra LibreOffice/kết nối, thử lại hoặc tải Word.'
        : 'Không tải được Word. Bản nháp vẫn được giữ; hãy kiểm tra kết nối rồi thử lại.';
      status(exportStatus.textContent, 'error');
    }
  } finally {
    if (request === exportRequest) {exportAbort = null; downloadButton.disabled = pdfButton.disabled = !reviewReceipt;}
  }
}
downloadButton.addEventListener('click', () => downloadDocument('docx'));
pdfButton.addEventListener('click', () => downloadDocument('pdf'));

function clearReview() {
  reviewedFacts = confirmedFacts = null;
  clearDraft();
  reviewedRevision = -1;
  review.hidden = true;
  review.dataset.state = '';
  reviewContent.replaceChildren();
  confirmButton.disabled = true;
  confirmButton.textContent = 'Xác nhận dữ kiện';
}
function showReview(data) {
  reviewedFacts = structuredClone(data);
  const group = (title, fields) => {
    const section = document.createElement('div'); section.className = 'review-group';
    const heading = document.createElement('h3'); heading.textContent = title;
    const list = document.createElement('dl');
    for (const [name, label, value] of fields) {
      const term = document.createElement('dt'); term.textContent = label;
      const detail = document.createElement('dd'); detail.dataset.field = name; detail.textContent = value;
      list.append(term, detail);
    }
    section.append(heading, list); reviewContent.append(section);
  };
  group('Thông tin biên bản', general.map(([name, label]) => [name, label,
    name === 'handover_intent' ? intents.find(([id]) => id === data[name])[1] : data[name]]));
  for (const [name, title] of [['delivering_party', 'Bên giao'], ['receiving_party', 'Bên nhận']]) {
    group(title, partyFields.map(([key, label]) => [name + '.' + key, label, data[name][key]]));
  }
  data.items.forEach((item, index) => group('Thiết bị ' + (index + 1),
    itemFields.map(([key, label]) => [`items.${index}.${key}`, label, String(item[key])])));
  reviewedRevision = revision;
  review.dataset.state = 'review';
  review.hidden = false;
  confirmButton.disabled = false;
  document.querySelector('#review-title').focus();
}
document.querySelector('#edit-facts').addEventListener('click', () => {
  changed(); form.elements.namedItem('document_number').focus();
});
confirmButton.addEventListener('click', () => {
  if (reviewedRevision !== revision || review.hidden || submitButton.disabled) return;
  review.dataset.state = 'confirmed';
  confirmedFacts = reviewedFacts;
  draftButton.disabled = false;
  confirmButton.disabled = true;
  confirmButton.textContent = 'Đã xác nhận';
  status('Đã xác nhận dữ kiện đang xem trong phiên này. Chưa tạo bản nháp hoặc duyệt nội dung.', 'success');
  result.focus();
});

function field(name, label, type = 'text', wide = false, value = '') {
  const wrapper = document.createElement('div');
  wrapper.className = 'field' + (wide ? ' wide' : '');
  const caption = document.createElement('label');
  caption.htmlFor = name;
  caption.textContent = label;
  const input = document.createElement(type === 'textarea' || type === 'select' ? type : 'input');
  if (input.tagName === 'INPUT') input.type = type;
  if (type === 'select') intents.forEach(([id, text], index) => input.add(new Option(intentNames[index] || text, id)));
  if (type === 'number') { input.min = '1'; input.max = '100000'; input.step = '1'; }
  input.id = input.name = name;
  input.dataset.label = label;
  input.value = value;
  input.setAttribute('aria-required', 'true');
  input.setAttribute('aria-describedby', name + '-error');
  const error = document.createElement('span');
  error.id = name + '-error';
  error.className = 'field-error';
  wrapper.append(caption, input, error);
  if (type === 'select') {
    const description = document.createElement('span');
    description.id = 'intent-description'; description.className = 'hint';
    const describe = () => { description.textContent = intents.find(([id]) => id === input.value)?.[1] || ''; };
    input.addEventListener('input', describe); input.addEventListener('change', describe); describe();
    input.setAttribute('aria-describedby', description.id + ' ' + error.id);
    wrapper.append(description);
  }
  return wrapper;
}
for (const definition of general) document.querySelector('#general-fields').append(field(...definition));
for (const [key, title] of [['delivering_party', 'Bên giao'], ['receiving_party', 'Bên nhận']]) {
  const group = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = title;
  group.append(legend);
  for (const [name, label] of partyFields) group.append(field(key + '.' + name, label + ' — ' + title.toLowerCase()));
  document.querySelector('#party-fields').append(group);
}
const getValue = name => form.elements.namedItem(name).value;
function readItems() {
  return Array.from({ length: itemCount }, (_, index) => Object.fromEntries(itemFields.map(([name]) =>
    [name, getValue(`items.${index}.${name}`)])));
}
function renderItems(items) {
  document.querySelector('#items').replaceChildren();
  itemCount = items.length;
  items.forEach((item, index) => {
    const row = document.createElement('div');
    row.dataset.item = '';
    const heading = document.createElement('div');
    heading.className = 'item-heading';
    const title = document.createElement('strong');
    title.textContent = 'Thiết bị ' + (index + 1);
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'remove'; remove.dataset.removeItem = '';
    remove.textContent = 'Xóa dòng'; remove.setAttribute('aria-label', 'Xóa thiết bị ' + (index + 1));
    remove.disabled = itemCount === 1;
    remove.addEventListener('click', () => {
      const next = readItems(); next.splice(index, 1); renderItems(next); changed();
      form.elements.namedItem(`items.${Math.min(index, itemCount - 1)}.asset_id`).focus();
    });
    heading.append(title, remove);
    const fields = document.createElement('div'); fields.className = 'fields';
    for (const [name, label, type] of itemFields) fields.append(field(`items.${index}.${name}`, label, type, false, item[name] ?? ''));
    row.append(heading, fields); document.querySelector('#items').append(row);
  });
  document.querySelector('#item-count').textContent = itemCount + ' / 30 thiết bị';
  addButton.disabled = itemCount >= 30;
}
function status(text, state = '') { result.textContent = text; result.dataset.state = state; }
function clearErrors() {
  for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
  for (const error of form.querySelectorAll('.field-error')) error.textContent = '';
  errorList.replaceChildren(); errorList.hidden = true;
}
function changed() {
  revision++;
  clearReview();
  clearErrors();
  status('Dữ kiện đã thay đổi. Hãy kiểm tra lại khi nhập xong.');
}
renderItems([{}]);
form.addEventListener('input', changed);
form.addEventListener('change', changed);
addButton.addEventListener('click', () => {
  if (itemCount >= 30) return;
  renderItems([...readItems(), {}]); changed();
  form.elements.namedItem(`items.${itemCount - 1}.asset_id`).focus();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submitButton.disabled) return;
  const submittedRevision = revision;
  const facts = Object.fromEntries(general.map(([name]) => [name, getValue(name)]));
  for (const party of ['delivering_party', 'receiving_party']) {
    facts[party] = Object.fromEntries(partyFields.map(([name]) => [name, getValue(party + '.' + name)]));
  }
  facts.items = readItems().map(item => ({ ...item, quantity: item.quantity === '' ? '' : Number(item.quantity) }));
  clearReview(); clearErrors(); submitButton.disabled = true; status('Đang kiểm tra dữ kiện…');
  try {
    const response = await fetch('/api/handovers/validate', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(facts), signal: AbortSignal.timeout(10000) });
    const body = await response.json();
    if (revision !== submittedRevision) return;
    if (response.ok && body.success === true) {
      status('Dữ kiện hợp lệ theo các quy tắc hiện có. Chưa tạo bản nháp hoặc duyệt nội dung.', 'success');
      showReview(body.data);
    } else if (response.status === 422 && Array.isArray(body.errors)) {
      status('Có ' + body.errors.length + ' lỗi cần sửa. Chọn một lỗi bên dưới để đến đúng trường.', 'error');
      for (const error of body.errors) {
        const name = error.path.join('.');
        const input = form.elements.namedItem(name);
        const line = document.createElement('li');
        const link = document.createElement(input ? 'a' : 'span');
        const row = error.path[0] === 'items' && Number.isInteger(error.path[1]) ? 'Thiết bị ' + (error.path[1] + 1) + ': ' : '';
        link.textContent = row + (input?.dataset.label || 'Dữ kiện') + ' — ' + error.message;
        if (input) {
          input.setAttribute('aria-invalid', 'true');
          document.getElementById(name + '-error').textContent = error.message;
          link.href = '#' + name;
          link.addEventListener('click', event => { event.preventDefault(); input.focus(); });
        }
        line.append(link); errorList.append(line);
      }
      errorList.hidden = false;
    } else status('Không thể kiểm tra dữ kiện lúc này. Thông tin vẫn được giữ; hãy thử lại.', 'error');
    if (review.hidden) result.focus();
  } catch {
    if (revision === submittedRevision) status('Chưa kết nối được máy chủ. Thông tin vẫn được giữ; kiểm tra kết nối rồi thử lại.', 'error');
  } finally { submitButton.disabled = false; }
});
