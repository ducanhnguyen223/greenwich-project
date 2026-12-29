# VanBanAI

**VanBanAI** là đề án xây dựng nền tảng AI hỗ trợ soạn thảo văn bản tiếng Việt. Mục tiêu là chuyển mô tả tự nhiên của người dùng thành bản dự thảo có cấu trúc, có căn cứ phù hợp và có thể xuất ra Word hoặc PDF — nhưng vẫn để con người kiểm tra và quyết định nội dung cuối cùng.

**VanBanAI** is a project proposal for an AI-assisted Vietnamese document drafting platform. It aims to turn a user's natural-language description into a structured, source-aware draft that can be exported to Word or PDF, while keeping a human in control of review and approval.

[Tiếng Việt](#tiếng-việt) · [English](#english)

## Tiếng Việt

### Bối cảnh và tổng quan tài liệu

Người dùng phổ thông thường không chắc cần cung cấp thông tin nào, văn bản cần có cấu trúc gì và định dạng nào áp dụng. Mô hình ngôn ngữ có thể viết trôi chảy nhưng vẫn thiếu dữ kiện, viện dẫn sai hoặc tạo nội dung không phù hợp. Định dạng đẹp hay đầu ra DOCX/PDF tự nó cũng không chứng minh văn bản có giá trị pháp lý.

Proposal ban đầu khảo sát một số công cụ trong nước và quốc tế, từ đó nêu giả thuyết về nhu cầu bản địa hóa cho tiếng Việt và quy tắc văn bản Việt Nam. Đây là nhận định trong phạm vi khảo sát của proposal, không phải kết luận thị trường hiện tại hay một khảo sát cạnh tranh đầy đủ.

Literature review rút ra các điểm chính:

- **Quy tắc phụ thuộc loại văn bản.** Nghị định 30/2020/NĐ-CP là căn cứ về công tác văn thư và thể thức văn bản hành chính trong phạm vi áp dụng; không nên dùng một mẫu chung cho mọi hợp đồng dân sự. Hợp đồng còn phụ thuộc loại giao dịch và quy định liên quan. Bản do hệ thống tạo vẫn là dự thảo, không thay thế thẩm quyền, chữ ký hoặc quy trình pháp lý.
- **LLM có rủi ro sai nội dung.** Dahl và cộng sự (2024) báo cáo tỷ lệ ảo giác 58% với GPT‑4 và 88% với Llama 2 trong các tác vụ về án lệ liên bang Hoa Kỳ. Magesh và cộng sự (2025) ghi nhận câu trả lời sai hoặc gây hiểu lầm trong khoảng 17–33% trên bộ đánh giá một số công cụ nghiên cứu pháp lý thương mại. Đây là kết quả của các nghiên cứu và bộ thử nghiệm đó, không phải tỷ lệ lỗi của VanBanAI hay văn bản pháp luật Việt Nam.
- **Tiếng Việt cần được đánh giá riêng.** PhoBERT, ALQAC và các nghiên cứu truy hồi/mô hình pháp lý tiếng Việt cho thấy lĩnh vực này đang phát triển; kết quả NLP tiếng Việt hoặc tiếng Anh không tự chứng minh chất lượng soạn thảo văn bản đầu-cuối.
- **Kiến trúc lai phù hợp hơn cho đề án.** Mẫu cố định dễ kiểm soát nhưng hạn chế nội dung mới; LLM sinh tự do linh hoạt nhưng khó bảo đảm cấu trúc. Đề án chọn cách kết hợp: mô hình tạo nội dung theo lược đồ, phần mềm kiểm tra dữ liệu và quy tắc, bộ dựng tệp kiểm soát định dạng, người dùng duyệt trước khi xuất. JSON hợp lệ không đồng nghĩa với nội dung đúng. Truy xuất nguồn (RAG) cũng không bảo đảm nguồn được chọn là đúng, còn hiệu lực hay đủ căn cứ.
- **Phát triển theo từng phần.** Báo cáo chọn phát triển gia tăng, dùng bản mẫu sớm để kiểm chứng chất lượng, cùng các thực hành gọn như lập kế hoạch, xem lại kết quả và ghi nhận tiến độ theo vòng lặp.

### Mục tiêu và luồng dự kiến

1. Nhận diện loại văn bản và thu thập dữ kiện người dùng cung cấp.
2. Hỏi lại khi thiếu hoặc mâu thuẫn thông tin; không tự điền dữ kiện chưa biết.
3. Tìm mẫu và nguồn phù hợp, giữ thông tin nguồn và trạng thái kiểm chứng.
4. Tạo bản nháp có cấu trúc; kiểm tra trường bắt buộc, mâu thuẫn, nội dung thiếu căn cứ và ý bị lặp.
5. Cho người dùng xem, sửa và duyệt bản nháp.
6. Dựng DOCX theo quy tắc của từng loại văn bản; chuyển PDF và kiểm tra hiển thị trước khi giao.

### Phạm vi đề xuất

- **Trọng tâm:** luồng từ thông tin đầu vào đến bản nháp có căn cứ, kiểm tra ngữ nghĩa, duyệt và xuất Word/PDF.
- **Ví dụ ban đầu:** biên bản bàn giao thiết bị và hợp đồng dịch vụ phần mềm.
- **Mở rộng SaaS trong proposal:** tài khoản, quản lý văn bản và mẫu, lịch sử phiên bản, tìm kiếm, chia sẻ, quota và trang quản trị. Đây là phạm vi đề xuất, không phải tuyên bố rằng các chức năng đã hoàn thành.

### Hướng kỹ thuật trong tài liệu

Proposal đề xuất Vue 3/Nuxt 3, Node.js/Express, MongoDB Atlas, API mô hình ngôn ngữ, JSON có cấu trúc, docx.js, lưu trữ đối tượng, xác thực và Docker. Báo cáo sau đó chọn LibreOffice chạy headless để chuyển DOCX sang PDF, nhằm dùng lại bố cục DOCX đã dựng. Đây là lựa chọn thiết kế trong tài liệu; README này không khẳng định các công nghệ hoặc chức năng đó đã có trong repo public.

### Đánh giá và giới hạn

Chất lượng cần được đánh giá riêng ở các bước: đủ thông tin, truy hồi đúng nguồn, không thêm dữ kiện, phát hiện nội dung trùng nghĩa, tuân thủ lược đồ và quy tắc thể thức, cùng khả năng hiển thị từng trang DOCX/PDF. Các kiểm tra tự động chỉ xác nhận những quy tắc đã mã hóa; chúng không chứng nhận tính đúng pháp lý. Dữ liệu ví dụ và kiểm thử nên dùng người, tổ chức và tình huống giả.

### Trạng thái repo

Repo public hiện có catalog, bộ kiểm tra dữ kiện biên bản bằng TypeScript/Zod và API Express chạy local, cùng unit/HTTP tests và CI. Quy tắc và ID/tên văn bản được kế thừa có kiểm tra từ prototype VanBanAI local (`src/schema.ts`, commit `c4d79c1`); hàm nhận diện và tests được bổ sung riêng ở đây.

Danh sách thiết bị từ chối mã tài sản trùng sau khi chuẩn hóa Unicode NFC, khoảng trắng đầu/cuối và hoa/thường; lỗi chỉ đúng trường `asset_id` của mỗi dòng lặp sau lần đầu. Giá trị đầu ra vẫn giữ cách viết/biểu diễn Unicode người dùng nhập, ngoài bước trim đã có; không bỏ dấu hay khoảng trắng bên trong mã. Hai thiết bị cùng tên nhưng mã khác nhau vẫn được chấp nhận.

Giao diện HTML/CSS/JavaScript tại `/` nhập, kiểm tra, xác nhận và dựng biên bản bàn giao theo mẫu, hỗ trợ tải Word/PDF sau khi duyệt. Hợp đồng dịch vụ phần mềm có API hội thoại và kiểm tra dữ kiện riêng, chưa dùng giao diện bàn giao.

## English

### Background and literature review

Non-expert users may not know which facts a document requires, how it should be structured, or which formatting rules apply. Language models can produce fluent text while omitting facts, using unsuitable references, or introducing unsupported content. A polished DOCX or PDF does not by itself establish legal validity.

The initial proposal compared a selection of Vietnamese and international tools and suggested a possible localization need for Vietnamese language and document rules. That is a hypothesis from the proposal's limited market scan, not a current or exhaustive market conclusion.

The literature review highlights five points:

- **Rules depend on document type.** Decree 30/2020/ND-CP concerns clerical work and administrative-document formalities within its scope; it is not one universal template for all private contracts. Contract requirements depend on the transaction and applicable rules. Generated files remain drafts and do not replace authority, signatures, or legal process.
- **LLMs can be factually wrong.** Dahl et al. (2024) reported hallucination rates of 58% for GPT‑4 and 88% for Llama 2 across tasks involving US federal case law. Magesh et al. (2025) found incorrect or misleading answers in roughly 17–33% of their evaluation of selected commercial legal-research tools. These figures describe those studies and test sets, not VanBanAI or Vietnamese legal drafting.
- **Vietnamese NLP needs its own evaluation.** PhoBERT, ALQAC, and Vietnamese legal retrieval/model research show ongoing progress; results on Vietnamese NLP or English legal tasks do not establish end-to-end drafting quality.
- **A constrained hybrid is the chosen direction.** Templates are controllable but limit new content; unconstrained generation is flexible but difficult to format reliably. The proposal combines structured model output, software validation, deterministic document rendering, and human review. Valid JSON does not mean correct content, and retrieval-augmented generation (RAG) does not guarantee that a retrieved source is authoritative, current, or sufficient.
- **Development is incremental.** The report favors incremental delivery, early prototypes to test quality assumptions, and lightweight planning, review, and progress records for each iteration.

### Goal and proposed workflow

1. Identify the document type and collect facts supplied by the user.
2. Ask follow-up questions when information is missing or conflicting; do not invent unknown facts.
3. Retrieve relevant templates and sources, preserving source and verification metadata.
4. Generate a structured draft and check required fields, conflicts, unsupported claims, and semantic duplication.
5. Let the user review, edit, and approve the draft.
6. Render a DOCX using rules for that document type, convert it to PDF, and inspect page layout before delivery.

### Proposed scope

- **Core:** move from user input to a grounded draft, semantic checks, human review, and Word/PDF export.
- **Initial examples:** an equipment handover record and a software services agreement.
- **Broader SaaS proposal:** accounts, document and template management, version history, search, sharing, quotas, and an administration area. These are proposed scope, not claims of completed functionality.

### Technical direction in the documents

The proposal names Vue 3/Nuxt 3, Node.js/Express, MongoDB Atlas, a language-model API, structured JSON, docx.js, object storage, authentication, and Docker. The later report prefers headless LibreOffice for DOCX-to-PDF conversion so the PDF reuses the rendered DOCX layout. These are design choices in the documents; this README does not claim they are present in the public repository.

### Evaluation and limitations

Evaluation should separately cover information completeness, retrieval quality, unsupported facts, semantic duplicates, schema and formatting rules, and page-by-page DOCX/PDF rendering. Automated checks can only verify encoded rules; they cannot certify legal correctness. Examples and tests should use synthetic people, organizations, and cases.

### Repository status

This public repository includes a document-type catalog, TypeScript/Zod handover facts validation, a local Express API and browser form, unit/HTTP/browser tests, and CI. Rules and document IDs/titles are adapted and checked from the local VanBanAI prototype (`src/schema.ts` at `c4d79c1`); the recognition function and tests are added here.

Equipment validation rejects duplicate asset IDs using NFC normalization, edge trimming, and case-insensitive comparison. Errors identify the `asset_id` field of every later occurrence. Output IDs retain their case and Unicode representation apart from existing edge trimming; accents and internal whitespace are not removed. Matching equipment descriptions with different IDs remain valid.

The handover form supports review and DOCX/PDF downloads. PDF conversion requires local LibreOffice. Software service agreements support intake and validation through the API, not the handover form.

### Kiểm tra local / Local checks

Node.js 22.18.x–22.x, 24.x or 26+ (CI checks 22.18.0 and 26.4.0):

```bash
npm ci
npm run check
npm test
```

### Hợp đồng dịch vụ phần mềm / Software service agreements

Kiểm tra [dữ kiện giả](examples/agreement.valid.json) bằng `npm start` rồi chạy ở terminal khác:

```bash
curl -sS -H 'Content-Type: application/json' --data-binary @examples/agreement.valid.json http://127.0.0.1:3001/api/agreements/validate
```

API trả 200 với dữ kiện hợp lệ, hoặc 422 kèm mã lỗi, đường dẫn trường (chỉ số từ 0) và câu hỏi bằng tiếng Việt. Thử xóa `fee.vat_treatment` hoặc giảm đợt thanh toán thứ hai 1 đồng. Không tự tính thuế, sửa tiền hay xác nhận thay người dùng.

The [validator](src/agreement-input.ts) adapts company fields and fixed VND fees from prototype `c4d79c1`. Demo constraints, not legal requirements:

- Two distinct company identifiers, service scope, deliverables, acceptance criteria and payment method. Dates are real `YYYY-MM-DD` values.
- Explicit fee and 1–30 payments in whole VND, each positive and at most 10¹². The payment sum must match the fee on the same VAT basis: `included`, `excluded` or `not_applicable`. No rate is inferred or verified.
- 1–30 uniquely identified milestones within the inclusive contract period. Payments may be advances or due after the service ends. None can precede the effective date. If `after_milestone` is supplied, that milestone must exist and payment cannot be due earlier than its planned date. This checks dates, not actual completion.

**Hội thoại / Intake.** POST `/api/intake` with
`{"prompt":"Soạn hợp đồng dịch vụ phần mềm, phí 30 triệu đồng."}`.
Use `prompt` first, then send the returned `document_type`, `answers`, `field`
and a free-form `message` containing any number of related facts. The field
is a hint, not a destination for the entire message. Reserve `answer` for a
deliberate single-field edit or selection. Messages allow 8,000 UTF-16 units;
individual values keep the 2,000 limit. Vietnamese dates such as 5/1/2027
are normalized before calendar validation. Offline example:

```json
{"document_type":"software_services_agreement","answers":{"fee.amount":"30000000","fee.currency":"VND"},"field":"provider.legal_name","message":"Bên cung cấp: Công ty Mẫu Sao. Bên thuê: Công ty Mẫu Sen."}
```

Offline mode recognizes labelled fees, an explicit VAT statement after the fee,
and single labels such as `Bên thuê:`, `Bên cung cấp:`, `Ngày hiệu lực:` and
`Ngày kết thúc:` in separate sentences (dates: YYYY-MM-DD). The optional
server-injected provider can extract multiple verbatim values. It receives only
the current message and requested key. Check all roles, amounts and omissions.
For extra rows, use zero-based keys such as `milestones.1.title`.
`needs_clarification` keeps the existing values; resolve changes explicitly.
`confirm_facts` returns validated facts, **not** approval. For agreements,
POST the confirmed `{facts,facts_digest}` to `/api/agreements/drafts` for a
template preview; a stale digest returns 409. This is not an export route.
Offline extraction recognizes limited wording, not arbitrary Vietnamese.
Handle `provider_required` without silently replaying prose as `answer`.

For a confirmed equipment handover, POST the validated facts to
`/api/handovers/drafts?layout=formal`. This reuses the inspection layout,
not its AI clause or fixture evidence. Display the returned header, table,
signature blocks and notice before review. Keep the returned template version
and both digests for review and export. Old form clients retain the default layout.

**Bản mẫu có thể chạy / Runnable demo**: `node examples/agreement-demo.mjs`.
Chạy từ thư mục repo, chỉ dùng dữ liệu giả. Kịch bản dùng [mẫu W19](examples/agreement.valid.json)
để trả lời các câu còn thiếu, không gọi model. Nhập tên trường để sửa hoặc
`XAC NHAN` để xem dự thảo. Gõ mã bản nháp để duyệt và xuất Word/PDF vào
`.local/agreement-<revision>/`. Enter để hủy. PDF cần LibreOffice.

The agreement CLI is separate from the handover web form. It uses a
deterministic template with no generated legal clauses or inferred tax rates.
Review covers the displayed draft, signers and a fresh revision, even if
previous text is restored. A new generation invalidates prior approval.
This is a synthetic demonstration, not a complete contract for signing.

**Lưu nháp tùy chọn / Optional draft storage** (CLI, một người, chỉ dữ liệu giả):
chạy một MongoDB thử nghiệm riêng trên `127.0.0.1:27921` với thư mục mới,
ví dụ trên macOS trong terminal khác:

```sh
case_dir=$(mktemp -d)
mongod --dbpath "$case_dir" --bind_ip 127.0.0.1 --port 27921 --nounixsocket
```

Sau `XAC NHAN`, nhập `LUU` thay vì mã duyệt để lưu và thoát. Chạy lại
`node examples/agreement-demo.mjs <caseId>` với mã hồ sơ vừa nhận. Sửa
`scope`, xác nhận và lưu lần nữa để thêm phiên bản. Dùng lại cùng thư mục
khi khởi động lại MongoDB; thư mục tạm không phải bản sao lưu lâu dài.

Only explicit saves append facts and a deterministic draft to
`vanban_core_demo.agreement_versions`. Opening the latest version requires
fresh confirmation and review before export. No raw chat or approval is stored.
The fixed demo identity is not authentication; anyone with local DB access
can read the fixtures. No web storage or automatic deletion. New unsaved
samples can still be previewed and exported without MongoDB.

### Ngày bàn giao / Handover dates

Module [handover-date.ts](src/handover-date.ts) kiểm tra chuỗi ngày đúng `YYYY-MM-DD` và ngày thực sự tồn tại, gồm quy tắc năm nhuận. Không tự trim, đoán định dạng, chuyển múi giờ hoặc giới hạn ngày theo hôm nay. Quy tắc được kế thừa từ prototype `src/schema.ts` tại `c4d79c1`, nay được dùng trong bộ kiểm tra biên bản và API local bên dưới.

The date schema validates exact date-only strings and real calendar dates, including leap years. It preserves the supplied string and does not infer a format or impose a past/future business rule. Adapted from the prototype, it is used by local validation and demo drafting, not a complete AI/export workflow.

Focused check: `node --test tests/handover-date.test.mjs`.

### Mục đích bàn giao / Handover intent

Module [handover-intent.ts](src/handover-intent.ts) chỉ nhận `internal_use`, `temporary_loan` hoặc `ownership_transfer`, cùng nhãn tiếng Việt kế thừa từ prototype `c4d79c1`. Thiếu hoặc sai lựa chọn bị từ chối, không tự chọn mặc định; chưa có luồng hỏi lại hay suy luận mục đích từ văn bản.

The intent schema requires one explicit supported choice and exposes immutable Vietnamese labels. It does not guess intent, default a missing value, create obligations, or establish a legal transfer of ownership. Focused check: `node --test tests/handover-intent.test.mjs`.

### Phản hồi dữ kiện / Input feedback

[validateHandoverInput](src/handover-input.ts) ghép các schema hiện có thành bộ kiểm tra dữ kiện biên bản theo contract prototype `c4d79c1`. Kết quả đúng là `{ success: true, data }`; sai là `{ success: false, errors: [{ code, path, message }] }`, không trả dữ liệu từng phần hoặc giá trị nhập trong thông báo. Path dùng tên trường và chỉ số dòng bắt đầu từ 0.

Mã lỗi: `required`, `invalid_type`, `invalid_value`, `invalid_date`, `duplicate_asset_id`, `unknown_field`, `too_small`, `too_big`. Ví dụ `required` tại `["receiving_party", "role"]` yêu cầu bổ sung vai trò bên nhận; `duplicate_asset_id` tại `["items", 1, "asset_id"]` báo dòng thiết bị thứ hai. Các lỗi trùng code/path được gộp một lần.

This function composes the existing party, item, date and intent validators with the remaining required facts. It returns typed error codes, exact paths and Vietnamese messages without input values; missing facts are not invented. The currently encoded cross-row inconsistency is a duplicate asset ID, not a semantic/legal verdict. Fatal field errors can prevent dependent refinements until the input is corrected. The local HTTP adapter below calls this function; automatic follow-up conversation is not implemented.

Focused check: `node --test tests/handover-input.test.mjs`.

### API local / Local API

Từ repo này, chạy `npm ci` rồi `npm start`; mở <http://127.0.0.1:3001/api/health>. Dừng bằng Ctrl+C. Có thể đổi cổng bằng `PORT=3002 npm start` (1024–65535). Server chỉ nghe 127.0.0.1 và từ chối production mode.

```bash
# Dữ liệu giả đầy đủ → 200
curl -i http://127.0.0.1:3001/api/handovers/validate -H 'Content-Type: application/json' --data-binary @examples/handover.valid.json

# Thiếu dữ kiện → 422, errors có code/path/message
curl -i http://127.0.0.1:3001/api/handovers/validate -H 'Content-Type: application/json' --data '{}'
```

| HTTP | Ý nghĩa / Meaning |
| --- | --- |
| 200 | Dữ kiện đã kiểm tra; không phải bản nháp / Validated facts, not a draft |
| 422 | JSON đúng cú pháp nhưng dữ kiện sai / Field validation errors |
| 400 | JSON hỏng / Malformed JSON |
| 413 | Body vượt 100 KB / Request body too large |
| 415 | Không phải application/json, mã hóa không hỗ trợ / Unsupported media or encoding |
| 403 | Host hoặc Origin ngoài local / Foreign Host or Origin |
| 404 | Endpoint không tồn tại / Unknown endpoint |

The read-only health route is `GET /api/health`. Submit facts directly (no extra wrapper) to `POST /api/handovers/validate`. Responses reuse `validateHandoverInput`; transport errors use the same success/errors envelope. No request-body logging, persistence, auth, CORS grant, model calls or export. Local Host/Origin checks and the 100 KB limit are adapted from the prototype server; compressed bodies are rejected. This is a local validation adapter, not production or completed microservices.

HTTP checks: `node --test tests/app.test.mjs` starts an isolated server on a free loopback port and closes it afterwards.

### Form nhập liệu / Browser input form

Chạy `npm start`, mở <http://127.0.0.1:3001/>. Form HTML/CSS/JavaScript thu thập thông tin chung, hai bên và 1–30 thiết bị; không tự điền ngày, mục đích hoặc trách nhiệm. Có thể nhập thủ công dữ liệu giả từ `examples/handover.valid.json` để demo.

Nhấn **Kiểm tra dữ kiện**: API trả lỗi ngay tại trường và danh sách liên kết đến trường cần sửa. Dữ liệu vẫn giữ nguyên khi validation thất bại hoặc mất kết nối; xóa dòng thiết bị là thao tác chủ động của người dùng. Sửa dữ liệu làm mất trạng thái hợp lệ cũ; phản hồi cho dữ liệu cũ bị bỏ qua. Chưa duyệt văn bản hoặc lưu hồ sơ. Tải lại/đóng trang sẽ mất dữ liệu vì chưa có lưu trữ.

Nếu hợp lệ, phần **Xem lại dữ kiện** hiển thị đầy đủ dữ liệu API đã kiểm tra, bao gồm bước trim đã có, nhưng không ghi đè ô nhập. Người dùng chọn **Xác nhận dữ kiện** hoặc **Quay lại chỉnh sửa**. Sửa trường, đổi mục đích, thêm/xóa thiết bị hay kiểm tra lại đều hủy phần xem lại/xác nhận cũ; lỗi API/mạng hoặc phản hồi cũ không được cấp lại xác nhận. Xác nhận chỉ là trạng thái UI trong phiên hiện tại, không phải chữ ký, duyệt bản nháp, chứng nhận pháp lý hoặc audit record phía server.

The responsive form calls the existing API on the same origin. It retains entered values after validation/network errors, maps zero-based API paths to labeled controls, and invalidates stale results on edits. Intent descriptions remain fully visible on small screens. This UI is new work; it reuses the previously adapted server-side rules, not a bulk import of the prototype frontend. It is a local synthetic demo, not production or legal approval.

Successful validation opens a read-only review of the returned facts. Confirmation is explicit and tied to that form revision; edits, row changes, validation retries and reload invalidate it. Review text uses safe DOM text, preserves supplied facts, and does not invent obligations. Keyboard focus moves to the review heading; Tab reaches edit/confirm actions. This is session-local UI confirmation only, not a persisted approval or a server-side authorization gate. Future production generation/export must enforce their own version-bound checks.

```bash
npm run test:web
```

Browser checks require installed Google Chrome: the standard macOS application path or `google-chrome` on Linux. Override with `CHROME_BIN=/absolute/path/to/chrome npm run test:web`. No browser dependency or download is added to npm. Tests use an isolated temporary browser profile and real loopback API, including offline and delayed-response cases. CI runs the same command on both supported Node versions. Optional `FORM_SCREENSHOT_DIR=/existing/directory npm run test:web` writes synthetic desktop/mobile/error screenshots outside the public repository.

### Bản nháp demo / Template-based draft

Sau **Xác nhận dữ kiện**, chọn **Tạo bản nháp demo** để xem biên bản gồm số/ngày/địa điểm, các bên, bảng thiết bị, mục đích và trách nhiệm đã nhập. Chưa AI hoặc duyệt nội dung. Sửa dữ kiện, kiểm tra lại hoặc reload sẽ xóa nháp cũ; phản hồi đến trễ không được hiển thị cho dữ kiện mới. Khi tạo nháp lỗi, input đã xác nhận vẫn giữ để thử lại.

`POST /api/handovers/drafts` nhận facts trực tiếp, kiểm tra lại bằng validator hiện có rồi trả `{ success: true, draft }` (HTTP 200) hoặc errors (422). Cùng giới hạn JSON 100 KB, media và local Host/Origin như endpoint validate. Ví dụ với fixture giả:

```bash
curl -i http://127.0.0.1:3001/api/handovers/drafts -H 'Content-Type: application/json' --data-binary @examples/handover.valid.json
```

The draft has typed paragraph/heading/table blocks, `status: review_required`, `mode: demo`, `generation_kind: deterministic`, a template version and SHA-256 digest of normalized facts. No timestamp or random content: repeated normalized facts produce the same draft. The UI sends the reviewed/confirmed API snapshot, not re-scraped raw fields, and renders text safely. All supplied facts remain in the output; the builder does not add commitments, signatures or legal references.

Retry scope: submitting `/api/handovers/validate` again invalidates review, confirmation and draft. Retrying `/api/handovers/drafts` after a network/transport failure retains the unchanged confirmed snapshot but discards any previous draft; it does not confer document approval. Any actual edit still requires validation and confirmation again.

Section order and field-only narrative are adapted from the local prototype `src/render.ts`/`src/schema.ts` at `c4d79c1`. No whole frontend, legal corpus or AI provider is imported. The endpoint is stateless and callable directly with valid synthetic facts; UI confirmation is not server-side approval. A digest identifies the facts, not a signature or proof of consent. This is not legally verified, persisted, production-ready, or a completed Core/Document microservice split.

Focused checks: `node --test tests/handover-draft.test.mjs` and `node --test tests/app.test.mjs`; `npm run test:web` covers preview, safe text, offline retry and discarded stale responses.

### Tải Word demo / Demo DOCX export

Sau khi chọn **Tôi đã rà soát bản nháp này** và nhận xác nhận từ server, chọn **Tải Word demo**. Nút chỉ dùng snapshot đang hiển thị; sửa dữ kiện, kiểm tra lại hoặc tạo nháp mới sẽ vô hiệu hóa bản tải cũ. Mất mạng có thể thử lại khi dữ kiện không đổi; nếu mẫu/snapshot đã đổi thì phải kiểm tra và tạo lại nháp. Trình duyệt nhận file không có nghĩa người dùng đã lưu hoặc duyệt nội dung.

`POST /api/handovers/docx` nhận `{ facts, facts_digest, template_version, draft_digest }`, trong đó các digest và phiên bản lấy từ bản nháp vừa tạo. Server kiểm tra lại facts, dựng lại bản nháp chuẩn rồi so khớp cả dữ kiện/mẫu/nội dung; không nhận HTML, blocks tùy ý hoặc trạng thái "đã duyệt" từ client. Thành công trả file `VanBanAI-Handover-Demo.docx`; envelope sai trả 400, facts sai trả 422, snapshot/mẫu/nội dung không khớp trả 409. Các giới hạn local Host/Origin, JSON 100 KB và không lưu dữ liệu vẫn áp dụng.

The renderer uses pinned `docx` 9.7.2, with A4/Times New Roman typography and a repeating table header adapted from prototype `src/render.ts` at `c4d79c1`. It preserves supplied text, multiline Vietnamese and all equipment rows. Header/body label the document **DEMO, chưa duyệt**; the footer identifies the template and a short facts digest. It does not invent signatures, obligations or legal references. DOCX is editable, so this digest is not tamper protection, a consent signature, approval or legal certification; ZIP bytes need not be deterministic.

Text fields share an [XML 1.0 character policy](https://www.w3.org/TR/xml/#charsets) before trimming, confirmation and digest generation: forbidden controls, U+FFFE/U+FFFF and lone surrogates produce field-level `invalid_text` errors. They are never silently removed/replaced only during export. Vietnamese, valid emoji/supplementary characters, tabs and line breaks remain allowed; existing edge trimming and length limits still apply.

Focused checks: `node --test tests/handover-docx.test.mjs` and `node --test tests/app.test.mjs`. ZIP/XML/content tests do not prove page layout in Word; page-by-page render QA is a separate delivery gate. No AI generation or persisted approval is added here.

### Tải PDF demo / Demo PDF export

Sau khi rà soát, chọn **Tải PDF demo**. API `POST /api/handovers/pdf` nhận cùng `{ facts, facts_digest, template_version, draft_digest }` như Word: kiểm lại dữ kiện/snapshot/nội dung, dựng DOCX phía server rồi mới chuyển PDF. Không nhận file upload hay đường dẫn từ trình duyệt. File tải có tên cố định `VanBanAI-Handover-Demo.pdf`, cùng nhãn DEMO/chưa duyệt và template/digest; không chứng nhận pháp lý.

Cần LibreOffice trên macOS/Linux: mặc định dùng `/Applications/LibreOffice.app/Contents/MacOS/soffice` trên Mac, `soffice` trên PATH ở Linux. Nếu đã cài nơi khác, chỉ định đường dẫn binary khi khởi động, ví dụ `SOFFICE_PATH=/opt/libreoffice/program/soffice npm start`. Không cần thêm key/model hoặc daemon. Chỉ một lượt chuyển PDF trong mỗi process, không giữ hàng đợi; process khác không chia sẻ giới hạn này.

The adapter reuses the prototype's headless conversion approach (`src/render.ts` at `c4d79c1`) with a fresh private temporary directory/profile per job, fixed filenames, no shell, a 30-second timeout, and cleanup after success/failure. Timeout or client disconnect kills that job's POSIX process group, not the user's desktop LibreOffice. Output is bounded to 10 MiB with PDF signature/EOF smoke checks; these are not a complete PDF validator or a sandbox. Only server-generated demo DOCX is accepted. Windows is not verified/supported by this slice.

Malformed envelopes/facts/mismatched snapshots keep Word's 400/422/409 responses. Missing renderer (`pdf_unavailable`) or busy converter (`pdf_busy`) returns 503; timeout (`pdf_timeout`) returns 504; failed/invalid output returns 500 without native diagnostics/paths. The form keeps its draft and Word fallback after conversion failure. Edits/revalidation cancel active downloads and require fresh confirmation; late responses cannot download stale facts. Download delivery is not approval or proof the file was saved.

Focused checks: `node --test tests/pdf-converter.test.mjs tests/pdf-api.test.mjs`. Deterministic CI uses subprocess/transport fixtures, not a real office renderer. Native LibreOffice conversion, font/text inspection and viewing every rendered page are separate local QA gates; browser transport fixtures alone do not prove PDF layout. No background service, persistence, deployment or signed approval is added.

### Phiên bản nội dung nháp / Draft content revision

API tạo nháp trả thêm `draft_digest`: SHA-256 trên loại văn bản, mode/generator, phiên bản mẫu, digest dữ kiện, tiêu đề, notice và toàn bộ đoạn/tiêu đề/bảng theo thứ tự cố định. Mã thay đổi khi câu chữ hoặc bảng thay đổi ngay cả khi facts/mẫu không đổi. Thứ tự key của object và trạng thái duyệt không thuộc nội dung. Web hiển thị 12 ký tự đầu bên cạnh nhãn **Chưa duyệt** nhưng gửi đủ mã trong cả hai yêu cầu tải.

Both export endpoints require the full `draft_digest` and compare it with a freshly rebuilt canonical draft before rendering/conversion; successful responses include `X-Draft-Digest`. Missing/malformed digests return 400, mismatches return 409 and invalidate the browser preview. Old clients must reload/recreate the draft and include the new field; there is no legacy bypass. Historical QA scripts target their recorded commits and are not silently rewritten to the new API contract.

Content revision is only the first part of approval, **not completed approval workflow**. The digest is a content identity, not a secret, signature, reviewer identity, approval receipt or tamper-proof file checksum. It is not printed into the document; the existing footer still identifies facts/template. Files remain DEMO/unapproved. No authenticated approval decision, database, AI call or renderer/layout change is introduced here. Focused checks: `node --test tests/draft-revision.test.mjs`.

### Rà soát tạm qua API / Temporary review records

Sau khi tạo nháp, nút **Tôi đã rà soát bản nháp này** gửi snapshot4 trường đến server, chờ kết quả rồi mới ghi nhận `self_acknowledged` cho đúng `draft_digest` đang xem. Xác nhận dữ kiện không tự làm bước này. Lỗi mạng giữ nháp để thử lại;409 buộc kiểm tra/tạo nháp mới. Response cũ sau sửa hoặc tạo lại nháp không khôi phục dấu. Đây vẫn là lời tự khai, không chứng minh đã đọc hoặc có phê duyệt/chữ ký/chứng nhận pháp lý.

`POST /api/handovers/reviews` accepts the same four-field snapshot as Word/PDF and returns201 `{ success:true, review:{ id, draft_digest, state:'self_acknowledged', expires_at } }`. The shared snapshot guard rebuilds canonical content first; missing/malformed snapshots return400, invalid facts422 and mismatches409. Client `approved` flags are rejected. The UUID reference is server-generated; `expires_at` is epoch milliseconds. It is not an identity/auth token or a legal approval receipt.

`POST /api/handovers/reviews/check` accepts `{ review_id, snapshot }`. It returns200 only when the canonical content and live stored record match;409 for different content and410 for an unknown/expired record. Malformed check envelopes return400. Both routes retain loopback/Host/Origin/JSON100KB boundaries. No receipt listing or permanent storage is exposed.

Each app instance keeps at most100 records for15 minutes in RAM, containing only ID/content digest/state/expiry—not the facts. Expired entries are reclaimed on issue/check, without a timer or daemon. Capacity returns503 `review_capacity` rather than evicting live records. Restart loses the map. This is a bounded store, not a distributed service or production rate limiter; local callers are not authenticated. Records returned to callers are copies.

The browser keeps its returned reference only in memory, never in DOM/logs/localStorage/sessionStorage or the existing export envelope. Edits, row changes, revalidation, regeneration, reload and409 clear the tab's acknowledgement and cancel pending requests. This does **not** revoke an already issued server record: it still describes its old content until expiry. Checking it against new canonical content fails; identical canonical content remains the same revision. The displayed expiry is historical record metadata, not a continuously refreshed validity indicator. The server checks validity when each export starts, not again when conversion finishes.

### Điều kiện tải / Export check

Cả Word và PDF yêu cầu header `X-Review-Id` chứa `review.id` từ API rà soát, ngoài bốn trường JSON của bản nháp. Nếu server khởi động lại hoặc mã hết hạn, hãy rà soát lại trên cùng bản nháp. Nếu nội dung đổi, phải tạo và rà soát bản nháp mới. File vẫn mang nhãn DEMO/chưa duyệt.

Both download routes check the same server record before rendering. Missing or malformed IDs return 400, a different revision returns 409, and an expired or unknown ID returns 410. Old clients must reload. This records a self-declaration, not authenticated approval. Run `node --test tests/handover-review.test.mjs` and `npm run test:web` to check the flow.

### Kết nối DeepSeek / DeepSeek adapter

Module phía server tại [src/ai/deepseek.ts](src/ai/deepseek.ts) chưa nối vào form.
Biên bản hiện vẫn tạo theo mẫu. Test dùng phản hồi giả, không cần API key.

The server-only factory `createDeepSeek(apiKey)` implements `AiProvider.generate({ system, input })`.
It adapts transport logic from the VanBanAI prototype (`src/model.ts`, fff3ae4).
Each explicit call sends one request to [DeepSeek Flash](https://api-docs.deepseek.com/)
with a 90-second timeout, 2,500 output token cap and 250,000-byte response limit.
No redirects, retries or fallback. Supply credentials only from server configuration.
The returned text is untrusted, not a validated draft. Do not send personal data.
Run `node --test tests/deepseek.test.mjs` offline with the injected transport.

### Tiếp nhận hội thoại / Conversational intake (local API)

Gửi JSON đến `POST /api/intake` với dữ liệu giả:

```json
{"prompt":"Công ty tôi vừa cấp cho nhân viên Nguyễn Văn A một chiếc MacBook Air M4 để làm việc, giúp tôi soạn giấy tờ bàn giao."}
```

Với `needs_input`, gửi lại `{document_type, answers, field, answer}`: giữ nguyên ba giá trị đầu
từ phản hồi và nhập một câu trả lời cho trường được hỏi. Nếu có `options`, dùng
mã lựa chọn. Khi nhận `confirm_facts`, cho người dùng kiểm tra trước khi gửi
`facts` sang `POST /api/handovers/drafts`. Chưa tích hợp vào giao diện.

The server stores no conversation. Offline intake also accepts counted lists
like “Bàn giao 1 chiếc Máy A serial S1 và 2 chiếc Máy B.” and explicit corrections
like “Đổi đơn vị giao thành Đơn vị Mẫu P.” when answering that field.
A separate “Bên nhận chưa chốt.” sentence with a fully parsed list needs no
provider. Common uncertainty replies are not party names; provide actual
names before confirmation. This is a limited phrase check, not identity verification.
For `unknown`, `unsupported` or
`multiple_items`, clarify or switch to manual entry where applicable.
When a provider can separate a list, it returns indexed fields such as
`items.0.name` and `items.1.serial` in the same flat answers object.
The API asks about missing fields by row (1–30). Check the assignment of
quantities and serials before confirming: text matching cannot prove it.
For a natural follow-up, send `{document_type, answers, field, message}` instead of `answer`.
Older handover clients may omit `document_type`; agreements must include it.
The optional provider receives the initial prompt on start, then only the
current field key and new message per follow-up, never the prior answers.
Use synthetic data. Without a provider, `provider_required` preserves the
answers for manual entry. For `needs_clarification`, no proposal was applied:
for handovers, send back `answers`, `proposed` and `choices` mapping every
conflicting key to "keep" or "change" in one request. Echo any `pending`
keys until cleared. A free-text correction after confirmation needs no `field`.
Name the devices or use row numbers, e.g. “Máy thứ hai, serial QA55”.
Use “Thêm một chiếc máy in Echo” to append a counted item. “Bỏ máy thứ hai”
returns `confirm_removal`; echo `answers`, `remove` and Boolean `confirm`.
The last item cannot be removed. Review the complete list before drafting.
Matching text spans does not prove correct assignment of roles.
No live provider is enabled by default. See `tests/intake.test.mjs`.

For injected providers, read `errors[0].code` on failure: 504 `provider_timeout`,
502 `provider_invalid_response` (unusable output), or 503 `provider_unavailable`
for other provider failures. Keep the last valid answers on the client. No
automatic retry. Oversize bodies (413) and invalid field paths (422) are
rejected before contacting the provider.

Try `Soạn biên bản cho Công ty B mượn 1 chiếc Canon R8 trong 7 ngày.`
The local intake asks when the seven days start. Keep the returned
`answers` and send `field: "loan_start"` with `answer: "khi nhận máy"`.
Loan duration and start are optional as a pair, only for temporary loans.
Use a positive whole number followed by giờ, ngày, tuần or tháng.
Reporting deadlines are not loan durations; state the term explicitly
(for example, "Thời hạn mượn là 7 ngày").
Changing a known intent requires a deliberate choice. Old dependent details
expire before applying the chosen purpose, responsibilities and loan terms.
No end date is inferred.
Counts and serials that cannot be tied to the stated row need clarification.
The offline recognizer covers only the documented sentence patterns.

Optional facts for the API: `handover_time` (`HH:mm`), `copies`,
`copies_delivering`, `copies_receiving` (integers; provide all three and
balance the distribution), `address`, `registration` and `authority` on
each party, `appearance` and `accessories` on each device. Both draft paths
preserve supplied values. These do not change the legacy web form.

### Kiểm tra nội dung ngoại tuyến / Offline review demo

Chạy `node examples/ai-demo.mjs` để xem năm ca với người, thiết bị và nguồn giả.
Không cần key. Form web vẫn theo mẫu; phần tham khảo chỉ hiện riêng trong demo,
không đi vào Word/PDF hoặc tự tạo bản ghi rà soát.

The demo injects a fake transport into the real adapter. It exercises the JSON
parser, missing-field and evidence checks, and a constrained **extractive**
review, not live generation. Only the handover intent and the selected fixture
passage enter the user message. No party names or serial numbers are needed.
Controlled topics: “lịch sử chỉnh sửa biên bản” and “kiểm tra tình trạng thiết bị”
for internal use, “hoàn trả thiết bị” for temporary loans. Additional qualifiers
cause abstention, not a guess. Passage hashes identify text, not legal authority.
For returns the accented word “hoàn” is required: “hoãn” means postponement.
Checks for ownership and warranty conflicts cover explicit Vietnamese phrases,
not every paraphrase. Do not treat a reviewable draft as verified.

Questions stop review. Suggestions are untrusted and separate. Only one complete,
unchanged quote with the matching ID can be shown for comparison. Narrow Vietnamese
duplicate rules cover selected purpose/responsibility phrases, not general semantic
equivalence. These development cases do not measure model accuracy or certify facts.

### Bản xem trước tình trạng / Inspection preview

`previewInspection(facts, confirmedDigest, provider)` in `src/ai/review.ts`
is a separate single-device experiment. After simulated facts confirmation,
it retrieves the synthetic inspection passage and asks for two sentences
within a limited Vietnamese vocabulary. The device and condition are inserted
locally. The source is a fixture, not a warranty or a legal reference.
The digest detects changes, not consent. The preview requires human review
and cannot be exported with the original template snapshot.

Send conversational handover edits through `/api/intake` first. For example,
“Giữ nguyên người giao, đổi người nhận thành An và rút gọn phần mở đầu”
proposes only the recipient change. Carry `revision_message` separately until
the user resolves conflicts and confirms the facts; let them drop it. A
style-only request returns `revision_requested`; a keep-only request returns
`unchanged`. For unfamiliar opening requests the provider can select a
supported style or abstain, not write facts. Clear the request after success.

For serial corrections, e.g. “Đổi serial của máy thứ hai thành Q7, giữ
nguyên máy đầu”, use the current row number, an unambiguous equipment name
or its asset ID. Do not treat a partial name as a match. When a draft edit
returns `unchanged`, show the clarification and keep the draft and input.

For formal handovers, POST a validated snapshot and a Vietnamese instruction
as {snapshot,message} to /api/handovers/revisions. “Viết lại cho lịch sự hơn”
and “Rút gọn phần mở đầu” change the opening locally. With a provider,
“Bổ sung ghi nhận tình trạng thiết bị” requests a controlled inspection note
for one internal-use device. No other intent gets that synthetic passage.
The checked note is separate from the source quote; this is not legal RAG.
Use the returned snapshot unchanged for a fresh review and download. Each
edit has a new revision; the server rebuilds the draft and rechecks any
inspection wording and source on review/export without another model call.
The digest binds content, not authorship. No general free-form rewrite.

`createInspectionReview(provider)` keeps one document in memory. Call
`generate(facts, confirmedDigest)`, show the returned preview, then call
`acknowledge(preview)` only on explicit confirmation. `isAcknowledged(preview)`
checks the whole preview, including its source and revision. Call `invalidate()`
on edits or restore. Starting generation also invalidates the previous review,
even if generation fails or returns identical text. This is a self-acknowledgement,
not proof of identity or permission to export via the template route.

For a synthetic document, use `createInspectionExport(provider)` in
`src/handover-docx.ts` instead. It exposes the same review steps plus
`exportFiles(preview)`. The session renders its own reviewed copy and converts
those exact Word bytes to PDF. It withholds both files if the review expires
through an edit or regeneration during conversion. Inspection v3 uses a
Vietnamese handover layout with signature space, not a claim of signature.
The table states the condition once; the text preserves the checked warranty
qualification. The demo warning stays in the footer, the digest in the review
record. The older deterministic web template is separate.

`blankHandoverForm()` produces an editable, empty Word form without AI,
case data or default responsibilities. The format draws on the
[presentation guidance](https://datafiles.chinhphu.vn/cpp/files/vbpq/2020/03/30.signed.pdf#page=21),
[Tô Hiệu BM08.05](https://cdtohieu.edu.vn/wp-content/uploads/2022/03/QT55-Quy-trinh-quan-ly-xuong-thuc-hanh-khoa-Co-khi-Dong-luc.pdf#page=22)
and [Khánh Hòa form 2](https://ttcc115.khanhhoa.gov.vn/wp-content/uploads/2022/12/164.-QD-ban-hanh-cac-quy-trinh-chuyen-mon-cap-cuu-ngoai-vien_.signed.signed.pdf#page=15). It is an internal handover example, not the meeting
minutes in Form 1.9. It assumes the sending unit heads the demo, preserves
the supplied reference and does not assign an issuing authority, contract,
acceptance result or copy count. Confirm the organisation's own requirements.

For a macOS headless converter that substitutes Liberation Serif, set
`FONTCONFIG_FILE` to the absolute path of `config/macos-print.conf` for the
conversion process only, with Times New Roman installed in the system
supplemental fonts. Verify embedded fonts using `pdffonts` and inspect each
rendered page. No font files are distributed.

Run `node --test tests/ai-review.test.mjs tests/handover-docx.test.mjs` for
offline cases. The export test uses real DOCX and a simulated PDF converter.

## Bắt đầu bằng hội thoại / AI-first drafting

Gửi `{prompt}` tới `POST /api/intake` mà không cần chọn mẫu. Khi mục đích chưa rõ,
gửi lại `{context, message}` để trả lời câu hỏi. Chỉ xác nhận sau khi kiểm tra
toàn bộ lời đã gửi. Xác nhận dữ kiện không phải duyệt bản nháp hay cho phép xuất.

Start with a free-form request. Return the supplied context with your reply.
Only user messages supply facts. Source-dependent requests still require evidence;
confirming the request does not approve a draft or unlock export.

## Phiên bản nháp linh hoạt / Flexible draft revisions

Sau khi xác nhận dữ kiện, có thể sửa từng đoạn hoặc nhờ AI đổi văn phong.
Sửa, khôi phục và thay đổi dữ kiện đều yêu cầu rà soát lại. Khi không có
AI, chỉ cho chỉnh khoảng trắng và dấu chấm cuối câu. Chỉ dùng dữ liệu giả.

Opt in with `X-Document-Access: start` on `POST /api/documents/drafts`.
Keep the returned access value in tab memory only. Send it in the same header
with the latest `ref` in the JSON body of `POST /api/documents/revisions`.
Use `edit` or `rewrite` for one paragraph; `restore` creates a new version.
Use `change` to invalidate the review before reconfirming facts and calling
`regenerate` with the extended conversation. A `review` is self-acknowledgement;
`check` does not authorize export. Sessions expire after one hour (50 versions).

Storage is off by default. Only bind `documentArchive(db, identity)` to a
trusted single-owner instance. Explicit `save` snapshots the case history;
server-side `open` returns it for confirmation, not a reusable review.
No account login or shared archive is enabled.
See `tests/document-revisions.test.mjs` for the request shapes.

Sau khi rà soát bản AI, có thể tải Word và PDF từ đúng phiên bản trên máy
chủ. Sửa dữ kiện hoặc khôi phục nội dung cũ đều phải rà soát lại.

When `canExport` is true, send only `{ref, review_id}` with the session access
header to `POST /api/documents/docx` or `POST /api/documents/pdf`. Check
`X-Draft-Digest` and `X-Document-Version` before saving. The server rechecks
the review after rendering. A stale review returns 409; if PDF conversion
fails, Word is still available. This local demo does not certify the content.

## Tài liệu tham khảo / References

- Chính phủ Việt Nam, [Nghị định 30/2020/NĐ-CP về công tác văn thư](https://vanban.chinhphu.vn/default.aspx?docid=199378&pageid=27160).
- Quốc hội Việt Nam, [Bộ luật Dân sự số 91/2015/QH13](https://vanban.chinhphu.vn/default.aspx?docid=183188&pageid=27160).
- Dahl et al. (2024), [Large Legal Fictions](https://doi.org/10.1093/jla/laae003).
- Magesh et al. (2025), [Hallucination-Free?](https://doi.org/10.1111/jels.12413).
- Nguyen & Nguyen (2020), [PhoBERT](https://aclanthology.org/2020.findings-emnlp.92/); Nguyen et al. (2026), [ViLegalLM](https://aclanthology.org/2026.findings-acl.1801/).
- Lewis et al. (2020), [Retrieval-Augmented Generation](https://proceedings.neurips.cc/paper/2020/hash/6b493230205f780e1bc26945df7481e5-Abstract.html); Koo et al. (2024), [Automata-based constrained decoding](https://openreview.net/forum?id=BDBdblmyzY).

This README is a short project overview based on the local proposal and final report. It does not replace either document or claim legal, production, or user-acceptance approval.
