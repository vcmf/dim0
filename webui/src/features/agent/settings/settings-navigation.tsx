import type { ComponentType, ReactNode } from "react"
import { CodeInterpreterIcon, DocumentFileIcon, GlobeIcon, ToolsMenuIcon, SparklesIcon } from "@/components/icons"
import { cn } from "@/lib/utils"
import { useCopy } from "@/i18n"

export type AgentSettingsSection = "general" | "models" | "search" | "code" | "documents"

const NAV: { id: AgentSettingsSection; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: "general", label: "General", icon: ToolsMenuIcon },
  { id: "models", label: "Model providers", icon: SparklesIcon },
  { id: "search", label: "Web search", icon: GlobeIcon },
  { id: "code", label: "Code interpreter", icon: CodeInterpreterIcon },
  { id: "documents", label: "Documents", icon: DocumentFileIcon },
]

/** Original assistant settings section navigation with real service availability. */
export function AgentSettingsNavigation({section,onSelect,status,children}:{section:AgentSettingsSection;
  onSelect:(section:AgentSettingsSection)=>void;status:Partial<Record<AgentSettingsSection,boolean>>;children?:ReactNode}){
  const {t}=useCopy()
  return <nav className="flex sm:w-44 shrink-0 flex-col border-b sm:border-b-0 sm:border-r border-border bg-sidebar/60 p-2">
    <div className="px-2 pb-2 pt-1 text-[11px] font-mono uppercase tracking-wider text-muted-foreground">{t("Settings")}</div>
    <div className="grid grid-cols-2 sm:flex sm:flex-col">
      {NAV.map(({id,label,icon:Icon})=><button type="button" key={id} onClick={()=>onSelect(id)} aria-label={t(label)} aria-description={status[id]===undefined?undefined:t(status[id]?"Available":"Unavailable")} aria-current={section===id?"page":undefined}
        className={cn("flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors",section===id?"bg-secondary text-secondary-foreground":"text-muted-foreground hover:bg-accent hover:text-foreground")}>
        <Icon className="size-4 shrink-0"/><span className="truncate">{t(label)}</span>
        {status[id]!==undefined&&<span className={cn("ml-auto size-2 shrink-0 rounded-full",status[id]?"bg-emerald-500":"bg-muted-foreground/50")}
          aria-hidden="true"/>}
      </button>)}
    </div>{children}
  </nav>
}
