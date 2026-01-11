<template>
  <v-row dense>
    <v-col cols="12" md="8">
      <!-- Feature intro card -->
      <HelloCard />
    </v-col>
    <v-col cols="12" md="4">
      <v-card>
        <v-card-title class="text-h6">Quick Actions</v-card-title>
        <v-divider />
        <v-card-text>
          <v-btn block color="primary" to="/table" class="mb-2" prepend-icon="mdi-table">Open Table</v-btn>
          <v-btn block to="/form" prepend-icon="mdi-form-textbox">Open Form</v-btn>
        </v-card-text>
      </v-card>
    </v-col>
  </v-row>
</template>

<script setup>
import HelloCard from '../components/HelloCard.vue'
</script>
