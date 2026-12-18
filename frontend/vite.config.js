import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/* الخادم الأصلي (server/server.js) لا يُعدَّل. الواجهة تتحدث معه عبر وكيل (proxy) على نفس العنوان،
   فيبقى كوكي الجلسة (HttpOnly; SameSite=Lax) وفحص Origin/Host في الخادم يعملان كما في النسخة الأصلية.
   غيّر العنوان بالمتغير BACKEND_URL إن كان الخادم يعمل على منفذ آخر. */
const target = process.env.BACKEND_URL || 'http://localhost:3000';
const proxy = {
  '/api': { target, changeOrigin: false },
  '/uploads': { target, changeOrigin: false }   // صور الملاعب التي يرفعها أصحابها
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy }
});
