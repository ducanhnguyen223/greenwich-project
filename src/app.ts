import express, { type ErrorRequestHandler, type Request, type RequestHandler, type Response } from 'express';
import { fileURLToPath } from 'node:url';
import { validateHandoverInput } from './handover-input.ts';
import { validateAgreementInput } from './agreement-input.ts';
import { previewAgreement } from './agreement-draft.ts';
import { buildHandoverDraft } from './handover-draft.ts';
import { reviseHandover } from './handover-snapshot.ts';
import { buildHandoverDocx, renderDocx } from './handover-docx.ts';
import { convertDocxToPdf, PdfConversionError } from './pdf-converter.ts';
import { createHandoverReviewStore } from './handover-review.ts';
import { intake } from './ai/intake.ts';
import {lookupSources,type SourceLookup} from './ai/source-lookup.ts';
import { flexibleDraft } from './ai/flexible-draft.ts';
import { documentRevisions } from './document-revisions.ts';
import type { documentArchive } from './document-archive.ts';
import { ProviderError, type AiProvider } from './ai/provider.ts';

const fail = (res: Response, status: number, code: string, message: string) =>
  res.status(status).json({ success: false, errors: [{ code, path: [], message }] });

export function createApp({convertPdf=convertDocxToPdf,reviewStore=createHandoverReviewStore(),
  sourceLookup=undefined as SourceLookup|undefined,
  archive=undefined as ReturnType<typeof documentArchive>|undefined,
  intakeProvider = undefined as AiProvider | undefined} = {}) {
  if (process.env.NODE_ENV === 'production') throw new Error('API này chỉ dành cho demo local.');
  // Local Host/Origin boundary and body limit adapted from prototype server.ts at c4d79c1.
  const app = express();
  const documents=documentRevisions(intakeProvider,archive);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer' });
    const hosts = [`127.0.0.1:${req.socket.localPort}`, `localhost:${req.socket.localPort}`];
    if (!hosts.includes(req.headers.host || '')) {
      return fail(res, 403, 'forbidden_host', 'Host không hợp lệ.');
    }
    if (req.headers.origin && !hosts.some(host => req.headers.origin === 'http://' + host)) {
      return fail(res, 403, 'forbidden_origin', 'Nguồn yêu cầu không hợp lệ.');
    }
    next();
  });
  app.get('/api/health', (_req, res) =>
    res.json({ status: 'ok', service: 'handover-validation', mode: 'local' }));
  const jsonBody: RequestHandler[] = [(req, res, next) => {
    if (!/^application\/json(?:\s*;|$)/i.test(req.get('Content-Type') || '')) {
      return fail(res, 415, 'unsupported_media_type', 'Yêu cầu phải dùng application/json.');
    }
    next();
  }, express.json({ limit: '100kb', strict: false, inflate: false })];
  app.post('/api/intake', jsonBody, async (req: Request, res: Response) => {
    const result = await intake(req.body, intakeProvider);
    if('plan' in result && result.next==='confirmed' && result.plan.sourceRequired){
      const retrieval=await lookupSources(result.plan.template?.id,sourceLookup);
      return res.json({...result,plan:{...result.plan,retrieval}});
    }
    res.status(result.status === 'invalid_input' ? 422 : 200).json(result);
  });
  app.post('/api/documents/drafts',jsonBody,async(req:Request,res:Response)=>{
    const result=await flexibleDraft(req.body,intakeProvider);
    if(result.status!=='review_required')return res.status(422).json(result);
    if(req.get('X-Document-Access')!=='start')return res.json({status:result.status,draft:result.draft});
    const {code,...session}=documents.start(result);
    res.status(code).json(session);
  });
  app.post('/api/documents/revisions',jsonBody,async(req:Request,res:Response)=>{
    const {code,...result}=await documents.run(req.body,req.get('X-Document-Access'));
    res.status(code).json(result);
  });
  app.post(['/api/documents/docx','/api/documents/pdf'],jsonBody,async(req:Request,res:Response)=>{
    const snapshot=documents.reviewed(req.body,req.get('X-Document-Access'));
    const stale=()=>fail(res,409,'stale_version','Bản đã thay đổi. Hãy rà soát lại trước khi tải.');
    if(!('draft' in snapshot))return fail(res,snapshot.code,snapshot.status,'Không có phiên bản hợp lệ để tải.');
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    res.once('close',cancel);
    try{
      const file=await renderDocx(snapshot.draft);
      if(controller.signal.aborted)return;
      if(!snapshot.valid())return stale();
      const format=/\/pdf\/?$/i.test(req.path)?'pdf':'docx';
      const bytes=format==='pdf'?await convertPdf(file.buffer,controller.signal):file.buffer;
      if(controller.signal.aborted)return;
      if(!snapshot.valid())return stale();
      res.set({'X-Draft-Digest':file.draft_digest,'X-Document-Version':String(snapshot.version)});
      return res.attachment('VanBanAI-v'+snapshot.version+'.'+format).send(bytes);
    }finally{res.removeListener('close',cancel);}
  });
  app.post('/api/handovers/validate', jsonBody, (req: Request, res: Response) => {
    const result = validateHandoverInput(req.body);
    res.status(result.success ? 200 : 422).json(result);
  });
  app.post('/api/agreements/validate', jsonBody, (req: Request, res: Response) => {
    const result = validateAgreementInput(req.body);
    res.status(result.success ? 200 : 422).json(result);
  });
  app.post('/api/agreements/drafts',jsonBody,(req:Request,res:Response)=>{
    const view=previewAgreement(req.body?.facts,req.body?.facts_digest);
    res.status(view.status==='review_required'?200:view.status==='needs_input'?422:409).json(view);
  });
  app.post('/api/handovers/drafts', jsonBody, (req: Request, res: Response) => {
    const result = buildHandoverDraft(req.body,req.query.layout==='formal');
    res.status(result.success ? 200 : 422).json(result);
  });
  app.post('/api/handovers/revisions',jsonBody,async(req:Request,res:Response)=>{
    const result=await reviseHandover(req.body,intakeProvider);
    res.status(result.success?200:result.status).json(result);
  });
  app.post('/api/handovers/reviews',jsonBody,(req:Request,res:Response)=>{
    const result=reviewStore.issue(req.body);
    res.status(result.success?201:result.status).json(result);
  });
  app.post('/api/handovers/reviews/check',jsonBody,(req:Request,res:Response)=>{
    const result=reviewStore.check(req.body);
    res.status(result.success?200:result.status).json(result);
  });
  const requireReview: RequestHandler = (req,res,next) => {
    const result = reviewStore.check({review_id:req.get('X-Review-Id'),snapshot:req.body});
    if (!result.success) return res.status(result.status).json({success:false,errors:result.errors});
    next();
  };
  app.post('/api/handovers/docx', jsonBody, requireReview, async (req: Request, res: Response) => {
    const result = await buildHandoverDocx(req.body);
    if (!result.success) return res.status(result.status).json({success:false,errors:result.errors});
    res.set({'X-Facts-Digest':result.facts_digest,'X-Template-Version':result.template_version,'X-Draft-Digest':result.draft_digest});
    return res.attachment('VanBanAI-Handover-Demo.docx').send(result.buffer);
  });
  app.post('/api/handovers/pdf', jsonBody, requireReview, async (req: Request, res: Response) => {
    const controller=new AbortController();
    const cancel=()=>controller.abort();
    res.once('close',cancel);
    try {
      const result=await buildHandoverDocx(req.body);
      if (!result.success) return res.status(result.status).json({success:false,errors:result.errors});
      const pdf=await convertPdf(result.buffer,controller.signal);
      if (controller.signal.aborted) return;
      res.set({'X-Facts-Digest':result.facts_digest,'X-Template-Version':result.template_version,'X-Draft-Digest':result.draft_digest});
      return res.attachment('VanBanAI-Handover-Demo.pdf').send(pdf);
    } catch(error) {
      if (controller.signal.aborted) return;
      throw error;
    } finally {res.removeListener('close',cancel);}
  });
  app.use(express.static(fileURLToPath(new URL('../web/', import.meta.url)), { dotfiles: 'deny' }));
  app.use((_req, res) => fail(res, 404, 'not_found', 'Không có endpoint này.'));
  const errors: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    if(error instanceof PdfConversionError){
      const status=error.code==='pdf_timeout'?504:['pdf_unavailable','pdf_busy'].includes(error.code)?503:500;
      return fail(res,status,error.code,error.message);
    }
    if (error instanceof ProviderError) {
      if(error.code==='preview_limit')
        return fail(res,503,'preview_limit','Phiên thử đã hết lượt AI. Hãy sao chép nội dung trước khi mở phiên mới.');
      if (error.code === 'timeout')
        return fail(res, 504, 'provider_timeout', 'AI phản hồi quá chậm. Bạn có thể thử lại sau.');
      if(error.code==='invalid_response' && error.reason &&
         ['draft_format','draft_structure','draft_recipient','draft_markers','review_format'].includes(error.reason))
        return fail(res,502,error.reason,'Bản nháp chưa qua bước kiểm tra. Dữ kiện gốc vẫn được giữ.');
      if (error.code === 'invalid_response')
        return fail(res, 502, 'provider_invalid_response', 'Không thể dùng kết quả từ AI. Hãy diễn đạt lại hoặc nhập từng trường.');
      return fail(res, 503, 'provider_unavailable', 'Hiện không thể dùng AI. Bạn có thể nhập từng trường hoặc thử lại sau.');
    }
    const type = (error as { type?: string } | null)?.type;
    if (type === 'entity.too.large') return fail(res, 413, 'payload_too_large', 'Nội dung vượt 100 KB.');
    if (type === 'entity.parse.failed') return fail(res, 400, 'invalid_json', 'Nội dung JSON không hợp lệ.');
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
      return fail(res, 415, 'unsupported_media_type', 'Kiểu mã hóa không được hỗ trợ.');
    }
    return fail(res, 500, 'internal_error', 'Không thể xử lý yêu cầu.');
  };
  app.use(errors);
  return app;
}
