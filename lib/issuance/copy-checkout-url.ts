/** Copia el link de checkout al portapapeles. */
export async function copyCheckoutUrl(url: string): Promise<boolean> {
  const value = url.trim()
  if (!value) return false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    /* fallback abajo */
  }
  try {
    const input = document.createElement("textarea")
    input.value = value
    input.setAttribute("readonly", "")
    input.style.position = "fixed"
    input.style.left = "-9999px"
    document.body.appendChild(input)
    input.select()
    const ok = document.execCommand("copy")
    input.remove()
    return ok
  } catch {
    return false
  }
}
