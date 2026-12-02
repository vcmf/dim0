export type JazzDirectoryBoard = { board_id: string; title: string; role: string }


/** Current account's authorized board directory. Never fall back to stale legacy lists. */
export async function listJazzDirectory(signal?: AbortSignal): Promise<JazzDirectoryBoard[]> {
  const response = await fetch("/patchboard-private/api/boards", {
    credentials: "include", cache: "no-store", signal,
  })
  if (!response.ok) throw new Error("Cannot load your Jazz boards")
  const data = await response.json() as { boards: JazzDirectoryBoard[] }
  return data.boards
}
