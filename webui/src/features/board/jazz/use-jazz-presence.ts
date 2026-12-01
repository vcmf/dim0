import { useEffect } from "react"
import { asClientId, type CanvasStore, type ClientId } from "@canvas-harness/core"

type Peer = { id: string; name: string; color: string; cursor: {x:number;y:number} | null }

/** Exchange transient visible-tab presence within one authorized board layer. */
export function useJazzPresence(store: CanvasStore, boardId: string | null, rootId: string | null, enabled: boolean) {
  useEffect(() => {
    if (!enabled || !boardId) return
    const clientId = crypto.randomUUID()
    const ids = new Set<ClientId>()
    const controller = new AbortController()
    let disposed = false
    let busy = false
    let visibilityEpoch = 0
    const clear = () => {
      for (const id of ids) store.presence.applyRemote(id,null)
      ids.clear()
    }
    const exchange = async (leave = false) => {
      const epoch = visibilityEpoch
      if (!leave && (busy || disposed || document.visibilityState === "hidden")) return
      if (!leave) busy = true
      try {
        const response = await fetch("/patchboard-private/api/canvas/presence", {
          method:"POST", credentials:"include", cache:"no-store",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({board_id:boardId,root_id:rootId,client_id:clientId,
            cursor:leave?null:store.presence.getLocal().cursor,leave}),
          ...(leave?{keepalive:true}:{signal:controller.signal}),
        })
        if (!response.ok) throw new Error("Presence unavailable")
        const {peers} = await response.json() as {peers:Peer[]}
        if (disposed || leave || epoch !== visibilityEpoch || document.visibilityState==="hidden") return
        const seen = new Set<ClientId>()
        for (const peer of peers) {
          const id = asClientId(peer.id)
          seen.add(id)
          store.presence.applyRemote(id,{clientId:id,name:peer.name,color:peer.color,cursor:peer.cursor,selection:[],editing:null})
        }
        for(const id of ids) if(!seen.has(id)) store.presence.applyRemote(id,null)
        ids.clear()
        for(const id of seen) ids.add(id)
      } catch {
        if(!disposed && epoch===visibilityEpoch) clear()
      } finally {
        if(!leave) busy=false
      }
    }
    const onVisibility = () => {
      visibilityEpoch++
      if(document.visibilityState==="hidden") { clear(); void exchange(true) }
      else void exchange()
    }
    document.addEventListener("visibilitychange",onVisibility)
    void exchange()
    const timer=setInterval(()=>void exchange(),750)
    return ()=>{
      disposed=true
      visibilityEpoch++
      controller.abort()
      clearInterval(timer)
      document.removeEventListener("visibilitychange",onVisibility)
      clear()
      void exchange(true)
    }
  },[store,boardId,rootId,enabled])
}
