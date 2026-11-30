import { ZodError } from 'zod'
import { ApiError, log } from '../lib/util.js'

// A unique index refused a duplicate, which is really a caller mistake.
const isDuplicate = (err) => err?.code === 11000 || err?.errorResponse?.code === 11000

export function errorHandler(err, req, res, _next) {
  let status = 500, code = 'INTERNAL_ERROR', message = 'Something went wrong. Please try again.', details
  if (err instanceof ApiError) ({ status, code, message } = err), (details = err.details)
  else if (err instanceof ZodError) {
    status = 400; code = 'VALIDATION_FAILED'
    details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))
    message = details[0]?.field ? `${details[0].field}: ${details[0].message}` : details[0]?.message ?? 'Check the details and try again.'
  } else if (isDuplicate(err)) [status, code, message] = [409, 'DUPLICATE', 'This already exists.']
  else if (err.code === 'LIMIT_FILE_SIZE') { status = 413; code = 'FILE_TOO_LARGE'; message = 'This file is too large.' }
  else if (err.type === 'entity.too.large') { status = 413; code = 'BODY_TOO_LARGE'; message = 'The request is too large.' }
  else if (err.type === 'entity.parse.failed') { status = 400; code = 'INVALID_JSON'; message = 'The request body is not valid JSON.' }

  // Database errors can quote stored values, so only the message and stack are logged.
  if (status >= 500) log('error', 'request failed', { requestId: req.id, method: req.method, path: req.path, code, error: err.message, stack: err.stack })
  if (res.headersSent) return res.destroy()
  res.status(status).json({ error: { code, message, details, requestId: req.id } })
}
