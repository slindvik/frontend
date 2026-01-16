<template>
  <v-layout>
    <v-app-bar color="primary" density="comfortable" prominent>
      <v-toolbar-title class="font-weight-medium">Foxy</v-toolbar-title>
      <v-spacer />
      <v-btn to="/spectrogram" variant="text" class="d-none d-sm-flex">Spectrogram</v-btn>
      <v-btn icon="mdi-theme-light-dark" @click="toggleTheme" :title="`Switch to ${isDark ? 'light' : 'dark'} theme`" />
    </v-app-bar>


    <v-main>
      <v-container class="py-6" fluid>
        <slot />
      </v-container>
    </v-main>
  </v-layout>
</template>

<script setup>
import { ref, computed } from 'vue'
import { useTheme } from 'vuetify'

const drawer = ref(true)
const theme = useTheme()
const isDark = computed(() => theme.global.current.value.dark)
// Toggle between light and dark themes.
const toggleTheme = () => {
  theme.global.name.value = isDark.value ? 'light' : 'dark'
}
</script>
