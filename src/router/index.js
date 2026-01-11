import { createRouter, createWebHistory } from 'vue-router'

const HomeView = () => import('../views/HomeView.vue')
const AboutView = () => import('../views/AboutView.vue')
const TableView = () => import('../views/TableView.vue')
const FormView = () => import('../views/FormView.vue')
const SpectrogramView = () => import('../views/SpectrogramView.vue')

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'home', component: HomeView, meta: { title: 'Home' } },
    { path: '/about', name: 'about', component: AboutView, meta: { title: 'About' } },
    { path: '/table', name: 'table', component: TableView, meta: { title: 'Table' } },
    { path: '/form', name: 'form', component: FormView, meta: { title: 'Form' } },
    { path: '/spectrogram', name: 'spectrogram', component: SpectrogramView, meta: { title: 'Spectrogram' } },
  ],
})

router.afterEach((to) => {
  const title = to.meta?.title ? `${to.meta.title} | Vuetify` : 'Vuetify'
  document.title = title
})

export default router
