import { useEffect, useRef, useState } from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { useCopy } from "@/i18n"
import { currentJazzIdentity } from "./jazz-auth-client"
import { useLocalBoards } from "../local/use-local-boards"
import { LocalBoardCard, NewLocalBoardCard } from "../local/local-dashboard"
import { BoardCatalogueSection, BoardCatalogueCell } from "../screens/boards-home"

export function JazzDeviceBoardsPage({ openAccountOnHome = false }: { openAccountOnHome?: boolean }) {
  const { t } = useCopy()
  const navigate = useNavigate()
  const local = useLocalBoards()
  const selectedLocal = useRef(false)
  const [session, setSession] = useState<"checking" | "signed-in" | "signed-out" | "unavailable">("checking")
  const [error, setError] = useState(false)
  const [creating, setCreating] = useState(false)
  const creatingRef = useRef(false)
  useEffect(() => {
    let active = true
    void currentJazzIdentity().then(identity => {
      if (!active) return
      setSession(identity ? "signed-in" : "signed-out")
      if (identity && openAccountOnHome && !selectedLocal.current)
        void navigate({ to: "/boards", replace: true })
    }).catch(() => { if (active) setSession("unavailable") })
    return () => { active = false }
  }, [navigate, openAccountOnHome])
  const openLocal = (id: string) => {
    selectedLocal.current = true
    void navigate({ to: "/local/$boardId", params: { boardId: id } })
  }
  const create = async () => {
    if (creatingRef.current || !local.ready) return
    selectedLocal.current = true
    creatingRef.current = true
    setCreating(true)
    setError(false)
    try {
      const board = await local.createBoard(t("Untitled board"))
      if (board) openLocal(board.id)
      else setError(true)
    } catch { setError(true) }
    finally { creatingRef.current = false; setCreating(false) }
  }
  const onDevice = local.boards.filter(board => board.kind === "local-only")
  return <div className="absolute inset-0 overflow-y-auto overscroll-contain">
    <main className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-5 px-6 py-16 text-foreground">
      <h1 className="text-3xl font-semibold">{t("Boards")}</h1>
      {error && <p role="alert" className="text-sm text-destructive">{t("Could not create a local board. Try again.")}</p>}
      <BoardCatalogueSection title={t("On this device")} hint={t("Private to this browser — no account needed")}
        footer={local.ready && onDevice.length === 0 ? t("No local boards yet — create one above.") : null}>
        {local.ready && !creating ? <BoardCatalogueCell><NewLocalBoardCard onClick={() => void create()} /></BoardCatalogueCell> :
          <p role="status">{t("Loading…")}</p>}
        {onDevice.map(board => <BoardCatalogueCell key={board.id}>
          <LocalBoardCard board={board} onOpen={() => openLocal(board.id)}
            onDelete={() => { selectedLocal.current = true; void local.deleteBoard(board.id) }}
            onRename={title => { selectedLocal.current = true; void local.renameBoard(board.id, title) }} />
        </BoardCatalogueCell>)}
      </BoardCatalogueSection>
      <div className="text-sm">
        {session === "signed-in" ? <Link className="underline" to="/boards">{t("Open synced boards")}</Link> :
          session === "signed-out" ? <Link className="underline" to="/signin">{t("Sign in to sync and share")}</Link> :
          session === "unavailable" ? <p role="status">{t("Account connection unavailable. Local boards still work.")}</p> :
          <p role="status">{t("Checking Jazz session…")}</p>}
      </div>
    </main>
  </div>
}
