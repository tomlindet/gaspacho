// Entry point for the family admin panel (/admin, Track E).
import { FR } from '@gaspacho/shared'

const root = document.querySelector('#admin-root')
if (root) {
  root.textContent = FR.admin.title
}
