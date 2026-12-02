import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"
import { useCopy } from "@/i18n"
import { PencilEditIcon } from "@/components/icons"
import { useBoardAppStore } from "@/features/board/harness/store/board-app-store"
import { patchJazzCanvasMarkdown } from "@/features/board/jazz/jazz-canvas-api"
import { buildNodePath, type CrumbSegment } from "./build-node-path"
import { BoardPathTrail, CrumbIcon } from "./board-breadcrumb"


/** Native breadcrumb uses the same path renderer, backed by authorized Jazz snapshot metadata. */
export function JazzBoardBreadcrumb({className}:{className?:string}) {
  const { t } = useCopy()
  const navigate = useNavigate()
  const boardId = useBoardAppStore(s=>s.boardId)
  const boardName = useBoardAppStore(s=>s.boardLabel)
  const rootId = useBoardAppStore(s=>s.rootId)
  const surface = useBoardAppStore(s=>s.activeNodeSurface)
  const surfaceLabel = useBoardAppStore(s=>s.activeSurfaceLabel)
  const surfaceRename = useBoardAppStore(s=>s.activeSurfaceRename)
  const items = useBoardAppStore(s=>s.jazzBreadcrumbItems)
  const role = useBoardAppStore(s=>s.boardRole)
  const setDepth = useBoardAppStore(s=>s.setCurrentFolderDepth)
  const leafId = surface?.nodeId ?? rootId
  const path = useMemo(()=>buildNodePath(items,leafId),[items,leafId])
  const folderPath = useMemo(()=>buildNodePath(items,rootId),[items,rootId])
  useEffect(()=>setDepth(rootId ? folderPath.length-1 : -1),[folderPath,rootId,setDepth])
  const leaf = path.at(-1)
  const item = items.find(item=>item.id===leafId)
  const atRoot = !leafId
  const label = atRoot ? boardName || t("Board") : surface && surfaceLabel != null ? surfaceLabel || t("Untitled") : leaf?.label || t("Untitled")
  const editable = !!item && role !== null && role !== "viewer"
  const editHandled=useRef(false)
  const [edit,setEdit] = useState<{id:string;version:number;draft:string} | null>(null)
  useEffect(()=>setEdit(null),[boardId,leafId])
  const go = (folder:string|null) => {
    if(!boardId)return
    useBoardAppStore.getState().closeNodeSurface()
    void navigate({to:"/boards/$id",params:{id:boardId},search:folder?{root_id:folder}:{}})
  }
  const goSegment = (segment:CrumbSegment) => {
    if(segment.kind==="folder")go(segment.id)
    else useBoardAppStore.getState().openNodeSurface(segment.id,segment.kind)
  }
  const commit = () => {
    if(editHandled.current || !edit || !boardId || !editable || edit.id!==leafId)return
    editHandled.current=true
    const value = edit.draft.trim()
    setEdit(null)
    if(!value || value===label)return
    // Open sheet owns its write path; folder/off-scene metadata uses the exact server version.
    if(surface?.nodeId===edit.id && surfaceRename) { surfaceRename(value);return }
    void patchJazzCanvasMarkdown(boardId,edit.id,edit.version,crypto.randomUUID(),{label_markdown:value})
      .catch(()=>toast.error(t("Board location changed. Reopen and retry.")))
  }
  const leafElement = edit ? <input autoFocus aria-label={t("Rename location")} value={edit.draft}
    onChange={event=>setEdit({...edit,draft:event.target.value})} onBlur={commit}
    onKeyDown={event=>{event.stopPropagation();if(event.key==="Enter"){event.preventDefault();commit()}else if(event.key==="Escape"){event.preventDefault();editHandled.current=true;setEdit(null)}}}
    className="min-w-0 max-w-[240px] border-b border-foreground/30 bg-transparent text-sm outline-none" />
    : editable && item ? <button type="button" className="flex items-center min-w-0 gap-1 px-1 text-sm font-medium hover:bg-muted/60 rounded"
      title={label+" — "+t("Rename location")} onClick={()=>{editHandled.current=false;setEdit({id:item.id,version:item.version,draft:label})}}>
      {leaf && <CrumbIcon segment={leaf} size={14} />}<span className="truncate">{label}</span><PencilEditIcon className="size-3 shrink-0" />
    </button> : <span className="truncate min-w-0 px-1 text-sm font-medium" title={label}>{label}</span>
  if(!boardId || !role)return null
  return <BoardPathTrail className={className} atRoot={atRoot} boardName={boardName}
    ancestors={leaf ? path.slice(0,-1) : folderPath} goRoot={()=>go(null)} onCrumbClick={goSegment}
    showLeaf={true} leafElement={leafElement} />
}
