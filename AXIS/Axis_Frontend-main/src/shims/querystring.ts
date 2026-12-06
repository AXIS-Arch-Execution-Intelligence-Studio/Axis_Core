/** Form-encodes a flat object, like Node's querystring.stringify (the SDK uses it for every request body). */
export function stringify(obj: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(obj)) if (value !== undefined && value !== null) params.append(key, String(value))
  return params.toString()
}
export default { stringify }
