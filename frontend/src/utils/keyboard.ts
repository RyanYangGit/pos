const MIN_KEYBOARD_HEIGHT = 120

function isTextField(el: Element | null): boolean {
  return el instanceof HTMLTextAreaElement
    || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'file', 'button', 'submit'].includes(el.type))
}

/**
 * Marks <html> with `kb-open` while an on-screen keyboard is up, with the free area in --kb-* variables.
 * Measured rather than left to the viewport meta tag, which tablets in desktop-site mode ignore.
 */
export function watchKeyboard() {
  const vv = window.visualViewport
  if (!vv) return
  const root = document.documentElement
  const fullHeight = new Map<number, number>() // by width, so rotating the screen starts over

  function update() {
    const full = Math.max(fullHeight.get(window.innerWidth) ?? 0, window.innerHeight, vv!.height)
    fullHeight.set(window.innerWidth, full)
    const zoomed = vv!.width < window.innerWidth * 0.9
    // Tapping a button takes focus off the field before the click lands. Wait for the keyboard to
    // really close, or the button would move away under the finger.
    const typing = root.classList.contains('kb-open') || isTextField(document.activeElement)
    const open = !zoomed && typing && full - vv!.height > MIN_KEYBOARD_HEIGHT
    root.classList.toggle('kb-open', open)
    if (!open) return
    root.style.setProperty('--kb-height', `${vv!.height}px`)
    root.style.setProperty('--kb-top', `${vv!.offsetTop}px`)
    root.style.setProperty('--kb-bottom', `${Math.max(0, window.innerHeight - vv!.offsetTop - vv!.height)}px`)
  }

  vv.addEventListener('resize', update)
  vv.addEventListener('scroll', update)
  window.addEventListener('resize', update)
  document.addEventListener('focusin', update)
  update()
}
