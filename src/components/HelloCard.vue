<template>
  <v-card variant="tonal">
    <v-card-title class="text-h6">Hello from Vuetify</v-card-title>
    <v-card-text>
      <div class="mb-2">This starter includes:</div>
      <!-- Quick feature list -->
      <v-list density="compact">
        <v-list-item prepend-icon="mdi-vuetify" title="Vuetify 3 + Vite" />
        <v-list-item prepend-icon="mdi-router" title="Vue Router" />
        <v-list-item prepend-icon="mdi-table-large" title="Data table example" />
        <v-list-item prepend-icon="mdi-form-textbox" title="Form with validation" />
        <v-list-item prepend-icon="mdi-theme-light-dark" title="Light/Dark theme toggle" />
      </v-list>
    </v-card-text>
    <v-card-actions>
      <v-btn color="primary" to="/table" prepend-icon="mdi-table">See Table</v-btn>
      <v-btn to="/form" prepend-icon="mdi-form-textbox">Try Form</v-btn>
    </v-card-actions>
  </v-card>
</template>

<script setup>
</script>
