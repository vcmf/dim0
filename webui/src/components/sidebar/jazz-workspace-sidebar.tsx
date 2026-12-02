import { useEffect, useState } from "react"
import { useNavigate, useRouterState } from "@tanstack/react-router"
import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar"
import { currentJazzIdentity, type JazzIdentity } from "@/features/board/jazz/jazz-auth-client"
import { listJazzDirectory, type JazzDirectoryBoard } from "@/features/board/jazz/jazz-board-directory"
import { useLocalBoards } from "@/features/board/local/use-local-boards"
import { JazzLogoutButton } from "@/features/signin/components/jazz-logout-button"
import { ModeToggle } from "@/components/mode-toggle"
import { useCopy } from "@/i18n"
import { CloseIcon, CloudCheckIcon, MonitorIcon, UserProfileIcon } from "@/components/icons"


/** Original sidebar primitives, with a Jazz-authorized directory instead of legacy token hooks. */
export function JazzWorkspaceSidebar() {
  const { t } = useCopy()
  const navigate = useNavigate()
  const pathname = useRouterState({select: state => state.location.pathname})
  const { setOpenMobile, setOpen, isMobile, open, openMobile } = useSidebar()
  const local = useLocalBoards()
  const [session,setSession] = useState<JazzIdentity | null>(null)
  const [sessionStatus,setSessionStatus] = useState<"checking" | "signed-in" | "signed-out" | "unavailable">("checking")
  const [boards,setBoards] = useState<JazzDirectoryBoard[]>([])
  const [unavailable,setUnavailable] = useState(false)
  useEffect(() => {
    let alive = true
    let generation = 0
    const refresh = async () => {
      const current = ++generation
      try {
        const identity = await currentJazzIdentity()
        if (!alive || current !== generation) return
        setSession(identity)
        setSessionStatus(identity ? "signed-in" : "signed-out")
        if (!identity) {
          setBoards([])
          setUnavailable(false)
          return
        }
        setBoards([])
        setUnavailable(false)
        try {
          const entries = await listJazzDirectory()
          if (!alive || current !== generation) return
          setBoards(entries)
          setUnavailable(false)
        } catch {
          if (!alive || current !== generation) return
          setBoards([])
          setUnavailable(true)
        }
      } catch {
        if (alive && current === generation) { setSession(null); setBoards([]); setSessionStatus("unavailable"); setUnavailable(false) }
      }
    }
    void refresh()
    const visible = () => { if (document.visibilityState === "visible") void refresh() }
    document.addEventListener("visibilitychange",visible)
    window.addEventListener("focus",visible)
    // Membership and session state can change while the sidebar stays mounted.
    const poll = setInterval(visible,10000)
    return () => { alive=false; clearInterval(poll); document.removeEventListener("visibilitychange",visible); window.removeEventListener("focus",visible) }
  }, [pathname])
  const close = () => { if (isMobile) setOpenMobile(false); else setOpen(false) }
  const goBoards = () => {
    setOpenMobile(false)
    if (sessionStatus === "signed-in" || (sessionStatus === "checking" && (pathname === "/boards" || pathname.startsWith("/boards/")))) {
      void navigate({to:"/boards"})
    } else {
      void navigate({to:"/local"})
    }
  }
  const goLocal = (id: string) => { setOpenMobile(false); void navigate({to:"/local/$boardId",params:{boardId:id}}) }
  const goJazz = (id: string) => { setOpenMobile(false); void navigate({to:"/boards/$id",params:{id}}) }

  return <Sidebar variant="sidebar" collapsible="offcanvas">
    {(isMobile ? openMobile : open) && <SidebarContent className="h-full overflow-hidden">
      <SidebarGroup className="shrink-0">
        <div className="flex items-center gap-2">
          <SidebarMenuButton onClick={goBoards} className="h-auto py-2 flex-1">
            <img src="/dim0.svg" alt="" className="h-7 w-7 shrink-0" /><span className="font-medium">SashAI</span>
          </SidebarMenuButton>
          <button type="button" onClick={close} className="p-2 rounded hover:bg-accent" aria-label={t("Close sidebar")}><CloseIcon className="size-4" /></button>
        </div>
      </SidebarGroup>
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
        <SidebarGroup>
          <SidebarGroupLabel>{t("Workspace")}</SidebarGroupLabel>
          <SidebarGroupContent><SidebarMenu>
            <SidebarMenuItem><SidebarMenuButton onClick={goBoards} isActive={pathname==="/boards"}>{t("Boards")}</SidebarMenuButton></SidebarMenuItem>
            <SidebarMenuItem><SidebarMenuButton onClick={() => { setOpenMobile(false); void navigate({to:"/local"}) }} isActive={pathname==="/local" || pathname==="/local/"}>{t("Local boards")}</SidebarMenuButton></SidebarMenuItem>
            {session && <SidebarMenuItem><SidebarMenuButton onClick={() => { setOpenMobile(false); void navigate({to:"/settings"}) }} isActive={pathname==="/settings"}>
              <UserProfileIcon />{t("Settings")}
            </SidebarMenuButton></SidebarMenuItem>}
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>{t("Synced")}</SidebarGroupLabel>
          <SidebarGroupContent><SidebarMenu>
            {boards.map(board => <SidebarMenuItem key={board.board_id}><SidebarMenuButton onClick={() => goJazz(board.board_id)}
              isActive={pathname==="/boards/"+board.board_id || pathname.startsWith("/boards/"+board.board_id+"/")}>
              <CloudCheckIcon /><span className="truncate">{board.title}</span>
            </SidebarMenuButton></SidebarMenuItem>)}
            {sessionStatus === "unavailable" && <p className="px-2 text-xs text-muted-foreground">{t(pathname.startsWith("/local/") || pathname === "/local" || pathname === "/" ? "Account connection unavailable. Local boards still work." : "Cannot load your Jazz boards")}</p>}
            {unavailable && <p className="px-2 text-xs text-muted-foreground">{t("Cannot load your Jazz boards")}</p>}
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>{t("On this device")}</SidebarGroupLabel>
          <SidebarGroupContent><SidebarMenu>
            {local.boards.filter(board=>board.kind==="local-only").map(board=><SidebarMenuItem key={board.id}>
              <SidebarMenuButton onClick={()=>goLocal(board.id)} isActive={pathname==="/local/"+board.id || pathname.startsWith("/local/"+board.id+"/")}><MonitorIcon /><span className="truncate">{board.title}</span></SidebarMenuButton>
            </SidebarMenuItem>)}
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
      </div>
      <SidebarGroup className="shrink-0 border-t border-border">
        {session && <><p className="px-2 truncate text-xs text-muted-foreground">{session.name}</p><JazzLogoutButton /></>}
        {sessionStatus === "signed-out" && <SidebarMenuButton onClick={() => { setOpenMobile(false); void navigate({to:"/signin"}) }}>{t("Sign in to sync and share")}</SidebarMenuButton>}
        <ModeToggle />
      </SidebarGroup>
    </SidebarContent>}
  </Sidebar>
}
