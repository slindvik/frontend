import { createRouter, createWebHistory } from 'vue-router'

const SpectrogramView = () => import('../views/SpectrogramView.vue')

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: SpectrogramView, meta: { title: 'Home' } },
    { path: '/spectrogram', name: 'spectrogram', component: SpectrogramView, meta: { title: 'Spectrogram' } },
  ],
})

router.afterEach((to) => {
  const title = to.meta?.title ? `${to.meta.title} | Vuetify` : 'Vuetify'
  document.title = title
})

export default router
