import { createApp } from './app.ts';

const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT không hợp lệ.');
createApp().listen(port, '127.0.0.1', () => {
  console.log(`VanBanAI validation API: http://127.0.0.1:${port}`);
}).on('error', () => {
  console.error('Không thể mở API local; kiểm tra cổng đang sử dụng.');
  process.exitCode = 1;
});
