/** The message of a caught error, which may be any value, or the fallback. */
export function errorMessage(error: unknown, fallback = "Something went wrong"): string {
  return (error instanceof Error && error.message) || fallback;
}
