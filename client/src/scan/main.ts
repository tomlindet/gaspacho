// Entry point for the mobile-friendly drawing scanner (/scan, Track D).
import { FR } from '@gaspacho/shared'

const root = document.querySelector('#scan-root')
if (root) {
  root.textContent = FR.scan.title
}
