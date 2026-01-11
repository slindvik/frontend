<template>
  <v-app>
    <DefaultLayout>
      <router-view />
    </DefaultLayout>
  </v-app>
  <v-dialog v-model="showWelcome" max-width="420">
    <v-card>
      <v-card-title>Welcome</v-card-title>
      <v-card-text>
        This is a starter Vuetify app scaffolded for you.
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn color="primary" @click="showWelcome = false">Got it</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
  
</template>

<script setup>
import { ref, onMounted } from 'vue'
import DefaultLayout from './layouts/DefaultLayout.vue'

const showWelcome = ref(false)
onMounted(() => {
  // Show once on first mount
  showWelcome.value = true
})
</script>

