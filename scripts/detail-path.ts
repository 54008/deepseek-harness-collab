/** Validate a locale meta.detail path without loading the removed plugin-detail runtime. */

const LANGUAGE_INDEPENDENT_MARKDOWN = /\.(?:md|markdown)$/iu

/** Return a safe Markdown path relative to a package, or undefined when absent. */
export function detailPath(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined
  const invalid = (rule: string): Error => new Error(`${label} ${rule}`)
  if (typeof value !== 'string' || value.trim() === '') throw invalid('must be a non-empty string')
  if (value.includes('\\') || /^[A-Za-z][A-Za-z\d+.-]*:/u.test(value)
    || value.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw invalid('must be a relative path inside the package')
  }
  if (!LANGUAGE_INDEPENDENT_MARKDOWN.test(value)) throw invalid('must name a Markdown file')
  return value
}
