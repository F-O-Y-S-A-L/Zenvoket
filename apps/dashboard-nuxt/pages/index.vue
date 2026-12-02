<template>
  <div
    class="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col justify-center items-center px-6"
  >
    <h1 class="text-4xl font-bold text-white">HookRelay</h1>
    <p class="mt-3 text-slate-400 max-w-xl text-center">
      Production-grade multi-tenant webhook infrastructure platform built on
      NestJS, Nuxt 3, MongoDB Replica Sets, and BullMQ.
    </p>
    <div class="mt-6 flex gap-4">
      <NuxtLink
        to="/dashboard"
        class="px-5 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-semibold"
      >
        Open Console
      </NuxtLink>
    </div>
  </div>
</template>

<script setup lang="ts">
definePageMeta({ layout: false });
</script>
