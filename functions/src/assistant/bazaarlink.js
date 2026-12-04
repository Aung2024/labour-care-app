'use strict'

const DEFAULT_MODEL = 'qwen/qwen3.7-flash:free'
const ENDPOINT = 'https://api.bazaarlink.ai/v1/chat/completions'

const lowerType = (schema) => {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema
  const next = { ...schema }
  if (typeof next.type === 'string') next.type = next.type.toLowerCase()
  if (next.properties) {
    next.properties = Object.fromEntries(
      Object.entries(next.properties).map(([key, value]) => [key, lowerType(value)])
    )
  }
  return next
}

const openAiTools = (declarations) => (declarations || []).map((tool) => ({
  type: 'function',
  function: {
    name: tool.name,
    description: tool.description,
    parameters: lowerType(tool.parameters || { type: 'object', properties: {} })
  }
}))

const parseArgs = (value) => {
  if (!value) return {}
  if (typeof value === 'object') return value
  try {
    return JSON.parse(value)
  } catch (error) {
    return {}
  }
}

const toMessages = (body) => {
  const messages = []
  const system = ((body.systemInstruction && body.systemInstruction.parts) || [])
    .map((part) => part.text)
    .filter(Boolean)
    .join('\n')
  if (system) messages.push({ role: 'system', content: system })
  let pendingIds = []
  let fallback = 0
  ;(body.contents || []).forEach((turn) => {
    const parts = turn.parts || []
    if (turn.role === 'model') {
      const toolCalls = []
      const text = parts.map((part) => part.text).filter(Boolean).join('\n')
      parts.forEach((part) => {
        if (!part.functionCall) return
        fallback += 1
        const call = part.functionCall
        toolCalls.push({
          id: call.id || `call_${fallback}`,
          type: 'function',
          function: {
            name: call.name,
            arguments: JSON.stringify(call.args || {})
          }
        })
      })
      pendingIds = toolCalls.map((call) => call.id)
      const message = { role: 'assistant', content: text || null }
      if (toolCalls.length) message.tool_calls = toolCalls
      messages.push(message)
      return
    }
    const text = parts.map((part) => part.text).filter(Boolean).join('\n')
    if (text) messages.push({ role: 'user', content: text })
    let responseIndex = 0
    parts.forEach((part) => {
      if (!part.functionResponse) return
      const id = part.functionResponse.id || pendingIds[responseIndex]
      responseIndex += 1
      messages.push({
        role: 'tool',
        tool_call_id: id,
        content: JSON.stringify(part.functionResponse.response || {})
      })
    })
  })
  return messages
}

const fromCompletion = (payload) => {
  const message = payload && payload.choices && payload.choices[0] && payload.choices[0].message || {}
  const parts = []
  if (message.content) parts.push({ text: String(message.content) })
  ;(message.tool_calls || []).forEach((call) => {
    const fn = call.function || {}
    parts.push({
      functionCall: {
        id: call.id,
        name: fn.name,
        args: parseArgs(fn.arguments)
      }
    })
  })
  return { candidates: [{ content: { parts } }] }
}

const generateBazaarlink = async ({ apiKey, body, model, fetchImpl }) => {
  if (!apiKey) throw new Error('Bazaarlink API key is not configured.')
  const declarations = body.tools && body.tools[0] && body.tools[0].functionDeclarations
  const fetchFn = fetchImpl || fetch
  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), 12000) : null
  try {
    const response = await fetchFn(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: model || DEFAULT_MODEL,
        messages: toMessages(body),
        tools: openAiTools(declarations),
        max_tokens: 800
      }),
      signal: controller ? controller.signal : undefined
    })
    // Keep the timeout active while reading the body, not just the headers.
    const payload = await response.json().catch((error) => {
      if (controller?.signal.aborted) throw error
      return {}
    })
    if (!response.ok) throw new Error(payload.error?.message || 'Bazaarlink request failed.')
    return fromCompletion(payload)
  } catch (error) {
    if (controller?.signal.aborted || error?.name === 'AbortError') {
      throw new Error('The assistant model took too long.')
    }
    throw error
  } finally {
    if (timer) clearTimeout(timer)
  }
}

module.exports = {
  DEFAULT_MODEL,
  ENDPOINT,
  toMessages,
  fromCompletion,
  openAiTools,
  generateBazaarlink
}
