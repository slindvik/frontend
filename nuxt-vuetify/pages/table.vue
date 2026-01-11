<template>
  <v-card>
    <v-card-title class="text-h6 d-flex align-center w-100">
      <span class="me-4">Data Table</span>
      <v-text-field
        v-model="search"
        density="comfortable"
        placeholder="Search"
        prepend-inner-icon="mdi-magnify"
        hide-details
        class="ms-auto"
        style="max-width: 320px"
      />
    </v-card-title>
    <v-divider />
    <v-data-table
      :headers="headers"
      :items="filtered"
      :sort-by="[{ key: 'calories', order: 'asc' }]"
      items-per-page="5"
      class="elevation-1"
    >
      <template #item.actions="{ item }">
        <v-btn size="small" icon="mdi-pencil" variant="text" :title="`Edit ${item.raw.name}`" />
        <v-btn size="small" icon="mdi-delete" variant="text" color="error" :title="`Delete ${item.raw.name}`" />
      </template>
    </v-data-table>
  </v-card>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'

const search = ref('')

const headers = [
  { title: 'Dessert', key: 'name' },
  { title: 'Calories', key: 'calories', align: 'end' },
  { title: 'Fat (g)', key: 'fat', align: 'end' },
  { title: 'Carbs (g)', key: 'carbs', align: 'end' },
  { title: 'Protein (g)', key: 'protein', align: 'end' },
  { title: 'Actions', key: 'actions', sortable: false, align: 'center' },
]

const items = [
  { name: 'Frozen Yogurt', calories: 159, fat: 6.0, carbs: 24, protein: 4.0 },
  { name: 'Ice cream sandwich', calories: 237, fat: 9.0, carbs: 37, protein: 4.3 },
  { name: 'Eclair', calories: 262, fat: 16.0, carbs: 23, protein: 6.0 },
  { name: 'Cupcake', calories: 305, fat: 3.7, carbs: 67, protein: 4.3 },
  { name: 'Gingerbread', calories: 356, fat: 16.0, carbs: 49, protein: 3.9 },
  { name: 'Jelly bean', calories: 375, fat: 0.0, carbs: 94, protein: 0.0 },
  { name: 'Lollipop', calories: 392, fat: 0.2, carbs: 98, protein: 0.0 },
  { name: 'Honeycomb', calories: 408, fat: 3.2, carbs: 87, protein: 6.5 },
  { name: 'Donut', calories: 452, fat: 25.0, carbs: 51, protein: 4.9 },
  { name: 'KitKat', calories: 518, fat: 26.0, carbs: 65, protein: 7.0 },
]

// Simple client-side search across visible columns.
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return items
  return items.filter((i) =>
    [i.name, i.calories, i.fat, i.carbs, i.protein]
      .join(' ')
      .toLowerCase()
      .includes(q)
  )
})
</script>
