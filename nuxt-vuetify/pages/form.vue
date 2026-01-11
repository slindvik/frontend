<template>
  <v-card>
    <v-card-title class="text-h6">Sample Form</v-card-title>
    <v-divider />
    <v-card-text>
      <v-form v-model="valid" @submit.prevent="submit">
        <v-row>
          <v-col cols="12" md="6">
            <v-text-field v-model="form.name" :rules="[rules.required]" label="Name" required />
          </v-col>
          <v-col cols="12" md="6">
            <v-text-field v-model="form.email" :rules="[rules.required, rules.email]" label="Email" required />
          </v-col>
          <v-col cols="12" md="6">
            <v-select v-model="form.role" :items="roles" :rules="[rules.required]" label="Role" />
          </v-col>
          <v-col cols="12" md="6">
            <v-switch v-model="form.active" color="primary" label="Active" />
          </v-col>
          <v-col cols="12">
            <v-textarea v-model="form.about" label="About" auto-grow rows="3" />
          </v-col>
          <v-col cols="12">
            <v-btn type="submit" color="primary" :disabled="!valid" prepend-icon="mdi-check">Submit</v-btn>
            <v-btn class="ms-2" @click="reset" prepend-icon="mdi-restore">Reset</v-btn>
          </v-col>
        </v-row>
      </v-form>
    </v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue'

const roles = ['Admin', 'Editor', 'Viewer']
const valid = ref(false)

const form = reactive({
  name: '',
  email: '',
  role: null as string | null,
  active: true,
  about: ''
})

// Lightweight demo validation rules.
const rules = {
  required: (v: unknown) => !!v || 'Required',
  email: (v: string) => /.+@.+\..+/.test(v) || 'Invalid email',
}

function reset() {
  form.name = ''
  form.email = ''
  form.role = null
  form.active = true
  form.about = ''
}

function submit() {
  // Replace with your API call
  alert(`Submitted: ${JSON.stringify(form, null, 2)}`)
}
</script>
