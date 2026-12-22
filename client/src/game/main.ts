// Entry point for the arcade sandbox client (/, Track F).
import { FR } from '@gaspacho/shared'

const overlay = document.querySelector('#arcade-overlay')
if (overlay) {
  overlay.textContent = FR.arcade.title
}
