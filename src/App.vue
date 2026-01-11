<template>
  <v-app>
    <!-- App shell around the routed content -->
    <DefaultLayout>
      <router-view />
    </DefaultLayout>
  </v-app>
</template>

<script setup>
import DefaultLayout from './layouts/DefaultLayout.vue'
</script>
