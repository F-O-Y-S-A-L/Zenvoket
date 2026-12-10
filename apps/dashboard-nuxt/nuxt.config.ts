
export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  devtools: { enabled: false },
  modules: ['@pinia/nuxt', '@nuxtjs/tailwindcss'],
  runtimeConfig: {
    public: {
      apiBase: process.env.NUXT_PUBLIC_API_BASE || '/api/v1',
    },
  },
  tailwindcss: {
  cssPath: '~/assets/css/tailwind.css',
},
  app: {
    head: {
      title: 'zenvoket — Webhook Infrastructure Platform',
      meta: [
        {
          name: 'description',
          content: 'Production-grade webhook delivery and observability platform.',
        },
      ],
    },
  },
});
