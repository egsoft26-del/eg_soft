// Short, plain English message for any database error, so no Postgres text or codes reach the user.
type DbErrorLike = { message?: string | null; code?: string | null; details?: string | null } | null | undefined

const textOf = (error: DbErrorLike) => [error?.message, error?.details].filter(Boolean).join(' ')

export const isUniqueViolation = (error: DbErrorLike) => {
  const message = textOf(error)
  return error?.code === '23505' || /duplicate key|unique constraint|already exists/i.test(message)
}

export const describeDbError = (error: DbErrorLike, fallback: string) => {
  const message = textOf(error)
  if (!message) return fallback
  if (/orders_one_open_per_table/i.test(message)) return 'This table already has an open order.'
  if (isUniqueViolation(error)) return 'A record with the same details already exists. Check the details and try again.'
  if (/violates foreign key|23503/i.test(message)) return 'This item is used elsewhere, so it cannot be changed yet.'
  if (/row-level security|permission denied|42501/i.test(message)) return 'You do not have permission to do this.'
  if (/null value in column|not-null|23502/i.test(message)) return 'Some required details are missing. Fill them in and try again.'
  if (/failed to fetch|networkerror|load failed|fetch failed|econnrefused|econnreset|timeout/i.test(message)) return 'Could not reach the database. Check the network and try again.'
  return fallback
}
