<template>
  <v-layout>
    <v-app-bar color="primary" density="comfortable" prominent>
      <v-app-bar-nav-icon @click="drawer = !drawer" />
      <v-toolbar-title class="font-weight-medium">Nuxt + Vuetify</v-toolbar-title>
      <v-spacer />
      <v-btn to="/" variant="text" class="d-none d-sm-flex" :active="isRoute('/')">Home</v-btn>
      <v-btn to="/table" variant="text" class="d-none d-sm-flex" :active="isRoute('/table')">Table</v-btn>
      <v-btn to="/form" variant="text" class="d-none d-sm-flex" :active="isRoute('/form')">Form</v-btn>
      <v-btn to="/about" variant="text" class="d-none d-sm-flex" :active="isRoute('/about')">About</v-btn>
      <v-btn icon="mdi-theme-light-dark" @click="toggleTheme" :title="`Switch to ${isDark ? 'light' : 'dark'} theme`" />
    </v-app-bar>

    <v-navigation-drawer v-model="drawer" width="260">
      <v-list density="comfortable" nav>
        <v-list-item to="/" prepend-icon="mdi-home" title="Home" />
        <v-list-item to="/table" prepend-icon="mdi-table" title="Data Table" />
        <v-list-item to="/form" prepend-icon="mdi-form-textbox" title="Form" />
        <v-divider class="my-2" />
        <v-list-item to="/about" prepend-icon="mdi-information" title="About" />
      </v-list>
      <template #append>
        <div class="pa-4 text-caption text-medium-emphasis">Nuxt 3 + Vuetify</div>
      </template>
    </v-navigation-drawer>

    <v-main>
      <v-container class="py-6">
        <slot />
      </v-container>
    </v-main>
  </v-layout>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useTheme } from 'vuetify'
import { useRoute } from 'vue-router'

const drawer = ref(true)
const theme = useTheme()
const isDark = computed(() => theme.global.current.value.dark)
// Toggle between light and dark themes.
const toggleTheme = () => {
  theme.global.name.value = isDark.value ? 'light' : 'dark'
}

const route = useRoute()
const isRoute = (path: string) => route.path === path
</script>
