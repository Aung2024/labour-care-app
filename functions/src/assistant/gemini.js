'use strict'

const DEFAULT_MODEL = 'gemini-2.5-flash'

const candidateParts = (payload) => {
  const candidate = payload && payload.candidates && payload.candidates[0]
  const content = candidate && candidate.content
  return content && Array.isArray(content.parts) ? content.parts : []
}

const generateGemini = async ({ apiKey, body, model, fetchImpl }) => {
  if (!apiKey) {
    throw new Error('Gemini API key is not configured.')
  }
  const fetchFn = fetchImpl || fetch
  const response = await fetchFn(
    `https://generativelanguage.googleapis.com/v1beta/models/${model || DEFAULT_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(body)
    }
  )
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = payload.error && payload.error.message
      ? payload.error.message
      : 'Gemini request failed.'
    throw new Error(message)
  }
  return payload
}

module.exports = {
  DEFAULT_MODEL,
  candidateParts,
  generateGemini
}
